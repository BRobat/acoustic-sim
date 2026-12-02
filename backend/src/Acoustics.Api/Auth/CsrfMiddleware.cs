using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc;

namespace Acoustics.Api.Auth;

/// <summary>
/// CSRF protection for the cookie-authenticated API (spec §5.6), using the "double submit" pattern Angular expects:
/// <list type="bullet">
/// <item>Safe requests (GET/HEAD/OPTIONS) under <c>/api</c> and <c>/auth</c> get a fresh <c>XSRF-TOKEN</c> cookie
/// that JavaScript can read. The token is tied to the signed-in user.</item>
/// <item>Unsafe requests (POST/PUT/PATCH/DELETE) there must echo it back in the <c>X-XSRF-TOKEN</c> header,
/// otherwise 400. A malicious site can make the browser send our cookies, but it can't read them to set the header.</item>
/// </list>
/// Runs after UseAuthorization, so an anonymous mutation gets 401 rather than 400.
/// </summary>
/// <summary>
/// Marks a GET endpoint whose response must stay cacheable: no XSRF token is issued there, because
/// issuing one makes antiforgery add <c>Cache-Control: no-cache, no-store</c>.
/// </summary>
[AttributeUsage(AttributeTargets.Method | AttributeTargets.Class)]
public sealed class SkipXsrfTokenAttribute : Attribute;

public sealed class CsrfMiddleware(RequestDelegate next, IAntiforgery antiforgery, IHostEnvironment env)
{
    public const string CookieName = "XSRF-TOKEN";
    public const string HeaderName = "X-XSRF-TOKEN";

    public async Task InvokeAsync(HttpContext http)
    {
        var path = http.Request.Path;
        if (!path.StartsWithSegments("/api") && !path.StartsWithSegments("/auth"))
        {
            await next(http);
            return;
        }

        var method = http.Request.Method;
        if (HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method))
        {
            if (http.GetEndpoint()?.Metadata.GetMetadata<SkipXsrfTokenAttribute>() is not null)
            {
                await next(http);
                return;
            }

            var tokens = antiforgery.GetAndStoreTokens(http); // also sets the HttpOnly half of the pair
            http.Response.Cookies.Append(CookieName, tokens.RequestToken!, new CookieOptions
            {
                HttpOnly = false, // Angular must read it
                SameSite = SameSiteMode.Lax,
                Secure = AuthSetup.RequireSecureCookies(env) || http.Request.IsHttps,
                Path = "/",
            });
        }
        else if (!await antiforgery.IsRequestValidAsync(http))
        {
            var problems = http.RequestServices.GetRequiredService<IProblemDetailsService>();
            http.Response.StatusCode = StatusCodes.Status400BadRequest;
            await problems.WriteAsync(new ProblemDetailsContext
            {
                HttpContext = http,
                ProblemDetails = new ProblemDetails
                {
                    Type = "https://acoustic-sim/errors/antiforgery",
                    Title = "Missing or invalid antiforgery token",
                    Status = StatusCodes.Status400BadRequest,
                    Detail = $"Send the {CookieName} cookie value in the {HeaderName} header.",
                },
            });
            return;
        }

        await next(http);
    }
}
