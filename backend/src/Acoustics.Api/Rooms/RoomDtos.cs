using System.ComponentModel.DataAnnotations;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;

namespace Acoustics.Api.Rooms;

public sealed record RoomSummaryDto(Guid Id, string Name, string? RoomType, int LatestVersionNo, DateTimeOffset UpdatedAt);

public sealed record RoomDetailDto(
    Guid Id, string Name, string? RoomType, int LatestVersionNo, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt,
    RoomGeometry Geometry);

public sealed record CreateRoomRequest(
    [Required, StringLength(200, MinimumLength = 1)] string Name,
    [Required] RoomGeometry Geometry,
    [StringLength(Acoustics.Domain.Rooms.RoomTypes.MaxLength)] string? RoomType = null);

public sealed record CreateRoomResponse(Guid Id, int VersionNo);

/// <summary>Body of <c>PATCH /api/rooms/{id}</c>: room metadata (not versioned). Fields left out stay as they are.</summary>
public sealed record UpdateRoomRequest(
    [StringLength(200, MinimumLength = 1)] string? Name = null,
    [StringLength(Acoustics.Domain.Rooms.RoomTypes.MaxLength)] string? RoomType = null);

public sealed record VersionSummaryDto(int VersionNo, DateTimeOffset CreatedAt, bool HasResults);

public sealed record SaveVersionRequest([Required] RoomGeometry Geometry, int BasedOnVersionNo);

public sealed record SaveVersionResponse(int VersionNo);

public sealed record RoomVersionDto(
    int VersionNo, DateTimeOffset CreatedAt, RoomGeometry Geometry, IReadOnlyList<MaterialProps> MaterialsSnapshot);
