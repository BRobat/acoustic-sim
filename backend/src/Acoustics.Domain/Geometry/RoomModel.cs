using Acoustics.Domain.Materials;

namespace Acoustics.Domain.Geometry;

public enum SurfaceKind { Wall, Floor, Ceiling }

/// <summary>
/// A flat surface of the room with its material. <see cref="Polygon"/> is the corner list (a rectangle for a wall),
/// <see cref="Normal"/> points into the room, towards the air (spec §3.3). For a column's wall that is away from
/// the column. <see cref="Holes"/> are the polygons cut out of the floor and ceiling by columns (empty for walls).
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
    public required double Height { get; init; }
    /// <summary>Floor area without the columns (outer loop minus holes), in m².</summary>
    public required double FloorArea { get; init; }

    /// <summary>V = floor area × height, in m³.</summary>
    public double Volume => FloorArea * Height;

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
        var surfaces = new List<Surface>();
        double h = g.Height;

        // Outer walls first, then the columns' walls. The same formula gives the normal towards the air for both:
        // the air is on the left of every wall (outer loop counter-clockwise, holes clockwise).
        foreach (var (a, b, wall) in g.WallSegments())
        {
            double dx = b.X - a.X, dz = b.Z - a.Z;
            double length = Math.Sqrt(dx * dx + dz * dz);
            // Inward normal of edge a→b: (−dz, 0, dx) / length.
            var normal = new Vec3(-dz / length, 0, dx / length);
            var corners = new[] { new Vec3(a.X, 0, a.Z), new Vec3(b.X, 0, b.Z), new Vec3(b.X, h, b.Z), new Vec3(a.X, h, a.Z) };
            surfaces.Add(Make(wall, SurfaceKind.Wall, corners, normal, length * h, materials));
        }

        double floorArea = g.FloorArea();
        Vec3[] AtHeight(IReadOnlyList<Vertex> loop, double y) => loop.Select(v => new Vec3(v.X, y, v.Z)).ToArray();
        IReadOnlyList<Vec3>[] HolesAt(double y) => g.Holes.Select(hole => (IReadOnlyList<Vec3>)AtHeight(hole.Vertices, y)).ToArray();
        surfaces.Add(Make(g.Floor, SurfaceKind.Floor, AtHeight(g.Vertices, 0), Vec3.UnitY, floorArea, materials) with { Holes = HolesAt(0) });
        surfaces.Add(Make(g.Ceiling, SurfaceKind.Ceiling, AtHeight(g.Vertices, h), -Vec3.UnitY, floorArea, materials) with { Holes = HolesAt(h) });

        double total = surfaces.Sum(s => s.Area);
        var absorptionArea = new double[Bands.Count];
        foreach (var s in surfaces)
            for (int b = 0; b < Bands.Count; b++)
                absorptionArea[b] += s.Area * s.Absorption[b];

        return new RoomModel
        {
            Surfaces = surfaces,
            Height = h,
            FloorArea = floorArea,
            TotalSurfaceArea = total,
            AbsorptionArea = absorptionArea,
            MeanAbsorption = absorptionArea.Select(a => a / total).ToArray(),
        };
    }

    private static Surface Make(
        SurfaceRef r, SurfaceKind kind, Vec3[] polygon, Vec3 normal, double area,
        IReadOnlyDictionary<string, MaterialProps> materials)
    {
        if (!materials.TryGetValue(r.MaterialId, out var m))
            throw new InvalidOperationException($"Material '{r.MaterialId}' used by '{r.Id}' is missing; validate the geometry first.");
        return new Surface(r.Id, kind, polygon, normal, area, m.Absorption, m.Scattering);
    }
}
