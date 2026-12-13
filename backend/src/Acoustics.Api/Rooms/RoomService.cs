using Acoustics.Api.Materials;
using Acoustics.Domain.Errors;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;
using Acoustics.Domain.Rooms;
using Acoustics.Domain.Validation;
using Acoustics.Domain;
using Acoustics.Infrastructure.Blobs;
using Acoustics.Infrastructure.Persistence;
using Acoustics.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Acoustics.Api.Rooms;

public interface IRoomService
{
    Task<IReadOnlyList<RoomSummaryDto>> ListAsync(Guid userId, CancellationToken ct);
    Task<CreateRoomResponse> CreateAsync(Guid userId, CreateRoomRequest request, CancellationToken ct);
    Task<RoomDetailDto> GetAsync(Guid userId, Guid roomId, CancellationToken ct);
    /// <summary>Renames the room and/or sets its room type (metadata, not versioned).</summary>
    Task UpdateAsync(Guid userId, Guid roomId, UpdateRoomRequest request, CancellationToken ct);
    Task DeleteAsync(Guid userId, Guid roomId, CancellationToken ct);
    Task<IReadOnlyList<VersionSummaryDto>> ListVersionsAsync(Guid userId, Guid roomId, CancellationToken ct);
    Task<SaveVersionResponse> SaveVersionAsync(Guid userId, Guid roomId, SaveVersionRequest request, CancellationToken ct);
    Task<RoomVersionDto> GetVersionAsync(Guid userId, Guid roomId, int versionNo, CancellationToken ct);
}

/// <summary>
/// Rooms and their immutable versions (spec §5.3). Every query filters by owner, so another user's room
/// looks exactly like a room that doesn't exist (404).
/// </summary>
public sealed class RoomService(
    AcousticsDbContext db, IMaterialService materials, RoomValidator validator, IBlobStore blobs, TimeProvider clock,
    ILogger<RoomService> log) : IRoomService
{
    public async Task<IReadOnlyList<RoomSummaryDto>> ListAsync(Guid userId, CancellationToken ct) =>
        await db.Rooms.AsNoTracking()
            .Where(r => r.OwnerId == userId)
            .OrderByDescending(r => r.UpdatedAt)
            .Select(r => new RoomSummaryDto(r.Id, r.Name, r.RoomType, r.LatestVersionNo, r.UpdatedAt))
            .ToListAsync(ct);

    public async Task<CreateRoomResponse> CreateAsync(Guid userId, CreateRoomRequest request, CancellationToken ct)
    {
        RoomTypes.EnsureValid(request.RoomType);
        var (geometry, snapshot) = await PrepareAsync(userId, request.Geometry, ct);
        var now = clock.GetUtcNow();

        var room = new Room
        {
            Id = Guid.CreateVersion7(),
            OwnerId = userId,
            Name = request.Name.Trim(),
            RoomType = request.RoomType,
            LatestVersionNo = 1,
            CreatedAt = now,
            UpdatedAt = now,
        };
        room.Versions.Add(NewVersion(1, geometry, snapshot, now));

        db.Rooms.Add(room);
        await db.SaveChangesAsync(ct); // one transaction: INSERT room + INSERT version
        return new CreateRoomResponse(room.Id, 1);
    }

    public async Task<RoomDetailDto> GetAsync(Guid userId, Guid roomId, CancellationToken ct) =>
        await db.Rooms.AsNoTracking()
            .Where(r => r.Id == roomId && r.OwnerId == userId)
            .Select(r => new RoomDetailDto(
                r.Id, r.Name, r.RoomType, r.LatestVersionNo, r.CreatedAt, r.UpdatedAt,
                r.Versions.Single(v => v.VersionNo == r.LatestVersionNo).Geometry))
            .FirstOrDefaultAsync(ct)
        ?? throw new NotFoundException("Room", roomId);

    public async Task UpdateAsync(Guid userId, Guid roomId, UpdateRoomRequest request, CancellationToken ct)
    {
        var name = request.Name?.Trim();
        if (name is null && request.RoomType is null)
            throw new BadHttpRequestException("Nothing to update: send 'name' and/or 'roomType'.");
        if (name is { Length: 0 })
            throw new BadHttpRequestException("'name' must not be blank.");
        RoomTypes.EnsureValid(request.RoomType);

        var room = await db.Rooms.FirstOrDefaultAsync(r => r.Id == roomId && r.OwnerId == userId, ct)
            ?? throw new NotFoundException("Room", roomId);
        if (name is not null) room.Name = name;
        if (request.RoomType is not null) room.RoomType = request.RoomType;
        room.UpdatedAt = clock.GetUtcNow();
        await db.SaveChangesAsync(ct);
    }

    public async Task DeleteAsync(Guid userId, Guid roomId, CancellationToken ct)
    {
        // Versions, runs, jobs and results go with it (ON DELETE CASCADE). The blobs live outside the
        // database, so remember their folders first and delete them afterwards. A running job notices that
        // its row is gone at its next heartbeat and stops.
        var prefixes = await db.SimulationResults
            .Where(r => db.SimulationJobs.Any(j => j.Id == r.JobId && j.Run!.RoomVersion!.RoomId == roomId && j.Run.OwnerId == userId))
            .Select(r => r.BlobPrefix)
            .ToListAsync(ct);

        int deleted = await db.Rooms.Where(r => r.Id == roomId && r.OwnerId == userId).ExecuteDeleteAsync(ct);
        if (deleted == 0) throw new NotFoundException("Room", roomId);

        foreach (var prefix in prefixes)
        {
            try
            {
                await blobs.DeletePrefixAsync(prefix, CancellationToken.None);
            }
            catch (Exception e)
            {
                // Not fatal: ResultCleanupService removes orphaned folders later.
                log.LogWarning(e, "Could not delete blobs under {Prefix}", prefix);
            }
        }
    }

    public async Task<IReadOnlyList<VersionSummaryDto>> ListVersionsAsync(Guid userId, Guid roomId, CancellationToken ct)
    {
        await EnsureOwnedAsync(userId, roomId, ct);
        return await db.RoomVersions.AsNoTracking()
            .Where(v => v.RoomId == roomId)
            .OrderBy(v => v.VersionNo)
            .Select(v => new VersionSummaryDto(v.VersionNo, v.CreatedAt,
                db.SimulationJobs.Any(j => j.Run!.RoomVersionId == v.Id && j.Status == JobStatus.Succeeded)))
            .ToListAsync(ct);
    }

    public async Task<SaveVersionResponse> SaveVersionAsync(
        Guid userId, Guid roomId, SaveVersionRequest request, CancellationToken ct)
    {
        var room = await db.Rooms.FirstOrDefaultAsync(r => r.Id == roomId && r.OwnerId == userId, ct)
            ?? throw new NotFoundException("Room", roomId);

        if (request.BasedOnVersionNo != room.LatestVersionNo)
            throw StaleVersion(room.LatestVersionNo);

        var (geometry, snapshot) = await PrepareAsync(userId, request.Geometry, ct);
        var now = clock.GetUtcNow();

        room.LatestVersionNo++;
        room.UpdatedAt = now;
        var version = NewVersion(room.LatestVersionNo, geometry, snapshot, now);
        version.RoomId = room.Id;
        db.RoomVersions.Add(version);

        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            // Two saves based on the same version raced; the unique (room_id, version_no) index let only one win.
            throw StaleVersion(room.LatestVersionNo - 1);
        }

        return new SaveVersionResponse(room.LatestVersionNo);
    }

    public async Task<RoomVersionDto> GetVersionAsync(Guid userId, Guid roomId, int versionNo, CancellationToken ct) =>
        await db.RoomVersions.AsNoTracking()
            .Where(v => v.RoomId == roomId && v.VersionNo == versionNo)
            .Where(v => db.Rooms.Any(r => r.Id == roomId && r.OwnerId == userId))
            .Select(v => new RoomVersionDto(v.VersionNo, v.CreatedAt, v.Geometry, v.MaterialsSnapshot))
            .FirstOrDefaultAsync(ct)
        ?? throw new NotFoundException("Room version", $"{roomId}/{versionNo}");

    /// <summary>Fixes orientation (G6), validates (§4) and copies the materials used into a snapshot.</summary>
    private async Task<(RoomGeometry Geometry, IReadOnlyList<MaterialProps> Snapshot)> PrepareAsync(
        Guid userId, RoomGeometry input, CancellationToken ct)
    {
        var geometry = GeometryNormalizer.NormalizeOrientation(input);

        var materialIds = geometry.MaterialIds();
        var visible = await materials.GetVisibleAsync(userId, materialIds, ct);

        validator.ValidateOrThrow(geometry, visible);

        return (geometry, visible.Values.OrderBy(m => m.Id, StringComparer.Ordinal).ToList());
    }

    private async Task EnsureOwnedAsync(Guid userId, Guid roomId, CancellationToken ct)
    {
        if (!await db.Rooms.AnyAsync(r => r.Id == roomId && r.OwnerId == userId, ct))
            throw new NotFoundException("Room", roomId);
    }

    private static RoomVersion NewVersion(
        int versionNo, RoomGeometry geometry, IReadOnlyList<MaterialProps> snapshot, DateTimeOffset now) => new()
    {
        Id = Guid.CreateVersion7(),
        VersionNo = versionNo,
        Geometry = geometry,
        MaterialsSnapshot = snapshot,
        CreatedAt = now,
    };

    private static ConflictException StaleVersion(int latest) =>
        new($"The room has changed since you loaded it: the latest version is {latest}. Reload and apply your edits again.");
}
