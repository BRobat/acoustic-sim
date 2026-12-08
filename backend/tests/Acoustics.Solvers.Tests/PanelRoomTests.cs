using System.Runtime.InteropServices;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;
using Acoustics.Domain.Results;
using Acoustics.Solvers.Geometric;

namespace Acoustics.Solvers.Tests;

/// <summary>The geometric method in rooms with floor and ceiling panels: steps, slopes, a gable roof.</summary>
public sealed class PanelRoomTests
{
    private static RoomGeometry Room(Vec3 source, params Vec3[] receivers) =>
        TestRooms.FromPoints([(0, 0), (6, 0), (6, 4), (0, 4)], "m") with
        {
            SchemaVersion = 3,
            Sources = [new SoundSource("s", "S", source, SourcePattern.Omni, 0, 0, new SourceLevel(90, SpectrumPreset.Pink, null))],
            Receivers = receivers.Select((p, i) => new Receiver($"r-{i + 1}", "R", p)).ToArray(),
        };

    /// <summary>Floor split at x = 3 (left: x &lt; 3); the right half raised to <paramref name="raise"/>.</summary>
    private static PanelNode FloorStep(double raise) =>
        new("fs", Cut: new CutLine(3, 0, 3, 4), Left: new PanelNode("fL", "m"), Right: new PanelNode("fR", "m", new Plane(raise)));

    /// <summary>A gable: 2.5 m at x = 0 and 6, a 4 m ridge at x = 3.</summary>
    private static PanelNode Gable()
    {
        double tilt = Math.Atan(1.5 / 3) * 180 / Math.PI;
        return new("cs", Cut: new CutLine(3, 0, 3, 4),
            Left: new PanelNode("cL", "m", new Plane(2.5, new CutLine(0, 4, 0, 0), tilt)),
            Right: new PanelNode("cR", "m", new Plane(2.5, new CutLine(6, 0, 6, 4), tilt)));
    }

    private static RoomModel Model(RoomGeometry g, double alpha, double scattering) => RoomModel.Build(g,
        new Dictionary<string, MaterialProps> { ["m"] = new("m", "M", Enumerable.Repeat(alpha, 6).ToArray(), scattering) });

    private static SimulationOutput Solve(RoomGeometry g, RoomModel room, int rays, int ism, out TraceStats stats)
    {
        var s = TestRooms.Settings(TestRooms.Rectangle()) with { RayCount = rays, IsmOrder = ism, IrLengthS = 1.2, HeatmapSpacingM = 0.5 };
        return new GeometricSolver().Run(new SimulationInput(g, room, s), new Progress<SolverProgress>(), CancellationToken.None, out stats);
    }

    [Fact]
    public void Image_source_reflects_off_a_tilted_ceiling()
    {
        // Ceiling y = 2 + x (45° up from a hinge on x = 0). The source (1, 1.5, 2) mirrors to (−0.5, 3, 2);
        // to the receiver (2, 1.5, 2) that is √8.5 m, hitting the ceiling at (0.4375, 2.4375, 2).
        var g = Room(new Vec3(1, 1.5, 2)) with { Ceiling = new PanelNode("c", "m", new Plane(2, new CutLine(0, 4, 0, 0), 45)) };
        var images = new ImageSources(g, Model(g, 0.2, 0), g.Sources[0], maxOrder: 1);
        Assert.Contains(images.ArrivalsAt(new Vec3(2, 1.5, 2)), a => a.Order == 1 && Math.Abs(a.Distance - Math.Sqrt(8.5)) < 1e-9);
    }

    [Fact]
    public void A_floor_step_blocks_the_direct_sound_only_when_it_is_in_the_way()
    {
        var g = Room(new Vec3(1, 0.5, 2)) with { Floor = FloorStep(1.0) };
        var images = new ImageSources(g, Model(g, 0.2, 0), g.Sources[0], maxOrder: 1);
        Assert.DoesNotContain(images.ArrivalsAt(new Vec3(5, 1.1, 2)), a => a.Order == 0); // passes 0.8 m high at x = 3
        Assert.Contains(images.ArrivalsAt(new Vec3(5, 2.0, 2)), a => a.Order == 0);       // passes 1.25 m high
    }

    [Fact]
    public void A_riser_reflects_like_a_wall()
    {
        // The riser x = 3 (0 … 1 m, facing −x) mirrors the source (1, 0.5, 2) to (5, 0.5, 2).
        var g = Room(new Vec3(1, 0.5, 2)) with { Floor = FloorStep(1.0) };
        var images = new ImageSources(g, Model(g, 0.2, 0), g.Sources[0], maxOrder: 1);
        // To (1, 0.5, 3): √(16 + 1) m, hitting x = 3 at z = 2.5, y = 0.5 — on the riser.
        Assert.Contains(images.ArrivalsAt(new Vec3(1, 0.5, 3)), a => a.Order == 1 && Math.Abs(a.Distance - Math.Sqrt(17)) < 1e-9);
    }

    [Theory]
    [InlineData("step")]
    [InlineData("gable")]
    [InlineData("both")]
    public void Rays_agree_with_eyring_and_stay_inside(string shape)
    {
        var g = Room(new Vec3(1.1, 1.5, 1.2), new Vec3(4.2, 1.6, 2.5), new Vec3(2.3, 1.7, 3.1));
        if (shape is "step" or "both") g = g with { Floor = FloorStep(0.3) };
        if (shape is "gable" or "both") g = g with { Ceiling = Gable() };
        var room = Model(g, 0.2, 0.5);
        var o = Solve(g, room, 50_000, 3, out var stats);
        var m = o.Metadata;

        for (int b = 0; b < Bands.Count; b++)
        {
            double t = m.Receivers.Average(r => r.Bands.T30[b]!.Value);
            Assert.InRange(t / m.Room.EyringT[b], 0.9, 1.1);
        }
        Assert.True(stats.LostRays <= 2, $"{stats.LostRays} rays escaped");
        Assert.Equal(room.Volume, m.Room.Volume, 9);

        var anim = Assert.IsType<RayPathsAnimation>(m.Animation);
        var points = MemoryMarshal.Cast<byte, float>(o.Blobs.Single(b => b.Name == "anim.rays").Data).ToArray();
        for (int k = 0; k < anim.Paths * anim.MaxPoints; k++)
        {
            if (float.IsNaN(points[k * 4 + 3])) continue;
            double x = points[k * 4], y = points[k * 4 + 1], z = points[k * 4 + 2];
            double cx = Math.Clamp(x, 1e-4, 6 - 1e-4), cz = Math.Clamp(z, 1e-4, 4 - 1e-4);
            Assert.InRange(y, g.FloorY(cx, cz) - 2e-3, g.CeilingY(cx, cz) + 2e-3);
        }
    }

    [Fact]
    public void Heatmap_cells_sit_above_the_local_floor()
    {
        var g = Room(new Vec3(1.1, 1.5, 1.2)) with { Floor = FloorStep(0.5), Heatmap = new HeatmapSettings(1.2) };
        var grid = HeatmapGrid.Create(g.Vertices, 1);
        var cells = ResultBuilder.CellsInside(g, grid, 1.2);
        Assert.Equal(24, cells.Count);
        Assert.All(cells, c => Assert.Equal(c.Position.X < 3 ? 1.2 : 1.7, c.Position.Y, 9));
    }

    [Fact]
    public void Heatmap_cells_that_would_be_above_the_ceiling_are_left_out()
    {
        // The ceiling falls from 3 m at x = 0 to 1 m at x = 6; at 1.2 m above the floor only cells where it is higher remain.
        double tilt = -Math.Atan(2.0 / 6) * 180 / Math.PI;
        var g = Room(new Vec3(1.1, 1.5, 1.2)) with { Ceiling = new PanelNode("c", "m", new Plane(3, new CutLine(0, 4, 0, 0), tilt)) };
        var cells = ResultBuilder.CellsInside(g, HeatmapGrid.Create(g.Vertices, 1), 1.2);
        Assert.All(cells, c => Assert.True(c.Position.Y < g.CeilingY(c.Position.X, c.Position.Z)));
        Assert.Equal(4 * 5, cells.Count); // x = 0.5 … 4.5 (at 5.5 the ceiling is 1.17 m)
    }
}
