using System.Globalization;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text.Json;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;
using Acoustics.Domain.Physics;
using Acoustics.Domain.Results;
using Acoustics.Solvers.Geometric;

namespace Acoustics.Solvers.Tests;

/// <summary>Physics validation of the geometric method (spec §11.1).</summary>
public sealed class GeometricSolverTests
{
    private static readonly (double, double)[] Box = [(0, 0), (6, 0), (6, 4), (0, 4)];
    private static readonly (double, double)[] L = [(0, 0), (6, 0), (6, 3), (3, 3), (3, 6), (0, 6)];
    /// <summary>A box with one corner cut off at 45°: w-3 runs from (6,2) to (4,4), on the line x + z = 8.</summary>
    private static readonly (double, double)[] Angled = [(0, 0), (6, 0), (6, 2), (4, 4), (0, 4)];

    private static RoomGeometry Room((double, double)[] points, Vec3 source, params Vec3[] receivers) =>
        TestRooms.FromPoints(points, "m") with
        {
            Sources = [new SoundSource("s", "S", source, SourcePattern.Omni, 0, 0, new SourceLevel(90, SpectrumPreset.Pink, null))],
            Receivers = receivers.Select((p, i) => new Receiver($"r-{i + 1}", "R", p)).ToArray(),
        };

    private static RoomModel Model(RoomGeometry g, double alpha, double scattering) => RoomModel.Build(g,
        new Dictionary<string, MaterialProps> { ["m"] = new("m", "M", Enumerable.Repeat(alpha, 6).ToArray(), scattering) });

    private static SimulationOutput Solve(RoomGeometry g, RoomModel room, int rays, int ism, out TraceStats stats, double spacing = 1)
    {
        var s = TestRooms.Settings(TestRooms.Rectangle()) with { RayCount = rays, IsmOrder = ism, IrLengthS = 1.2, HeatmapSpacingM = spacing };
        return new GeometricSolver().Run(new SimulationInput(g, room, s), new Progress<SolverProgress>(), CancellationToken.None, out stats);
    }

    private static float[] Floats(SimulationOutput o, string name) =>
        MemoryMarshal.Cast<byte, float>(o.Blobs.Single(b => b.Name == name).Data).ToArray();

    // ── P2 ──
    [Fact]
    public void P2_cardioid_direct_sound_is_minus_6_dB_at_the_side_and_silent_behind()
    {
        var g = Room(Box, new Vec3(3, 1.5, 2));
        g = g with { Sources = [g.Sources[0] with { Pattern = SourcePattern.Cardioid }] }; // axis = +X
        var images = new ImageSources(g, Model(g, 0.2, 0), g.Sources[0], maxOrder: 0);
        double At(double x, double z) => images.ArrivalsAt(new Vec3(3 + x, 1.5, 2 + z)).Single().Intensity[2];

        Assert.Equal(-6.02, 10 * Math.Log10(At(0, 1.5) / At(1.5, 0)), 0.01);
        Assert.Equal(0, At(-1.5, 0), 15);
        // Free-field calibration: 90 dB over 6 equal bands, Q = 3.
        double lw = 90 - 10 * Math.Log10(6), air = Air.EnergyAttenuationPerBand(20, 50)[2];
        Assert.Equal(lw + 10 * Math.Log10(3 / (4 * Math.PI * 2.25) * Math.Exp(-air * 1.5)), 10 * Math.Log10(At(1.5, 0) / 1e-12), 0.001);
    }

    [Fact]
    public void P2_cardioid_rays_carry_the_pattern()
    {
        // Almost no reflections (α = 0.99) and no image sources beyond the direct sound: what is left are first-order rays.
        var g = Room(Box, new Vec3(3, 1.5, 2), new Vec3(4.5, 1.5, 2), new Vec3(1.5, 1.5, 2));
        g = g with { Sources = [g.Sources[0] with { Pattern = SourcePattern.Cardioid }] };
        var r = Solve(g, Model(g, 0.99, 0), 100_000, 0, out _).Metadata.Receivers;
        Assert.True(r[1].Bands.Spl[2] < r[0].Bands.Spl[2] - 20);
    }

    // ── P5 ──
    [Fact]
    public void P5_image_sources_match_an_independent_allen_berkley_implementation()
    {
        double[] size = [6, 3, 4], src = [1.13, 1.57, 1.31], rec = [4.21, 1.19, 2.47];
        // A different absorption for every surface, so a mixed-up wall would show.
        var g = Room(Box, new Vec3(src[0], src[1], src[2]));
        g = g with
        {
            Walls = [new("w1", "a1"), new("w2", "a2"), new("w3", "a3"), new("w4", "a4")],
            Floor = new("floor", "a5"), Ceiling = new("ceiling", "a6"),
        };
        var room = RoomModel.Build(g, Enumerable.Range(1, 6).ToDictionary(i => $"a{i}",
            i => new MaterialProps($"a{i}", "", Enumerable.Repeat(i * 0.1, 6).ToArray(), 0)));
        double[][] reflect = [[1 - 0.4, 1 - 0.2], [1 - 0.5, 1 - 0.6], [1 - 0.1, 1 - 0.3]]; // [x, y, z][low wall, high wall]

        double power = SourcePower.BandPowersWatts(g.Sources[0].Level)[0], air = Air.EnergyAttenuationPerBand(20, 50)[0];
        var expected = new List<(double D, double E)>();
        for (int code = 0; code < 8; code++)
            for (int nx = -2; nx <= 2; nx++)
                for (int ny = -2; ny <= 2; ny++)
                    for (int nz = -2; nz <= 2; nz++)
                    {
                        int[] n = [nx, ny, nz], p = [code & 1, code >> 1 & 1, code >> 2 & 1];
                        double d2 = 0, gain = 1;
                        int order = 0;
                        for (int a = 0; a < 3; a++)
                        {
                            double x = (1 - 2 * p[a]) * src[a] + 2 * n[a] * size[a] - rec[a];
                            d2 += x * x;
                            int low = Math.Abs(n[a] - p[a]), high = Math.Abs(n[a]);
                            gain *= Math.Pow(reflect[a][0], low) * Math.Pow(reflect[a][1], high);
                            order += low + high;
                        }
                        if (order <= 3) expected.Add((Math.Sqrt(d2), power * gain / (4 * Math.PI * d2) * Math.Exp(-air * Math.Sqrt(d2))));
                    }

        var actual = new ImageSources(g, room, g.Sources[0], 3).ArrivalsAt(new Vec3(rec[0], rec[1], rec[2]))
            .OrderBy(a => a.Distance).ToList();
        expected.Sort();
        Assert.Equal(63, expected.Count); // 1 + 6 + 18 + 38
        Assert.Equal(expected.Count, actual.Count);
        for (int i = 0; i < expected.Count; i++)
        {
            Assert.Equal(expected[i].D, actual[i].Distance, 1e-6);
            Assert.Equal(1, actual[i].Intensity[0] / expected[i].E, 1e-6);
        }
    }

    [Fact]
    public void A_path_that_hits_an_edge_exactly_is_counted_once()
    {
        // Source and receiver on the room's diagonal line through the corner (0, 0): walls A→B and B→A coincide.
        var g = Room(Box, new Vec3(1, 1.5, 1));
        var arrivals = new ImageSources(g, Model(g, 0.2, 0), g.Sources[0], 3).ArrivalsAt(new Vec3(2, 1.5, 2));
        Assert.Equal(63, arrivals.Count);
    }

    [Fact]
    public void The_inner_corner_of_an_L_blocks_the_direct_sound_but_not_every_reflection()
    {
        var g = Room(L, new Vec3(5.5, 1.5, 1));
        var images = new ImageSources(g, Model(g, 0.2, 0), g.Sources[0], 2);
        Assert.DoesNotContain(images.ArrivalsAt(new Vec3(1, 1.5, 5.5)), a => a.Order == 0);
        Assert.NotEmpty(images.ArrivalsAt(new Vec3(1, 1.5, 5.5)));
        Assert.Contains(images.ArrivalsAt(new Vec3(1, 1.5, 1)), a => a.Order == 0);
    }

    [Fact]
    public void Image_source_reflects_off_an_angled_wall()
    {
        // Source (3, 2) mirrored in x + z = 8 is (6, 5). To the receiver (4, 3) that is 2√2 m, hitting the wall at (4.5, 3.5).
        var g = Room(Angled, new Vec3(3, 1.5, 2));
        var images = new ImageSources(g, Model(g, 0.2, 0), g.Sources[0], maxOrder: 1);
        Assert.Contains(images.ArrivalsAt(new Vec3(4, 1.5, 3)), a => a.Order == 1 && Math.Abs(a.Distance - 2 * Math.Sqrt(2)) < 1e-9);
    }

    [Fact]
    public void A_column_blocks_the_direct_sound_but_not_a_reflection_around_it()
    {
        // Column from (2.5, 1.5) to (3.5, 2.5). Source and receiver on the line z = 2, on opposite sides of it.
        var g = Room(Box, new Vec3(1, 1.5, 2)).WithColumn(TestRooms.Square(2.5, 1.5, 1), "m");
        var images = new ImageSources(g, Model(g, 0.2, 0), g.Sources[0], maxOrder: 1);

        var behind = images.ArrivalsAt(new Vec3(5, 1.5, 2));
        Assert.DoesNotContain(behind, a => a.Order == 0);
        // Off w-1 (z = 0): image (1, −2) → (5, 2) hits z = 0 at x = 3, passing below the column.
        Assert.Contains(behind, a => a.Order == 1 && Math.Abs(a.Distance - Math.Sqrt(32)) < 1e-9);
        // A receiver the column doesn't hide still hears the direct sound.
        Assert.Contains(images.ArrivalsAt(new Vec3(5, 1.5, 0.5)), a => a.Order == 0);
    }

    [Fact]
    public void Image_source_reflects_off_a_column_wall()
    {
        // The column's face x = 2.5 mirrors the source (1, 2) to (4, 2). To (1, 2.6) that is √9.36 m, hitting z = 2.3 on the face.
        var g = Room(Box, new Vec3(1, 1.5, 2)).WithColumn(TestRooms.Square(2.5, 1.5, 1), "m");
        var images = new ImageSources(g, Model(g, 0.2, 0), g.Sources[0], maxOrder: 1);
        Assert.Contains(images.ArrivalsAt(new Vec3(1, 1.5, 2.6)), a => a.Order == 1 && Math.Abs(a.Distance - Math.Sqrt(9.36)) < 1e-9);
    }

    // ── P6 ──
    [Theory]
    [InlineData("box")]
    [InlineData("angled")]
    [InlineData("column")]
    public void P6_rays_agree_with_eyring_in_a_diffuse_room(string shape)
    {
        var g = Room(shape == "angled" ? Angled : Box, new Vec3(1.1, 1.5, 1.2), new Vec3(4.2, 1.2, 2.5), new Vec3(2.3, 1.7, 3.1));
        if (shape == "column") g = g.WithColumn([(3, 1), (2.5, 1.5), (3, 2), (3.5, 1.5)], "m"); // a diamond: angled column walls
        var room = Model(g, 0.2, 0.5);
        var m = Solve(g, room, 50_000, 3, out var stats).Metadata;

        for (int b = 0; b < Bands.Count; b++)
        {
            double t = m.Receivers.Average(r => r.Bands.T30[b]!.Value);
            Assert.InRange(t / m.Room.EyringT[b], 0.9, 1.1);
        }
        Assert.True(stats.LostRays <= 2, $"{stats.LostRays} rays escaped");
    }

    [Fact]
    public void Moving_energy_between_image_sources_and_rays_does_not_change_the_level()
    {
        // ISM order 0 leaves all reflections to the rays; order 3 moves the early specular ones. Nothing may be lost or doubled.
        var g = Room(L, new Vec3(1.1, 1.5, 1.2), new Vec3(4.2, 1.2, 2.1), new Vec3(1.3, 1.7, 4.6));
        var room = Model(g, 0.2, 0.2);
        var a = Solve(g, room, 100_000, 0, out _).Metadata.Receivers;
        var b = Solve(g, room, 100_000, 3, out _).Metadata.Receivers;
        for (int i = 0; i < a.Count; i++) Assert.Equal(a[i].SplTotal!.Value, b[i].SplTotal!.Value, 0.3);
    }

    [Fact]
    public void A_heatmap_cell_agrees_with_a_receiver_at_the_same_place()
    {
        // 1 m grid in the L: cell centres at 0.5, 1.5, …; heatmap height 1.2 m.
        var g = Room(L, new Vec3(1.1, 1.5, 1.2), new Vec3(4.5, 1.2, 1.5), new Vec3(1.5, 1.2, 4.5));
        var o = Solve(g, Model(g, 0.2, 0.2), 100_000, 2, out _);
        var grid = o.Metadata.Grid;
        float[] spl = Floats(o, "grid.spl"), t30 = Floats(o, "grid.t30"), sti = Floats(o, "grid.sti");
        for (int i = 0; i < 2; i++)
        {
            var p = g.Receivers[i].Position;
            int cell = (int)Math.Round((p.Z - grid.OriginZ) / grid.SpacingM) * grid.Nx + (int)Math.Round((p.X - grid.OriginX) / grid.SpacingM);
            var r = o.Metadata.Receivers[i];
            Assert.Equal(r.Bands.Spl[2]!.Value, spl[2 * grid.Nx * grid.Nz + cell], 0.3);
            Assert.Equal(1, t30[2 * grid.Nx * grid.Nz + cell] / r.Bands.T30[2]!.Value, 0.05);
            Assert.Equal(r.Sti!.Value, sti[cell], 0.02);
        }
    }

    [Fact]
    public void A_receiver_close_to_a_wall_is_not_biased()
    {
        // In a diffuse field the late level is about the same everywhere, also 5 cm from a wall (sphere partly outside).
        var g = Room(Box, new Vec3(1.1, 1.5, 1.2), new Vec3(3.7, 1.4, 2.2), new Vec3(5.95, 1.4, 2.2));
        var o = Solve(g, Model(g, 0.1, 0.9), 200_000, 0, out _);
        double Late(string id)
        {
            var e = Floats(o, $"receiver.{id}.echogram");
            return e.Skip(2 * 1200 + 100).Take(400).Sum(v => (double)v);
        }
        Assert.Equal(0, 10 * Math.Log10(Late("r-2") / Late("r-1")), 0.5);
    }

    [Fact]
    public void Heatmap_cells_and_ray_paths_stay_out_of_a_column()
    {
        // 0.5 m grid over 6 × 4: cell centres at 0.25, 0.75, …; the column covers the four cells around (2.5, 1.5).
        var g = Room(Box, new Vec3(1.1, 1.5, 1.2), new Vec3(4.5, 1.2, 1.5)).WithColumn(TestRooms.Square(2, 1, 1), "m");
        var o = Solve(g, Model(g, 0.2, 0.2), 5_000, 2, out var stats, spacing: 0.5);
        var grid = o.Metadata.Grid;
        var mask = o.Blobs.Single(b => b.Name == "grid.mask").Data;
        for (int k = 0; k < grid.Nz; k++)
            for (int i = 0; i < grid.Nx; i++)
            {
                double x = grid.OriginX + i * grid.SpacingM, z = grid.OriginZ + k * grid.SpacingM;
                bool inColumn = x > 2 && x < 3 && z > 1 && z < 2;
                Assert.Equal(inColumn ? 0 : 1, mask[k * grid.Nx + i]);
            }
        Assert.Equal(0, stats.LostRays);

        var anim = Assert.IsType<RayPathsAnimation>(o.Metadata.Animation);
        var points = Floats(o, "anim.rays");
        for (int n = 0; n < anim.Paths * anim.MaxPoints; n++)
        {
            float x = points[n * 4], z = points[n * 4 + 2];
            if (float.IsNaN(points[n * 4 + 3])) continue;
            Assert.True(g.IsInside(x, z) || g.DistanceToWalls(x, z) < 1e-3, $"ray point ({x}, {z}) is inside the column");
        }
    }

    // ── Output contract ──
    [Fact]
    public void Blobs_match_the_metadata_and_ray_paths_stay_inside()
    {
        var g = Room(L, new Vec3(1.1, 1.5, 1.2), new Vec3(4.5, 1.2, 1.5));
        var o = Solve(g, Model(g, 0.2, 0.2), 5_000, 2, out _, spacing: 0.5);
        Assert.Equal(o.Blobs.Select(b => b.Name), o.Metadata.Blobs.Select(b => b.Name));
        Assert.Equal(
            new[] { "anim.rays", "grid.c80", "grid.d50", "grid.edt", "grid.mask", "grid.spl", "grid.sti", "grid.t30", "receiver.r-1.echogram" },
            o.Metadata.Blobs.Select(b => b.Name).Order(StringComparer.Ordinal));

        var anim = Assert.IsType<RayPathsAnimation>(o.Metadata.Animation);
        Assert.Equal(20, anim.Paths);
        var points = Floats(o, "anim.rays");
        for (int path = 0; path < anim.Paths; path++)
        {
            float last = -1;
            for (int n = 0; n < anim.MaxPoints; n++)
            {
                var q = points.AsSpan((path * anim.MaxPoints + n) * 4, 4);
                if (float.IsNaN(q[3])) break;
                Assert.True(n == 0 ? q[3] == 0 : q[3] > last);
                last = q[3];
                Assert.InRange(q[1], -1e-3, 3 + 1e-3);
                double x = q[0], z = q[2];
                Assert.True(PolygonMath.Contains(g.Vertices, x, z)
                    || g.Vertices.Select((a, i) => PolygonMath.DistanceToSegment(a, g.Vertices[(i + 1) % g.Vertices.Count], x, z)).Min() < 1e-3);
            }
            Assert.Equal(TestRooms.Animation.MaxSeconds, last, 1e-6); // seconds
        }
    }

    [Fact]
    public void Cancellation_stops_the_solver_quickly()
    {
        var g = Room(Box, new Vec3(1.1, 1.5, 1.2), new Vec3(4.2, 1.2, 2.5));
        using var cts = new CancellationTokenSource(300);
        var s = TestRooms.Settings(TestRooms.Rectangle()) with { RayCount = 50_000_000 };
        var clock = System.Diagnostics.Stopwatch.StartNew();
        Assert.ThrowsAny<OperationCanceledException>(() =>
            new GeometricSolver().Run(new SimulationInput(g, Model(g, 0.1, 0.1), s), new Progress<SolverProgress>(), cts.Token));
        Assert.True(clock.Elapsed < TimeSpan.FromSeconds(5));
    }

    /// <summary>
    /// Golden file: fails when a change moves the results. After an intended change, regenerate it with
    /// <c>UPDATE_GOLDEN=1 dotnet test tests/Acoustics.Solvers.Tests</c> and review the diff.
    /// </summary>
    [Fact]
    public void Golden_L_shaped_room()
    {
        var g = Room(L, new Vec3(1.1, 1.5, 1.2), new Vec3(4.5, 1.2, 1.5), new Vec3(1.5, 1.2, 4.5));
        var r = Solve(g, Model(g, 0.2, 0.2), 20_000, 3, out _).Metadata.Receivers;
        var actual = r.SelectMany(x => new[] { ("t30", x.Bands.T30), ("edt", x.Bands.Edt), ("c80", x.Bands.C80), ("d50", x.Bands.D50), ("spl", x.Bands.Spl) }
                .SelectMany(m => m.Item2.Select((v, b) => (Key: $"{x.Id}.{m.Item1}.{b}", Value: v!.Value)))
                .Append((Key: $"{x.Id}.sti", Value: x.Sti!.Value)))
            .ToDictionary(x => x.Key, x => double.Parse(x.Value.ToString("G6", CultureInfo.InvariantCulture), CultureInfo.InvariantCulture));

        string file = Path.Combine(Path.GetDirectoryName(ThisFile())!, "..", "golden", "geometric-l-shape.json");
        if (Environment.GetEnvironmentVariable("UPDATE_GOLDEN") == "1")
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file)!);
            File.WriteAllText(file, JsonSerializer.Serialize(actual, new JsonSerializerOptions { WriteIndented = true }) + "\n");
        }
        var golden = JsonSerializer.Deserialize<Dictionary<string, double>>(File.ReadAllText(file))!;
        Assert.Equal(golden.Keys.Order(), actual.Keys.Order());
        foreach (var (key, value) in golden)
            Assert.True(Math.Abs(actual[key] - value) <= 0.002 * Math.Abs(value) + 0.002, $"{key}: golden {value}, now {actual[key]}");

        static string ThisFile([CallerFilePath] string path = "") => path;
    }
}
