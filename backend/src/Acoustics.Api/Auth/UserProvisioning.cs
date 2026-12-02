using Acoustics.Infrastructure.Persistence;
using Acoustics.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Acoustics.Api.Auth;

/// <summary>Creates or refreshes our <c>users</c> row when someone signs in with Google.</summary>
public interface IUserProvisioning
{
    /// <summary>Finds the user by Google subject (<c>sub</c>), creating them on first sign-in. Returns our <c>users.id</c>.</summary>
    Task<Guid> UpsertGoogleUserAsync(string googleSubject, string email, string displayName, CancellationToken ct);
}

public sealed class UserProvisioning(AcousticsDbContext db, TimeProvider clock) : IUserProvisioning
{
    public async Task<Guid> UpsertGoogleUserAsync(string googleSubject, string email, string displayName, CancellationToken ct)
    {
        var user = await db.Users.FirstOrDefaultAsync(u => u.GoogleSubject == googleSubject, ct);
        if (user is null)
        {
            user = new User
            {
                Id = Guid.CreateVersion7(),
                GoogleSubject = googleSubject,
                Email = email,
                DisplayName = displayName,
                CreatedAt = clock.GetUtcNow(),
            };
            db.Users.Add(user);
        }
        else
        {
            // Email and name can change on the Google side; keep ours current.
            user.Email = email;
            user.DisplayName = displayName;
        }

        try
        {
            await db.SaveChangesAsync(ct);
            return user.Id;
        }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            // Two first sign-ins for the same account raced and the other one inserted the row first.
            db.ChangeTracker.Clear();
            return await db.Users.Where(u => u.GoogleSubject == googleSubject).Select(u => u.Id).SingleAsync(ct);
        }
    }
}
