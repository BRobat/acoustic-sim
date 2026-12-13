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
    public DbSet<SimulationRun> SimulationRuns => Set<SimulationRun>();
    public DbSet<SimulationJob> SimulationJobs => Set<SimulationJob>();
    public DbSet<SimulationResult> SimulationResults => Set<SimulationResult>();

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
            e.Property(x => x.RoomType).HasMaxLength(Acoustics.Domain.Rooms.RoomTypes.MaxLength);
            e.HasMany(x => x.Versions).WithOne().HasForeignKey(v => v.RoomId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<RoomVersion>(e =>
        {
            e.HasIndex(x => new { x.RoomId, x.VersionNo }).IsUnique();
            e.Property(x => x.Geometry).HasJsonbConversion();
            e.Property(x => x.MaterialsSnapshot).HasJsonbConversion();
        });

        b.Entity<SimulationRun>(e =>
        {
            e.HasOne(x => x.RoomVersion).WithMany().HasForeignKey(x => x.RoomVersionId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => new { x.OwnerId, x.CreatedAt });
            e.Property(x => x.Preset).HasConversion<string>();
            e.Property(x => x.Settings).HasJsonbConversion();
            e.HasMany(x => x.Jobs).WithOne(j => j.Run).HasForeignKey(j => j.RunId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<SimulationJob>(e =>
        {
            // Stored as text ('Queued', 'Running', …) so the raw claim SQL in JobQueue can use the names.
            e.Property(x => x.Method).HasConversion<string>();
            e.Property(x => x.Status).HasConversion<string>();
            e.HasIndex(x => new { x.Status, x.CreatedAt }); // queue polling
            e.HasIndex(x => x.RunId);
            e.HasOne(x => x.Result).WithOne().HasForeignKey<SimulationResult>(r => r.JobId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<SimulationResult>(e =>
        {
            e.HasKey(x => x.JobId);
            e.Property(x => x.Metadata).HasJsonbConversion();
        });
    }
}
