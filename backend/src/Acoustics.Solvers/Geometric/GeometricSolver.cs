using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Physics;
using Acoustics.Domain.Results;
using Acoustics.Domain.Simulation;
using Acoustics.Solvers.Metrics;

namespace Acoustics.Solvers.Geometric;

/// <summary>
/// The geometric ("ray") method (spec §7.2, §7.3): image sources for the direct sound and early specular reflections,
/// stochastic rays for everything else, added into one echogram per receiver and heatmap cell.
/// The random numbers have a fixed seed, so the same input gives the same result (apart from float rounding).
/// </summary>
public sealed class GeometricSolver : ISolver
{
    private const double ReceiverRadius = 0.3;
    private const int RayMaxPoints = 64;
    private const int RaysPerChunk = 512;
    private const double EchogramBinS = ResultBuilder.EchogramBinS;

    public SimulationMethod Method => SimulationMethod.Geometric;

    public SimulationOutput Run(SimulationInput input, IProgress<SolverProgress> progress, CancellationToken ct) =>
        Run(input, progress, ct, out _);

    internal SimulationOutput Run(SimulationInput input, IProgress<SolverProgress> progress, CancellationToken ct, out TraceStats stats)
    {
        var (g, room, s) = (input.Geometry, input.Room, input.Settings);

        progress.Report(new SolverProgress(0.01, "image sources"));
        var images = g.Sources.Select(source => new ImageSources(g, room, source, s.IsmOrder, ct)).ToList();

        // ── Rays ──
        int nBins = (int)Math.Ceiling(s.IrLengthS / EchogramBinS - 1e-9);
        var receivers = g.Receivers.Select(r => Detector.Create(room.Shape, r.Position, ReceiverRadius)).ToArray();
        var receiverBuffer = new EchogramBuffer(receivers.Length, nBins, EchogramBinS);

        var grid = HeatmapGrid.Create(g.Vertices, s.HeatmapSpacingM);
        var cells = new CellDetectors(room.Shape, grid, s.HeatmapHeightM);
        var cellBuffer = ResultBuilder.CellBuffer(cells.Cells.Count, nBins);

        var bvh = new SurfaceBvh(room);
        var tracers = g.Sources
            .Select((source, i) => new RayTracer(g, room, bvh, source, s.RayCount, s.IsmOrder, seed: (ulong)i + 1)).ToList();
        int chunks = (s.RayCount + RaysPerChunk - 1) / RaysPerChunk, done = 0;
        for (int i = 0; i < tracers.Count; i++)
        {
            var tracer = tracers[i];
            SolverThreads.For(chunks, ct, chunk =>
            {
                tracer.Trace(chunk * RaysPerChunk, Math.Min((chunk + 1) * RaysPerChunk, s.RayCount), s.IrLengthS,
                    receivers, receiverBuffer, cells, cellBuffer);
                double fraction = (double)Interlocked.Increment(ref done) / (chunks * tracers.Count);
                progress.Report(new SolverProgress(0.05 + 0.65 * fraction, "tracing rays"));
            });
        }
        stats = new TraceStats(tracers.Sum(t => t.Reflections), tracers.Sum(t => t.LostRays));

        // ── Receivers ──
        var air = Air.EnergyAttenuationPerBand(g.Environment.TemperatureC, g.Environment.HumidityPct);
        double c = Air.SpeedOfSound(g.Environment.TemperatureC);
        bool[] valid = Enumerable.Repeat(true, Bands.Count).ToArray();
        var blobs = new List<OutputBlob>();
        var results = new List<ReceiverResult>();
        var receiverMetrics = new EchogramMetrics(nBins, EchogramBinS);
        for (int i = 0; i < receivers.Length; i++)
        {
            var r = g.Receivers[i];
            double? onset = Finish(receiverBuffer, i, r.Position, images, air, c);
            var m = receiverMetrics.Compute(receiverBuffer[i], onset, g.Environment.BackgroundNoiseDb, valid);
            string name = $"receiver.{r.Id}.echogram";
            blobs.Add(OutputBlob.Float32(name, receiverBuffer[i], Bands.Count, nBins));
            results.Add(new ReceiverResult(r.Id, m.Bands, m.SplTotal, m.Sti, new ReceiverBlobs(name)));
        }

        var gridResult = ResultBuilder.Heatmap(g, grid, s.HeatmapHeightM, cells.Cells, cellBuffer,
            i => Finish(cellBuffer, i, cells.Cells[i].Position, images, air, c), valid, blobs,
            f => progress.Report(new SolverProgress(0.7 + 0.25 * f, "computing metrics")), ct);

        progress.Report(new SolverProgress(0.97, "animation"));
        var animation = Animation(s, tracers, blobs);

        var metadata = new ResultMetadata(
            JobId: Guid.Empty,
            Method: Method,
            ApproximateGeometry: false, // surfaces are used exactly
            BandsHz: Bands.CentersHz,
            ValidBands: valid,
            ValidUpToHz: Bands.CentersHz[^1],
            EchogramBinMs: EchogramBinS * 1000,
            IrLengthS: s.IrLengthS,
            Settings: s,
            Room: ResultBuilder.Room(room, air),
            Receivers: results,
            Grid: gridResult,
            Animation: animation,
            Blobs: blobs.Select(b => b.Info).ToList());
        progress.Report(new SolverProgress(1, "writing results"));
        return new SimulationOutput(metadata, blobs);
    }

    /// <summary>Converts the ray part to p² with air absorption, then adds the image sources. Returns the first arrival time.</summary>
    private static double? Finish(EchogramBuffer buffer, int detector, Vec3 position, List<ImageSources> images, double[] air, double c)
    {
        var e = buffer[detector];
        int n = buffer.Bins;
        ResultBuilder.ApplyAir(buffer, detector, air, c, ResultBuilder.RhoC);
        double? onset = null;
        foreach (var arrival in images.SelectMany(i => i.ArrivalsAt(position)))
        {
            double t = arrival.Distance / c;
            int bin = (int)(t / buffer.BinSeconds);
            if (bin >= n || !arrival.Intensity.Any(v => v > 0)) continue; // e.g. straight behind a cardioid
            onset = Math.Min(onset ?? t, t);
            for (int b = 0; b < Bands.Count; b++) e[b * n + bin] += (float)(ResultBuilder.RhoC * arrival.Intensity[b]);
        }
        return onset;
    }

    /// <summary>Replays evenly spaced rays, taking the sources in turn.</summary>
    private static RayPathsAnimation Animation(SimulationSettings s, List<RayTracer> tracers, List<OutputBlob> blobs)
    {
        int paths = tracers.Count == 0 ? 0 : Math.Min(s.Animation.RayPaths, s.RayCount);
        var data = new float[paths * RayMaxPoints * 4];
        Array.Fill(data, float.NaN);
        for (int i = 0; i < paths; i++)
            tracers[i % tracers.Count].Record((int)((long)i * s.RayCount / paths), s.Animation.MaxSeconds, data.AsSpan(i * RayMaxPoints * 4, RayMaxPoints * 4));
        blobs.Add(OutputBlob.Float32("anim.rays", data, paths, RayMaxPoints, 4));
        return new RayPathsAnimation("anim.rays", paths, RayMaxPoints, "float32", "[paths, maxPoints, 4] = x, y, z, t; unused points have t = NaN");
    }
}

/// <summary>Counters for the speed benchmark and the tests.</summary>
internal sealed record TraceStats(long Reflections, long LostRays);
