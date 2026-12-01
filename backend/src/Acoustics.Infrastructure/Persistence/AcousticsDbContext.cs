using Acoustics.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;

namespace Acoustics.Infrastructure.Persistence;

/// <summary>
/// One unit of work against PostgreSQL. Registered as <b>scoped</b>: each HTTP request
/// (or each worker job scope) gets its own instance. Table/column names are snake_case.
/// </summary>
public sealed class AcousticsDbContext(DbContextOptions<AcousticsDbContext> options) : DbContext(options)
{
    public DbSet<User> Users => Set<User>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<User>(e =>
        {
            e.HasIndex(x => x.GoogleSubject).IsUnique();
        });
    }
}
