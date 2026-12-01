using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;

namespace Acoustics.Infrastructure.Persistence.Entities;

/// <summary>
/// One saved state of a room. Never changed after it is created. Geometry and the materials it used are stored
/// as jsonb documents, so old versions stay reproducible even if a user later edits a material.
/// </summary>
public sealed class RoomVersion
{
    public Guid Id { get; set; }
    public Guid RoomId { get; set; }
    public int VersionNo { get; set; }
    public required RoomGeometry Geometry { get; set; }
    public required IReadOnlyList<MaterialProps> MaterialsSnapshot { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}
