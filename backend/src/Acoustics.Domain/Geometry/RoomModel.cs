using Acoustics.Domain.Materials;

namespace Acoustics.Domain.Geometry;

/// <summary>What a surface belongs to. <see cref="Furniture"/> covers the top and sides of a box (normals out of the box).</summary>
public enum SurfaceKind { Wall, Floor, Ceiling, Furniture }

/// <summary>
/// A flat surface of the room with its material. <see cref="Polygon"/> is the corner list: for a wall, the bottom edge
/// from its start to its end (following the floor), then the top edge back (following the ceiling); a rectangle in a
/// flat room. <see cref="Normal"/> points into the room, towards the air (spec §3.3). For a column's wall that is away
/// from the column. <see cref="Holes"/> are the polygons cut out of floor and ceiling panels by columns (empty for
/// walls). Kind <see cref="SurfaceKind.Floor"/>/<see cref="SurfaceKind.Ceiling"/> also covers the vertical risers
/// between panels at different heights.
/// </summary>
public sealed record Surface(
    string Id,
    SurfaceKind Kind,
    IReadOnlyList<Vec3> Polygon,
    Vec3 Normal,
    double Area,
    IReadOnlyList<double> Absorption,
    double Scattering,
    IReadOnlyList<IReadOnlyList<Vec3>>? Holes = null)
{
    public IReadOnlyList<IReadOnlyList<Vec3>> Holes { get; init; } = Holes ?? [];
}

/// <summary>The solver-ready form of a validated geometry: surfaces plus derived values (spec §3.3).</summary>
public sealed class RoomModel
{
    public required IReadOnlyList<Surface> Surfaces { get; init; }
    /// <summary>The geometry these surfaces were built from (heights, clearance, the plan).</summary>
    public required RoomShape Shape { get; init; }
    /// <summary>The lowest floor point and the highest ceiling point (y = 0 and the room height for a flat room).</summary>
    public required double MinY { get; init; }
    public required double MaxY { get; init; }
    /// <summary>Floor area of the plan, without the columns (outer loop minus holes), in m².</summary>
    public required double FloorArea { get; init; }

    /// <summary>The air volume between the floor and the ceiling, in m³ (floor area × height for a flat room).</summary>
    public required double Volume { get; init; }

    /// <summary>S = total area of all surfaces, in m².</summary>
    public required double TotalSurfaceArea { get; init; }

    /// <summary>ᾱ_b = Σ Sᵢ αᵢb / S, per band.</summary>
    public required IReadOnlyList<double> MeanAbsorption { get; init; }

    /// <summary>Σ Sᵢ αᵢb per band (equivalent absorption area A, in m²).</summary>
    public required IReadOnlyList<double> AbsorptionArea { get; init; }

    /// <summary>
    /// Builds the surfaces. The geometry must already be valid (see <see cref="Validation.RoomValidator"/>), and
    /// <paramref name="materials"/> must contain every material it references.
    /// </summary>
    public static RoomModel Build(RoomGeometry g, IReadOnlyDictionary<string, MaterialProps> materials)
    {
        var shape = RoomShape.Build(g);
        var surfaces = shape.Surfaces.Select(s => Make(s, materials)).ToList();

        double total = surfaces.Sum(s => s.Area);
        var absorptionArea = new double[Bands.Count];
        foreach (var s in surfaces)
            for (int b = 0; b < Bands.Count; b++)
                absorptionArea[b] += s.Area * s.Absorption[b];

        return new RoomModel
        {
            Surfaces = surfaces,
            Shape = shape,
            MinY = shape.MinY,
            MaxY = shape.MaxY,
            FloorArea = shape.FloorArea,
            Volume = shape.Volume,
            TotalSurfaceArea = total,
            AbsorptionArea = absorptionArea,
            MeanAbsorption = absorptionArea.Select(a => a / total).ToArray(),
        };
    }

    private static Surface Make(ShapeSurface s, IReadOnlyDictionary<string, MaterialProps> materials)
    {
        if (!materials.TryGetValue(s.MaterialId, out var m))
            throw new InvalidOperationException($"Material '{s.MaterialId}' used by '{s.Id}' is missing; validate the geometry first.");
        return new Surface(s.Id, s.Kind, s.Polygon, s.Normal, s.Area, m.Absorption, m.Scattering, s.Holes);
    }
}
