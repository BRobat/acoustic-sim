using System.Security.Claims;
using Acoustics.Api.Options;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.Google;
using Microsoft.Extensions.Options;

namespace Acoustics.Api.Auth;

/// <summary>Google sign-in through the backend ("BFF", spec §10.1) plus CSRF protection (§5.6).</summary>
public static class AuthSetup
{
    public const string AuthCookieName = ".acoustics.auth";

    /// <summary>
    /// Outside Development cookies are always <c>Secure</c>. In Development the API is plain http behind the
    /// Angular proxy, and some browsers (Safari) drop Secure cookies on http://localhost.
    /// </summary>
    public static bool RequireSecureCookies(IHostEnvironment env) => !env.IsDevelopment();

    public static IServiceCollection AddAppAuthentication(this IServiceCollection services, IHostEnvironment env)
    {
        var securePolicy = RequireSecureCookies(env) ? CookieSecurePolicy.Always : CookieSecurePolicy.SameAsRequest;

        services.AddScoped<IUserProvisioning, UserProvisioning>();

        // Default scheme = the cookie: it reads the user on every request AND answers challenges (with 401).
        // Google is only used explicitly, by GET /auth/login.
        services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
            .AddCookie(o =>
            {
                o.Cookie.Name = AuthCookieName;
                o.Cookie.HttpOnly = true;
                o.Cookie.SameSite = SameSiteMode.Lax;
                o.Cookie.SecurePolicy = securePolicy;
                o.ExpireTimeSpan = TimeSpan.FromDays(14);
                o.SlidingExpiration = true;
                // An API must not redirect XHR calls to a login page: answer with status codes instead.
                o.Events.OnRedirectToLogin = ctx => { ctx.Response.StatusCode = StatusCodes.Status401Unauthorized; return Task.CompletedTask; };
                o.Events.OnRedirectToAccessDenied = ctx => { ctx.Response.StatusCode = StatusCodes.Status403Forbidden; return Task.CompletedTask; };
            })
            .AddGoogle(o =>
            {
                o.CallbackPath = "/signin-google"; // the redirect URI registered with Google (through the Angular proxy in dev)
                // Google comes back with a top-level GET, so Lax is enough for the short-lived correlation cookie.
                o.CorrelationCookie.SameSite = SameSiteMode.Lax;
                o.CorrelationCookie.SecurePolicy = securePolicy;
                o.Events.OnCreatingTicket = OnCreatingTicketAsync;
                o.Events.OnRemoteFailure = ctx =>
                {
                    // E.g. the user pressed "Cancel" on Google's consent screen. Send them back to the sign-in page.
                    ctx.Response.Redirect("/login?error=google");
                    ctx.HandleResponse();
                    return Task.CompletedTask;
                };
            });

        // Client id/secret come from our validated options (fails at startup if missing).
        services.AddOptions<GoogleOptions>(GoogleDefaults.AuthenticationScheme)
            .Configure<IOptions<GoogleAuthOptions>>((o, google) =>
            {
                o.ClientId = google.Value.ClientId;
                o.ClientSecret = google.Value.ClientSecret;
            });

        services.AddAuthorization();
        services.AddAntiforgery(o =>
        {
            o.HeaderName = CsrfMiddleware.HeaderName;
            o.Cookie.Name = ".acoustics.antiforgery";
            o.Cookie.SameSite = SameSiteMode.Strict;
            o.Cookie.SecurePolicy = securePolicy;
        });

        return services;
    }

    /// <summary>Google said yes: make sure we have a users row and remember its id in the cookie as the <c>uid</c> claim.</summary>
    private static async Task OnCreatingTicketAsync(Microsoft.AspNetCore.Authentication.OAuth.OAuthCreatingTicketContext ctx)
    {
        var principal = ctx.Principal!;
        var subject = principal.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? throw new InvalidOperationException("Google did not return a subject (sub).");
        var email = principal.FindFirstValue(ClaimTypes.Email) ?? "";
        var name = principal.FindFirstValue(ClaimTypes.Name) ?? email;

        var users = ctx.HttpContext.RequestServices.GetRequiredService<IUserProvisioning>();
        var userId = await users.UpsertGoogleUserAsync(subject, email, name, ctx.HttpContext.RequestAborted);
        ctx.Identity!.AddClaim(new Claim(AppClaims.UserId, userId.ToString()));
    }
}
