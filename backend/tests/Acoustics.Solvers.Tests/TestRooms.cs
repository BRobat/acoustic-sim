using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;
using Acoustics.Domain.Simulation;

namespace Acoustics.Solvers.Tests;

public static class TestRooms
{
    public static readonly IReadOnlyDictionary<string, MaterialProps> Materials = new Dictionary<string, MaterialProps>
    {
        ["hard"] = new("hard", "Hard", [0.02, 0.02, 0.02, 0.02, 0.02, 0.02], 0.1),
        ["medium"] = new("medium", "Medium", [0.2, 0.2, 0.2, 0.2, 0.2, 0.2], 0.1),
    };

    public static readonly AnimationSettings Animation = new(FrameIntervalMs: 1, MaxSeconds: 0.02, MaxSliceResolution: 64, RayPaths: 20);

    /// <summary>6 × 4 × 3 m (spec §3.2 example).</summary>
    public static RoomGeometry Rectangle(string material = "medium") => FromPoints([(0, 0), (6, 0), (6, 4), (0, 4)], material);

    public static RoomGeometry LShape() => FromPoints([(0, 0), (6, 0), (6, 3), (3, 3), (3, 6), (0, 6)], "medium");

    public static RoomGeometry FromPoints(IReadOnlyList<(double X, double Z)> points, string material) => new(
        SchemaVersion: 1,
        Height: 3.0,
        SnapStep: 0.1,
        Vertices: points.Select((p, i) => new Vertex($"v-{i + 1}", p.X, p.Z)).ToArray(),
        Walls: points.Select((_, i) => new SurfaceRef($"w-{i + 1}", material)).ToArray(),
        Floor: new SurfaceRef("floor", material),
        Ceiling: new SurfaceRef("ceiling", material),
        Panels: [],
        Sources: [new SoundSource("s-1", "Speaker", new Vec3(1, 1.5, 1), SourcePattern.Omni, 0, 0, new SourceLevel(90, SpectrumPreset.Pink, null))],
        Receivers: [new Receiver("r-1", "Seat A", new Vec3(4, 1.2, 2.5))],
        Environment: new EnvironmentSettings(20, 50, [40, 35, 30, 25, 20, 18]),
        Heatmap: new HeatmapSettings(1.2));

    /// <summary>Adds a column (hole) and switches to schema version 2. Pass the points clockwise (e.g. from <see cref="Square"/>).</summary>
    public static RoomGeometry WithColumn(this RoomGeometry g, IReadOnlyList<(double X, double Z)> points, string material = "medium")
    {
        int k = g.Holes.Count + 1;
        var hole = new WallLoop(
            points.Select((p, i) => new Vertex($"c{k}-v-{i + 1}", p.X, p.Z)).ToArray(),
            points.Select((_, i) => new SurfaceRef($"c{k}-w-{i + 1}", material)).ToArray());
        return g with { SchemaVersion = 2, Holes = [.. g.Holes, hole] };
    }

    /// <summary>A square column footprint from (x, z) to (x + size, z + size), listed clockwise.</summary>
    public static (double X, double Z)[] Square(double x, double z, double size) =>
        [(x, z), (x, z + size), (x + size, z + size), (x + size, z)];

    public static RoomModel Model(RoomGeometry g) => RoomModel.Build(g, Materials);

    public static SimulationSettings Settings(RoomGeometry g, SimulationPreset preset = SimulationPreset.Draft) =>
        Acoustics.Solvers.Settings.SettingsResolver.Resolve(preset, null, g, Model(g), Animation, null).Settings;
}
