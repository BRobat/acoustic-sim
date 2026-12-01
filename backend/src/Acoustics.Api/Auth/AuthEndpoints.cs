using Acoustics.Infrastructure.Persistence;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;

namespace Acoustics.Api.Auth;

public sealed record MeDto(Guid Id, string Email, string DisplayName);

public static class AuthEndpoints
{
    /// <summary>
    /// /auth/* (spec §5.1). For now only /auth/me; login/logout arrive with Google sign-in (milestone E).
    /// </summary>
    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/auth").WithTags("Auth");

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
}
