using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;
using Acoustics.Domain.Results;
using Acoustics.Solvers.Estimation;
using Acoustics.Solvers.Geometric;
using Acoustics.Solvers.Wave;

namespace Acoustics.Solvers.Tests;

/// <summary>Both methods in a 6 × 4 × 3 m room with furniture boxes: the boxes reflect, block and take air away.</summary>
public sealed class FurnitureRoomTests
{
    private static RoomGeometry Room(Vec3 source, params Furniture[] boxes) =>
        TestRooms.FromPoints([(0, 0), (6, 0), (6, 4), (0, 4)], "m") with
        {
            SchemaVersion = 4,
            Furniture = boxes,
            Sources = [new SoundSource("s", "S", source, SourcePattern.Omni, 0, 0, new SourceLevel(90, SpectrumPreset.Pink, null))],
            Receivers = [new Receiver("r-1", "R", new Vec3(5, 1.5, 3))],
        };

    private static Furniture Box(double x, double z, double w, double d, double h, double yaw = 0) => new("b", "Box", "m", x, z, w, d, h, yaw);

    private static RoomModel Model(RoomGeometry g, double alpha = 0.2, double scattering = 0) => RoomModel.Build(g,
        new Dictionary<string, MaterialProps> { ["m"] = new("m", "M", Enumerable.Repeat(alpha, 6).ToArray(), scattering) });

    [Fact]
    public void Image_source_reflects_off_a_box_top()
    {
        // The top y = 1 (x 2…4) mirrors the source (2.5, 1.5, 2) to (2.5, 0.5, 2); to (3.5, 1.5, 2) that is √2 m,
        // hitting the top at (3, 1, 2).
        var g = Room(new Vec3(2.5, 1.5, 2), Box(3, 2, 2, 2, 1));
        var images = new ImageSources(g, Model(g), g.Sources[0], maxOrder: 1);
        Assert.Contains(images.ArrivalsAt(new Vec3(3.5, 1.5, 2)), a => a.Order == 1 && Math.Abs(a.Distance - Math.Sqrt(2)) < 1e-9);
    }

    [Fact]
    public void A_box_side_reflects_outwards_and_blocks_the_direct_sound()
    {
        // A 1.5 m tall box between x = 2.5 and 3.5.
        var g = Room(new Vec3(1, 0.7, 2), Box(3, 2, 1, 3, 1.5));
        var images = new ImageSources(g, Model(g), g.Sources[0], maxOrder: 1);
        Assert.DoesNotContain(images.ArrivalsAt(new Vec3(5, 0.7, 2)), a => a.Order == 0);
        Assert.Contains(images.ArrivalsAt(new Vec3(5, 2.9, 2)), a => a.Order == 0);
        // The side x = 2.5 (facing −x) mirrors the source to (4, 0.7, 2).
        Assert.Contains(images.ArrivalsAt(new Vec3(1, 0.7, 2.5)), a => a.Order == 1 && Math.Abs(a.Distance - Math.Sqrt(9 + 0.25)) < 1e-9);
    }

    [Fact]
    public void Rays_agree_with_eyring_and_never_enter_a_box()
    {
        var box = Box(3.5, 1.5, 1.2, 0.8, 0.9, yaw: 20);
        var g = Room(new Vec3(1.1, 1.5, 1.2), box) with
        {
            Receivers = [new Receiver("r-1", "R", new Vec3(4.8, 1.6, 3.2)), new Receiver("r-2", "R", new Vec3(2.3, 1.7, 3.1))],
        };
        var room = Model(g, 0.2, 0.5);
        var s = TestRooms.Settings(TestRooms.Rectangle()) with { RayCount = 50_000, IsmOrder = 3, IrLengthS = 1.2, HeatmapSpacingM = 0.5 };
        var o = new GeometricSolver().Run(new SimulationInput(g, room, s), new Progress<SolverProgress>(), CancellationToken.None, out var stats);
        var m = o.Metadata;

        for (int b = 0; b < Bands.Count; b++)
            Assert.InRange(m.Receivers.Average(r => r.Bands.T30[b]!.Value) / m.Room.EyringT[b], 0.9, 1.1);
        Assert.True(stats.LostRays <= 2, $"{stats.LostRays} rays escaped");
        Assert.Equal(72 - 1.2 * 0.8 * 0.9, m.Room.Volume, 9);
    }

    [Fact]
    public void Heatmap_cells_inside_a_box_are_left_out()
    {
        var g = Room(new Vec3(1.1, 1.5, 1.2), Box(3, 2, 2, 2, 1.5));
        var cells = ResultBuilder.CellsInside(g, HeatmapGrid.Create(g.Vertices, 1), 1.2);
        Assert.Equal(24 - 4, cells.Count);
        Assert.DoesNotContain(cells, c => c.Position.X is > 2 and < 4 && c.Position.Z is > 1 and < 3);
    }

    [Fact]
    public void Wave_columns_start_on_the_box_top_and_its_faces_absorb_like_the_real_surfaces()
    {
        var g = Room(new Vec3(1.1, 1.5, 1.2), Box(3, 2, 2, 2, 1));
        var room = Model(g);
        var sim = new FdtdSimulation(g, room, FdtdGrid.For(g, 500), Enumerable.Repeat(1.0, room.Surfaces.Count).ToArray());
        double dx = sim.Grid.Dx;
        int Col(double v) => (int)(v / dx);
        Assert.Equal((int)Math.Round(1 / dx), sim.Lo(Col(3), Col(2)));
        Assert.Equal(0, sim.FloorCell(Col(3), Col(2)));
        Assert.Equal(0, sim.Lo(Col(1), Col(2)));
        Assert.Equal(1, sim.BoundaryAdmittanceArea / room.TotalSurfaceArea, 5);
        Assert.All(sim.FacesPerSurface, n => Assert.True(n > 0));
    }
}
