using Acoustics.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.Google;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;

namespace Acoustics.Api.Auth;

public sealed record MeDto(Guid Id, string Email, string DisplayName);

public static class AuthEndpoints
{
    /// <summary>/auth/* (spec §5.1).</summary>
    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/auth").WithTags("Auth");

        // Anonymous. A browser navigation (not XHR): 302 to Google; after sign-in Google calls /signin-google,
        // which sets the cookie and redirects to returnUrl.
        g.MapGet("/login", (string? returnUrl) => TypedResults.Challenge(
            new AuthenticationProperties { RedirectUri = SafeReturnUrl(returnUrl) },
            [GoogleDefaults.AuthenticationScheme]));

        // Clears the auth cookie. Needs the X-XSRF-TOKEN header like every other POST.
        g.MapPost("/logout", async (HttpContext http) =>
        {
            await http.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            return TypedResults.NoContent();
        });

        // Anonymous allowed: returns 401 instead of challenging, so Angular can ask "am I signed in?" at startup.
        g.MapGet("/me", async Task<Results<Ok<MeDto>, UnauthorizedHttpResult>> (
            HttpContext http, AcousticsDbContext db, CancellationToken ct) =>
        {
            if (CurrentUser.TryGetId(http.User) is not { } id) return TypedResults.Unauthorized();

            var me = await db.Users.AsNoTracking()
                .Where(u => u.Id == id)
                .Select(u => new MeDto(u.Id, u.Email, u.DisplayName))
                .FirstOrDefaultAsync(ct);

            return me is null ? TypedResults.Unauthorized() : TypedResults.Ok(me);
        });

        return app;
    }

    /// <summary>
    /// Only paths on our own site are allowed, so /auth/login can't be used to bounce a user to another site
    /// (an "open redirect"). Anything else becomes "/".
    /// </summary>
    public static string SafeReturnUrl(string? returnUrl) =>
        returnUrl is { Length: > 0 } url
        && url[0] == '/'
        && !url.StartsWith("//", StringComparison.Ordinal)
        && !url.StartsWith("/\\", StringComparison.Ordinal)
            ? url
            : "/";
}
