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
    public DbSet<Material> Materials => Set<Material>();
    public DbSet<Room> Rooms => Set<Room>();
    public DbSet<RoomVersion> RoomVersions => Set<RoomVersion>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<User>(e =>
        {
            e.HasIndex(x => x.GoogleSubject).IsUnique();
        });

        b.Entity<Material>(e =>
        {
            e.HasOne<User>().WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => x.OwnerId);
            e.HasData(BuiltInMaterials.All);
        });

        b.Entity<Room>(e =>
        {
            e.HasOne<User>().WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => new { x.OwnerId, x.UpdatedAt });
            e.HasMany(x => x.Versions).WithOne().HasForeignKey(v => v.RoomId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<RoomVersion>(e =>
        {
            e.HasIndex(x => new { x.RoomId, x.VersionNo }).IsUnique();
            e.Property(x => x.Geometry).HasJsonbConversion();
            e.Property(x => x.MaterialsSnapshot).HasJsonbConversion();
        });
    }
}
