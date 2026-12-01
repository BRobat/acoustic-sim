using System.Security.Claims;
using System.Text.Encodings.Web;
using Acoustics.Infrastructure.Persistence;
using Acoustics.Infrastructure.Persistence.Entities;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Acoustics.Api.Auth;

/// <summary>
/// DEVELOPMENT ONLY, temporary until Google sign-in (milestone E): signs every request in as a fixed "Dev User".
/// It is registered only when the environment is Development (see Program.cs), so it can't be enabled in production.
/// </summary>
public sealed class DevAuthHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "DevStub";

    public static readonly Guid UserId = Guid.Parse("de000000-0000-4000-8000-000000000001");
    public const string Email = "dev@localhost";
    public const string DisplayName = "Dev User";

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var identity = new ClaimsIdentity(
            [
                new Claim(AppClaims.UserId, UserId.ToString()),
                new Claim(ClaimTypes.Email, Email),
                new Claim(ClaimTypes.Name, DisplayName),
            ],
            SchemeName);
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName)));
    }

    /// <summary>Makes sure the dev user's row exists (rooms and materials reference users.id).</summary>
    public static async Task EnsureDevUserAsync(AcousticsDbContext db, TimeProvider clock, CancellationToken ct)
    {
        if (await db.Users.AnyAsync(u => u.Id == UserId, ct)) return;

        db.Users.Add(new User
        {
            Id = UserId,
            GoogleSubject = "dev-stub",
            Email = Email,
            DisplayName = DisplayName,
            CreatedAt = clock.GetUtcNow(),
        });
        await db.SaveChangesAsync(ct);
    }
}
