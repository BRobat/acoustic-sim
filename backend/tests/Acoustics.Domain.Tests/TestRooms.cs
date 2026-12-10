using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;

namespace Acoustics.Domain.Tests;

/// <summary>Ready-made valid rooms. Tests change one thing (with `with { … }`) and check the resulting error.</summary>
public static class TestRooms
{
    public static readonly IReadOnlyDictionary<string, MaterialProps> Materials = new Dictionary<string, MaterialProps>
    {
        ["mat-concrete"] = new("mat-concrete", "Concrete", [0.01, 0.01, 0.02, 0.02, 0.02, 0.03], 0.1),
        ["mat-glass"] = new("mat-glass", "Glass", [0.35, 0.25, 0.18, 0.12, 0.07, 0.04], 0.05),
        ["mat-carpet"] = new("mat-carpet", "Carpet", [0.08, 0.24, 0.57, 0.69, 0.71, 0.73], 0.2),
        ["mat-tile"] = new("mat-tile", "Acoustic tile", [0.50, 0.70, 0.60, 0.70, 0.70, 0.50], 0.3),
    };

    /// <summary>The spec §3.2 example: 6 × 4 m floor, 3 m high.</summary>
    public static RoomGeometry Rectangle() => FromPoints([(0, 0), (6, 0), (6, 4), (0, 4)]);

    /// <summary>An L shape: 6 × 6 with the (3..6, 3..6) quarter cut out.</summary>
    public static RoomGeometry LShape() => FromPoints([(0, 0), (6, 0), (6, 3), (3, 3), (3, 6), (0, 6)]);

    public static RoomGeometry FromPoints(IReadOnlyList<(double X, double Z)> points, double height = 3.0) => new(
        SchemaVersion: 1,
        Height: height,
        SnapStep: 0.1,
        Vertices: points.Select((p, i) => new Vertex($"v-{i + 1}", p.X, p.Z)).ToArray(),
        Walls: points.Select((_, i) => new SurfaceRef($"w-{i + 1}", "mat-concrete")).ToArray(),
        Floor: new SurfaceRef("floor", "mat-carpet"),
        Ceiling: new SurfaceRef("ceiling", "mat-tile"),
        Panels: [],
        Sources: [Source("s-1", 1.0, 1.5, 1.0)],
        Receivers: [new Receiver("r-1", "Seat A", new Vec3(2.0, 1.2, 2.5))],
        Environment: new EnvironmentSettings(20, 50, [40, 35, 30, 25, 20, 18]),
        Heatmap: new HeatmapSettings(1.2, 0.25));

    /// <summary>
    /// Adds a column (hole) and switches to schema version 2. Ids are <c>c{k}-v-{i}</c> and <c>c{k}-w-{i}</c>.
    /// Pass the points clockwise (e.g. from <see cref="Square"/>) for a valid column.
    /// </summary>
    public static RoomGeometry WithColumn(this RoomGeometry g, IReadOnlyList<(double X, double Z)> points, string materialId = "mat-concrete")
    {
        int k = g.Holes.Count + 1;
        var hole = new WallLoop(
            points.Select((p, i) => new Vertex($"c{k}-v-{i + 1}", p.X, p.Z)).ToArray(),
            points.Select((_, i) => new SurfaceRef($"c{k}-w-{i + 1}", materialId)).ToArray());
        return g with { SchemaVersion = 2, Holes = [.. g.Holes, hole] };
    }

    /// <summary>A square column footprint from (x, z) to (x + size, z + size), listed clockwise.</summary>
    public static (double X, double Z)[] Square(double x, double z, double size) =>
        [(x, z), (x, z + size), (x + size, z + size), (x + size, z)];

    /// <summary>Replaces the floor with a panel tree and switches to schema version 3.</summary>
    public static RoomGeometry WithFloor(this RoomGeometry g, PanelNode floor) => g with { SchemaVersion = 3, Floor = floor };

    /// <summary>Replaces the ceiling with a panel tree and switches to schema version 3.</summary>
    public static RoomGeometry WithCeiling(this RoomGeometry g, PanelNode ceiling) => g with { SchemaVersion = 3, Ceiling = ceiling };

    /// <summary>A panel; flat at <paramref name="y"/> when given, else at the default height.</summary>
    public static PanelNode Leaf(string id, string material, double? y = null) =>
        new(id, material, y is { } h ? new Plane(h) : null);

    /// <summary>A panel tilted around a hinge line: height <paramref name="y"/> on the hinge, rising to its left.</summary>
    public static PanelNode Tilted(string id, string material, double y, (double X, double Z) a, (double X, double Z) b, double tiltDeg) =>
        new(id, material, new Plane(y, new CutLine(a.X, a.Z, b.X, b.Z), tiltDeg));

    /// <summary>A split along the line a → b; <paramref name="left"/> is the part to the left of it.</summary>
    public static PanelNode Split(string id, (double X, double Z) a, (double X, double Z) b, PanelNode left, PanelNode right) =>
        new(id, Cut: new CutLine(a.X, a.Z, b.X, b.Z), Left: left, Right: right);

    /// <summary>The line x = <paramref name="x"/> through a room 4 m deep: its left side is x &lt; <paramref name="x"/>.</summary>
    public static ((double, double) A, (double, double) B) AtX(double x) => ((x, 0), (x, 4));

    /// <summary>Adds boxes and switches to schema version 4.</summary>
    public static RoomGeometry WithFurniture(this RoomGeometry g, params Furniture[] boxes) =>
        g with { SchemaVersion = 4, Furniture = [.. g.Furniture, .. boxes] };

    /// <summary>A box centred at (x, z): <paramref name="w"/> along x and <paramref name="d"/> along z before the yaw.</summary>
    public static Furniture Box(string id, double x, double z, double w = 1, double d = 0.6, double h = 0.75, double yaw = 0,
        string material = "mat-carpet", double elevation = 0) => new(id, "Box", material, x, z, w, d, h, yaw, elevation);

    public static SoundSource Source(string id, double x, double y, double z) => new(
        id, "Speaker", new Vec3(x, y, z), SourcePattern.Cardioid, 45, 0,
        new SourceLevel(90, SpectrumPreset.Pink, null));
}
