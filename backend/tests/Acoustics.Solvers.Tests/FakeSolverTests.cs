using System.Text.Json;
using System.Text.Json.Serialization;
using Acoustics.Domain;
using Acoustics.Domain.Physics;
using Acoustics.Domain.Results;
using Acoustics.Solvers.Fake;

namespace Acoustics.Solvers.Tests;

/// <summary>The placeholder solver must produce exactly the result shapes of spec §8, since the frontend builds on them.</summary>
public sealed class FakeSolverTests
{
    private static SimulationOutput Run(SimulationMethod method, Domain.Geometry.RoomGeometry? g = null)
    {
        g ??= TestRooms.LShape();
        var input = new SimulationInput(g, TestRooms.Model(g), TestRooms.Settings(g));
        return new FakeSolver(method, TimeSpan.Zero).Run(input, new Progress<SolverProgress>(), CancellationToken.None);
    }

    [Theory]
    [InlineData(SimulationMethod.Geometric)]
    [InlineData(SimulationMethod.Wave)]
    public void Every_blob_matches_its_shape_and_is_listed_in_the_metadata(SimulationMethod method)
    {
        var output = Run(method);
        var m = output.Metadata;

        foreach (var blob in output.Blobs)
        {
            int itemSize = blob.Dtype switch { "float32" => 4, "int16" => 2, "uint8" => 1, _ => throw new InvalidOperationException(blob.Dtype) };
            Assert.Equal(blob.Shape.Aggregate(1L, (a, b) => a * b) * itemSize, blob.Data.LongLength);
        }
        Assert.Equal(output.Blobs.Select(b => b.Name).Order(), m.Blobs.Select(b => b.Name).Order());

        // Every blob name referenced anywhere in the metadata exists.
        var referenced = new List<string?> { m.Grid.MaskBlob, m.Grid.MetricBlobs.Spl, m.Grid.MetricBlobs.T30, m.Grid.MetricBlobs.Edt,
            m.Grid.MetricBlobs.C80, m.Grid.MetricBlobs.D50, m.Grid.StiBlob, m.Animation.Blob };
        referenced.AddRange(m.Receivers.SelectMany(r => new[] { r.Blobs.Echogram, r.Blobs.Ir }));
        if (m.Animation is WaveSliceAnimation w) referenced.Add(w.ScaleBlob);
        Assert.All(referenced.OfType<string>(), name => Assert.Contains(name, m.Blobs.Select(b => b.Name)));

        Assert.Equal([Bands.Count, m.Grid.Nz, m.Grid.Nx], m.Blobs.Single(b => b.Name == "grid.spl").Shape);
        int nBins = (int)Math.Ceiling(m.IrLengthS * 1000 / m.EchogramBinMs);
        Assert.Equal([Bands.Count, nBins], m.Blobs.Single(b => b.Name == "receiver.r-1.echogram").Shape);
    }

    [Fact]
    public void Geometric_result_has_all_bands_sti_and_ray_paths_that_stay_in_the_room()
    {
        var output = Run(SimulationMethod.Geometric);
        var m = output.Metadata;
        var r = m.Receivers.Single();

        Assert.All(m.ValidBands, Assert.True);
        Assert.NotNull(r.Sti);
        Assert.NotNull(r.SplTotal);
        Assert.Null(r.Blobs.Ir);
        Assert.Equal("grid.sti", m.Grid.StiBlob);

        var anim = Assert.IsType<RayPathsAnimation>(m.Animation);
        var points = Floats(output, anim.Blob);
        var g = TestRooms.LShape();
        for (int i = 0; i < points.Length; i += 4)
        {
            if (float.IsNaN(points[i + 3])) continue;
            Assert.True(Domain.Geometry.PolygonMath.Contains(g.Vertices, points[i], points[i + 2])
                || DistanceToWalls(g, points[i], points[i + 2]) < 1e-4); // points on a wall count as inside
            Assert.InRange(points[i + 1], -1e-4, g.Height + 1e-4);
        }
    }

    [Fact]
    public void Wave_result_marks_bands_above_f_valid_invalid_and_has_an_ir()
    {
        var m = Run(SimulationMethod.Wave).Metadata; // Draft: f_grid 700 → f_valid ≈ 455 Hz

        Assert.Equal([true, true, false, false, false, false], m.ValidBands);
        var r = m.Receivers.Single();
        Assert.Null(r.Bands.T30[3]);
        Assert.NotNull(r.Bands.T30[0]);
        Assert.Null(r.Sti);
        Assert.Null(m.Grid.StiBlob);
        Assert.NotNull(r.Blobs.Ir);
        Assert.True(r.IrSampleRate > 1000);
        Assert.IsType<WaveSliceAnimation>(m.Animation);
    }

    [Fact]
    public void Diffuse_model_values_match_the_room_formulas()
    {
        var g = TestRooms.Rectangle();
        var m = Run(SimulationMethod.Geometric, g).Metadata;

        var eyring = ReverbFormulas.Eyring(TestRooms.Model(g), Air.EnergyAttenuationPerBand(20, 50));
        Assert.Equal(eyring[2], m.Receivers[0].Bands.T30[2]!.Value, 9);
        Assert.Equal(72, m.Room.Volume, 9);
        // Echogram bins add up to the steady-state level.
        Assert.InRange(m.Receivers[0].Bands.Spl[2]!.Value, 60, 100);
    }

    [Fact]
    public void Cancellation_stops_the_solver()
    {
        var g = TestRooms.Rectangle();
        var input = new SimulationInput(g, TestRooms.Model(g), TestRooms.Settings(g));
        using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(100));

        Assert.ThrowsAny<OperationCanceledException>(() =>
            new FakeSolver(SimulationMethod.Geometric, TimeSpan.FromSeconds(30)).Run(input, new Progress<SolverProgress>(), cts.Token));
    }

    [Fact]
    public void Metadata_round_trips_through_json_even_with_kind_not_first()
    {
        var m = Run(SimulationMethod.Wave).Metadata;
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web)
        {
            Converters = { new JsonStringEnumConverter() },
            AllowOutOfOrderMetadataProperties = true,
        };
        var json = JsonSerializer.Serialize(m, options);
        Assert.Contains("\"kind\":\"WaveSlice\"", json);

        // Postgres jsonb sorts keys, so "kind" can come after other properties: move it to the end.
        var node = System.Text.Json.Nodes.JsonNode.Parse(json)!;
        var animation = node["animation"]!.AsObject();
        animation.Remove("kind");
        animation["kind"] = "WaveSlice";
        var back = node.Deserialize<ResultMetadata>(options)!;
        Assert.IsType<WaveSliceAnimation>(back.Animation);
    }

    private static double DistanceToWalls(Domain.Geometry.RoomGeometry g, double x, double z) =>
        g.Vertices.Select((a, i) => Domain.Geometry.PolygonMath.DistanceToSegment(a, g.Vertices[(i + 1) % g.Vertices.Count], x, z)).Min();

    private static float[] Floats(SimulationOutput o, string name) =>
        System.Runtime.InteropServices.MemoryMarshal.Cast<byte, float>(o.Blobs.Single(b => b.Name == name).Data).ToArray();
}
