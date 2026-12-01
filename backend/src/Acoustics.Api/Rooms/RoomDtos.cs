using System.ComponentModel.DataAnnotations;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;

namespace Acoustics.Api.Rooms;

public sealed record RoomSummaryDto(Guid Id, string Name, int LatestVersionNo, DateTimeOffset UpdatedAt);

public sealed record RoomDetailDto(
    Guid Id, string Name, int LatestVersionNo, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt, RoomGeometry Geometry);

public sealed record CreateRoomRequest(
    [Required, StringLength(200, MinimumLength = 1)] string Name,
    [Required] RoomGeometry Geometry);

public sealed record CreateRoomResponse(Guid Id, int VersionNo);

public sealed record RenameRoomRequest([Required, StringLength(200, MinimumLength = 1)] string Name);

public sealed record VersionSummaryDto(int VersionNo, DateTimeOffset CreatedAt, bool HasResults);

public sealed record SaveVersionRequest([Required] RoomGeometry Geometry, int BasedOnVersionNo);

public sealed record SaveVersionResponse(int VersionNo);

public sealed record RoomVersionDto(
    int VersionNo, DateTimeOffset CreatedAt, RoomGeometry Geometry, IReadOnlyList<MaterialProps> MaterialsSnapshot);
