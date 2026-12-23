using System.Runtime.InteropServices;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;
using Acoustics.Domain.Physics;
using Acoustics.Domain.Results;
using Acoustics.Solvers.Wave;

namespace Acoustics.Solvers.Tests;

/// <summary>Physics validation of the wave method (spec §11.1). The kernel itself is tested in FdtdKernelTests.</summary>
public sealed class WaveSolverTests
{
    internal static RoomGeometry Room((double, double)[] points, double height, double snapStep, Vec3 source, params Vec3[] receivers)
    {
        var g = TestRooms.FromPoints(points, "m");
        return g with
        {
            Height = height,
            SnapStep = snapStep,
            Sources = [new SoundSource("s", "S", source, SourcePattern.Omni, 0, 0, new SourceLevel(90, SpectrumPreset.Pink, null))],
            Receivers = receivers.Select((p, i) => new Receiver($"r-{i + 1}", "R", p)).ToArray(),
        };
    }

    internal static SimulationInput Input(RoomGeometry g, double alpha, double scattering, double fGrid, double ir, double spacing = 1)
    {
        var room = RoomModel.Build(g, new Dictionary<string, MaterialProps> { ["m"] = new("m", "M", Enumerable.Repeat(alpha, 6).ToArray(), scattering) });
        var s = TestRooms.Settings(TestRooms.Rectangle()) with { FdtdGridMaxHz = fGrid, IrLengthS = ir, HeatmapSpacingM = spacing, RayCount = 100_000, IsmOrder = 3 };
        return new SimulationInput(g, room, s);
    }

    private static WaveSolver Solver() => MetalTests.Enabled ? new(new WaveExecution(WaveBackend.Metal)) : new();

    private static SimulationOutput Solve(SimulationInput input) => Solver().Run(input, new Progress<SolverProgress>(), CancellationToken.None);

    private static float[] Floats(SimulationOutput o, string name) =>
        MemoryMarshal.Cast<byte, float>(o.Blobs.Single(b => b.Name == name).Data).ToArray();

    /// <summary>Level of the direct sound: energy around its arrival, before the first reflection.</summary>
    private static double DirectDb(SimulationOutput o, string id, int band, double untilS)
    {
        int bins = (int)(o.Metadata.IrLengthS * 1000);
        return 10 * Math.Log10(Floats(o, $"receiver.{id}.echogram").Skip(band * bins).Take((int)(untilS * 1000)).Sum(v => (double)v) / 4e-10);
    }

    [Fact]
    public void P1_free_field_levels_are_right_in_absolute_terms()
    {
        // 10 m cube, very absorbing: reflections arrive late and weak. Receivers in different directions from the centre.
        var centre = new Vec3(5, 5, 5);
        var g = Room([(0, 0), (10, 0), (10, 10), (0, 10)], 10, 0.04, centre, new(6, 5, 5), new(5, 5, 7), new(5 + 4 / Math.Sqrt(3), 5 + 4 / Math.Sqrt(3), 5 + 4 / Math.Sqrt(3)));
        var o = Solve(Input(g, 0.99, 0, 800, 0.1, spacing: 5));
        double lw = 90 - 10 * Math.Log10(6);
        foreach (int band in new[] { 1, 2 }) // 250 and 500 Hz
            for (int i = 0; i < 3; i++)
            {
                double r = Math.Pow(2, i);
                Assert.Equal(lw - 10 * Math.Log10(4 * Math.PI * r * r), DirectDb(o, $"r-{i + 1}", band, 0.1), 0.5);
            }

        // The impulse response arrives at r/c and carries the energy of the total power.
        var ir = Floats(o, "receiver.r-2.ir");
        double peakTime = Array.IndexOf(ir, ir.Max()) / o.Metadata.Receivers[1].IrSampleRate!.Value;
        Assert.Equal(2 / Air.SpeedOfSound(20), peakTime, 0.0002);
        Assert.Equal(90 - 10 * Math.Log10(4 * Math.PI * 4), 10 * Math.Log10(ir.Sum(v => (double)v * v) / 4e-10), 0.5);
    }

    [Fact]
    public void P2_cardioid_pattern()
    {
        // Far enough (kr > 20 at 500 Hz) for the dipole's near field not to matter. Axis diagonal, so all three faces are used.
        var g = Room([(0, 0), (10, 0), (10, 10), (0, 10)], 10, 0.04, new Vec3(5, 5, 5), new(7, 5, 7), new(7, 5, 3), new(3, 5, 3));
        g = g with { Sources = [g.Sources[0] with { Pattern = SourcePattern.Cardioid, YawDeg = 45 }] };
        var o = Solve(Input(g, 0.99, 0, 800, 0.1, spacing: 5));
        double front = DirectDb(o, "r-1", 2, 0.025), r2 = 8;
        Assert.Equal(90 - 10 * Math.Log10(6) + 10 * Math.Log10(3 / (4 * Math.PI * r2)), front, 0.5);
        Assert.Equal(-6, DirectDb(o, "r-2", 2, 0.025) - front, 1.0);
        Assert.True(DirectDb(o, "r-3", 2, 0.025) - front <= -20, $"rear {DirectDb(o, "r-3", 2, 0.025) - front:0.0} dB");
    }

    [Theory]
    [InlineData(0.05)]
    [InlineData(0.3)]
    [InlineData(0.9)]
    public void Random_incidence_admittance_matches_a_numerical_average(double alpha)
    {
        double xi = WallAdmittance.FromRandomIncidence(alpha), sum = 0;
        const int n = 100_000;
        for (int i = 0; i < n; i++)
        {
            double theta = (i + 0.5) / n * Math.PI / 2, cos = Math.Cos(theta);
            sum += 4 * xi * cos / ((xi + cos) * (xi + cos)) * Math.Sin(2 * theta) * Math.PI / 2 / n;
        }
        Assert.Equal(alpha, sum, 1e-4);
    }

    // ── P7 ──
    /// <summary>
    /// The two methods must agree above the Schroeder frequency: T30 within 10%, C80 within 1 dB (limits agreed 2026-12-02).
    /// Averaged over receivers, because a wave field varies from point to point and a ray field doesn't.
    /// </summary>
    [Theory]
    [InlineData("box")]
    [InlineData("L")]
    [InlineData("angled")]
    [InlineData("column")]
    [InlineData("step")]  // floor raised 0.3 m for x > 2
    [InlineData("slope")] // the step plus a ceiling rising 10° from x = 0: a staircase on the wave grid
    public void P7_wave_and_ray_methods_agree_at_500_Hz_and_1_kHz(string shape)
    {
        (double, double)[] points = shape switch
        {
            "box" or "column" or "step" or "slope" => [(0, 0), (4, 0), (4, 3), (0, 3)],
            "L" => [(0, 0), (4, 0), (4, 2), (2, 2), (2, 4), (0, 4)],
            _ => [(0, 0), (4, 0), (4, 2), (2, 4), (0, 4)], // one wall at 45°: a staircase on the wave grid
        };
        var rng = new Random(1);
        var receivers = new List<Vec3>();
        RoomGeometry WithShape(RoomGeometry g) => shape switch
        {
            "column" => g.WithColumn(TestRooms.Square(2.4, 1.4, 0.6), "m"),
            "step" or "slope" => g with
            {
                SchemaVersion = 3,
                Floor = new PanelNode("fs", Cut: new CutLine(2, 0, 2, 3), Left: new PanelNode("fL", "m"), Right: new PanelNode("fR", "m", new Plane(0.3))),
                Ceiling = shape == "slope" ? new PanelNode("c", "m", new Plane(2.3, new CutLine(0, 3, 0, 0), 10)) : g.Ceiling,
            },
            _ => g,
        };
        var plan = WithShape(TestRooms.FromPoints(points, "m"));
        var planShape = RoomShape.Build(plan with { Height = 2.5 });
        while (receivers.Count < 20)
        {
            var p = new Vec3(0.4 + 3.2 * rng.NextDouble(), 0.4 + 1.7 * rng.NextDouble(), 0.4 + 3.2 * rng.NextDouble());
            bool clear = plan.HasPanels()
                ? (plan with { Height = 2.5 }).ContainsPoint(p) && planShape.Clearance(p) > 0.4
                : plan.IsInside(p.X, p.Z) && plan.DistanceToWalls(p.X, p.Z) > 0.4;
            if (clear && (p - new Vec3(1.1, 1.3, 0.9)).Length() > 0.8) receivers.Add(p);
        }
        var g = WithShape(Room(points, 2.5, 0.1, new Vec3(1.1, 1.3, 0.9), [.. receivers]));
        var input = Input(g, alpha: 0.1, scattering: 0.1, fGrid: 1500, ir: 1.0);
        var rays = new Geometric.GeometricSolver().Run(input, new Progress<SolverProgress>(), CancellationToken.None).Metadata;
        var wave = Solve(input).Metadata;

        Assert.Equal([true, true, true, true, false, false], wave.ValidBands); // 975 Hz counts as "1 kHz valid"
        Assert.Equal(shape is "angled" or "slope", wave.ApproximateGeometry);
        Assert.False(rays.ApproximateGeometry);
        foreach (int b in new[] { 2, 3 })
        {
            double t = wave.Receivers.Average(r => r.Bands.T30[b]!.Value) / rays.Receivers.Average(r => r.Bands.T30[b]!.Value);
            double c = wave.Receivers.Average(r => r.Bands.C80[b]!.Value) - rays.Receivers.Average(r => r.Bands.C80[b]!.Value);
            Assert.True(Math.Abs(t - 1) <= 0.10 && Math.Abs(c) <= 1.0, $"{shape}, {Bands.CentersHz[b]} Hz: T30 ratio {t:0.000}, C80 difference {c:0.00} dB");
        }
    }

    // ── Output contract ──
    [Fact]
    public void Blobs_match_the_metadata_and_a_cell_agrees_with_a_receiver()
    {
        // Two sources; the receivers sit exactly on heatmap cells (1 m grid, height 1.2 m).
        var g = Room([(0, 0), (6, 0), (6, 3), (3, 3), (3, 6), (0, 6)], 3, 0.1, new Vec3(1.1, 1.5, 1.2), new(4.5, 1.2, 1.5), new(1.5, 1.2, 4.5));
        g = g with { Sources = [g.Sources[0], g.Sources[0] with { Id = "s2", Position = new Vec3(1.2, 1.1, 4.9), Pattern = SourcePattern.Cardioid }] };
        var o = Solve(Input(g, 0.2, 0, 700, 0.6));
        var m = o.Metadata;
        Assert.Equal(o.Blobs.Select(b => b.Name), m.Blobs.Select(b => b.Name));
        Assert.Equal(
            new[] { "anim.waveslice", "anim.waveslice.scale", "grid.c80", "grid.d50", "grid.edt", "grid.mask", "grid.spl", "grid.t30",
                "receiver.r-1.echogram", "receiver.r-1.ir", "receiver.r-2.echogram", "receiver.r-2.ir" },
            m.Blobs.Select(b => b.Name).Order(StringComparer.Ordinal));
        Assert.Null(m.Grid.StiBlob);
        Assert.Null(m.Receivers[0].Sti);

        float[] spl = Floats(o, "grid.spl"), t30 = Floats(o, "grid.t30");
        int size = m.Grid.Nx * m.Grid.Nz;
        for (int i = 0; i < 2; i++)
        {
            var p = g.Receivers[i].Position;
            int cell = (int)Math.Round((p.Z - m.Grid.OriginZ) / m.Grid.SpacingM) * m.Grid.Nx + (int)Math.Round((p.X - m.Grid.OriginX) / m.Grid.SpacingM);
            Assert.Equal(m.Receivers[i].Bands.Spl[1]!.Value, spl[size + cell], 0.5); // nearest grid point vs interpolation
            Assert.Equal(1, t30[size + cell] / m.Receivers[i].Bands.T30[1]!.Value, 0.05);
            Assert.True(float.IsNaN(spl[3 * size + cell])); // 1 kHz is not valid here
        }
    }

    [Fact]
    public void The_wave_slice_shows_the_front_moving_at_the_speed_of_sound()
    {
        var g = Room([(0, 0), (6, 0), (6, 4), (0, 4)], 3, 0.1, new Vec3(1.5, 1.2, 2), new Vec3(4, 1.2, 2));
        var input = Input(g, 0.2, 0, 1500, 0.1);
        input = input with { Settings = input.Settings with { Animation = new(0.5, 0.02, 256, 0) } };
        var o = Solve(input);
        var a = Assert.IsType<WaveSliceAnimation>(o.Metadata.Animation);
        var values = MemoryMarshal.Cast<byte, short>(o.Blobs.Single(b => b.Name == a.Blob).Data).ToArray();
        var scale = Floats(o, a.ScaleBlob);
        Assert.Equal(40, a.Frames);

        // Along +X from the source, the strongest positive pressure in frame f must be at r = c·t.
        int k = (int)Math.Round((2 - a.OriginZ) / a.SpacingM);
        foreach (int f in new[] { 6, 10, 14 })
        {
            int best = Enumerable.Range(0, a.Nx).Where(i => a.OriginX + i * a.SpacingM > 1.6).MaxBy(i => Math.Abs((int)values[(f * a.Nz + k) * a.Nx + i]));
            double r = a.OriginX + best * a.SpacingM - 1.5, expected = Air.SpeedOfSound(20) * f * a.FrameIntervalMs / 1000;
            Assert.Equal(expected, r, 0.06);
            // Scaled so that the peak at 1 m is the source's free-field pressure there.
            double pressure = Math.Abs(values[(f * a.Nz + k) * a.Nx + best] * scale[f]);
            Assert.Equal(Math.Sqrt(400 * 1e-3 / (4 * Math.PI)) / r, pressure, 0.15 * pressure);
        }
    }

    [Fact]
    public void Cancellation_stops_the_solver_quickly()
    {
        var g = Room([(0, 0), (6, 0), (6, 4), (0, 4)], 3, 0.1, new Vec3(1.5, 1.2, 2), new Vec3(4, 1.2, 2));
        using var cts = new CancellationTokenSource(500);
        var clock = System.Diagnostics.Stopwatch.StartNew();
        Assert.ThrowsAny<OperationCanceledException>(() => Solver().Run(Input(g, 0.1, 0, 1500, 4), new Progress<SolverProgress>(), cts.Token));
        Assert.True(clock.Elapsed < TimeSpan.FromSeconds(5), $"{clock.Elapsed}");
    }
}
