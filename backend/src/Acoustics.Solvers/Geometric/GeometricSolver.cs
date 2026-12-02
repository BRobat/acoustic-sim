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
    public const double EchogramBinS = 0.001;

    /// <summary>Intensity (W/m²) → p² (Pa²). Calibration of spec §7.1: with ρc = 400, Lp = Lw + 10·log10(Q/4πr²) exactly.</summary>
    private const double RhoC = 400;

    private const double ReceiverRadius = 0.3;
    private const int RayMaxPoints = 64;
    private const int RaysPerChunk = 512;
    private const long MaxHeatmapBytes = 512L * 1024 * 1024;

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
        var receivers = g.Receivers.Select(r => Detector.Create(g, r.Position, ReceiverRadius)).ToArray();
        var receiverBuffer = new EchogramBuffer(receivers.Length, nBins, EchogramBinS);

        var grid = HeatmapGrid.Create(g.Vertices, s.HeatmapSpacingM);
        var cells = new CellDetectors(g, grid, s.HeatmapHeightM);
        // Large heatmaps use wider time bins (a whole number of ms) to stay within the memory budget.
        long bytes = (long)cells.Cells.Count * Bands.Count * nBins * sizeof(float);
        int merge = (int)Math.Max(1, Math.Ceiling((double)bytes / MaxHeatmapBytes));
        var cellBuffer = new EchogramBuffer(cells.Cells.Count, (nBins + merge - 1) / merge, EchogramBinS * merge);

        var bvh = new WallBvh(room);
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

        var gridResult = Heatmap(g, s, grid, cells, cellBuffer, images, air, c, valid, blobs, progress, ct);

        progress.Report(new SolverProgress(0.97, "animation"));
        var animation = Animation(s, tracers, blobs);

        var metadata = new ResultMetadata(
            JobId: Guid.Empty,
            Method: Method,
            BandsHz: Bands.CentersHz,
            ValidBands: valid,
            ValidUpToHz: Bands.CentersHz[^1],
            EchogramBinMs: EchogramBinS * 1000,
            IrLengthS: s.IrLengthS,
            Settings: s,
            Room: RoomMetricsOf(room, air),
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
        for (int b = 0; b < Bands.Count; b++)
        {
            // Everything that arrives at time t has travelled c·t.
            double factor = RhoC * Math.Exp(-air[b] * c * buffer.BinSeconds / 2), step = Math.Exp(-air[b] * c * buffer.BinSeconds);
            for (int k = 0; k < n; k++, factor *= step) e[b * n + k] *= (float)factor;
        }

        double? onset = null;
        foreach (var arrival in images.SelectMany(i => i.ArrivalsAt(position)))
        {
            double t = arrival.Distance / c;
            int bin = (int)(t / buffer.BinSeconds);
            if (bin >= n || !arrival.Intensity.Any(v => v > 0)) continue; // e.g. straight behind a cardioid
            onset = Math.Min(onset ?? t, t);
            for (int b = 0; b < Bands.Count; b++) e[b * n + bin] += (float)(RhoC * arrival.Intensity[b]);
        }
        return onset;
    }

    private static GridResult Heatmap(
        RoomGeometry g, SimulationSettings s, HeatmapGrid grid, CellDetectors cells, EchogramBuffer buffer,
        List<ImageSources> images, double[] air, double c, bool[] valid,
        List<OutputBlob> blobs, IProgress<SolverProgress> progress, CancellationToken ct)
    {
        int size = checked((int)grid.Cells), done = 0;
        var mask = new byte[size];
        float[] spl = NaN(Bands.Count), t30 = NaN(Bands.Count), edt = NaN(Bands.Count), c80 = NaN(Bands.Count), d50 = NaN(Bands.Count), sti = NaN(1);
        var metrics = new EchogramMetrics(buffer.Bins, buffer.BinSeconds);

        // Each cell writes only its own array elements, so no locking is needed.
        SolverThreads.For(cells.Cells.Count, ct, i =>
        {
            var (cell, position) = cells.Cells[i];
            double? onset = Finish(buffer, i, position, images, air, c);
            var m = metrics.Compute(buffer[i], onset, g.Environment.BackgroundNoiseDb, valid);
            mask[cell] = 1;
            for (int b = 0; b < Bands.Count; b++)
            {
                int at = b * size + cell; // [6, nz, nx]
                spl[at] = F(m.Bands.Spl[b]);
                t30[at] = F(m.Bands.T30[b]);
                edt[at] = F(m.Bands.Edt[b]);
                c80[at] = F(m.Bands.C80[b]);
                d50[at] = F(m.Bands.D50[b]);
            }
            sti[cell] = F(m.Sti);
            int n = Interlocked.Increment(ref done);
            if (n % 64 == 0) progress.Report(new SolverProgress(0.7 + 0.25 * n / cells.Cells.Count, "computing metrics"));
        });

        blobs.Add(OutputBlob.UInt8("grid.mask", mask, grid.Nz, grid.Nx));
        foreach (var (name, data) in new[] { ("grid.spl", spl), ("grid.t30", t30), ("grid.edt", edt), ("grid.c80", c80), ("grid.d50", d50) })
            blobs.Add(OutputBlob.Float32(name, data, Bands.Count, grid.Nz, grid.Nx));
        blobs.Add(OutputBlob.Float32("grid.sti", sti, grid.Nz, grid.Nx));
        return new GridResult(s.HeatmapHeightM, grid.SpacingM, grid.OriginX, grid.OriginZ, grid.Nx, grid.Nz, "grid.mask",
            new GridMetricBlobs("grid.spl", "grid.t30", "grid.edt", "grid.c80", "grid.d50"), "grid.sti");

        float[] NaN(int bands) { var a = new float[bands * size]; Array.Fill(a, float.NaN); return a; }
        static float F(double? v) => v is { } d ? (float)d : float.NaN;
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

    private static RoomMetrics RoomMetricsOf(RoomModel room, double[] air)
    {
        var eyring = ReverbFormulas.Eyring(room, air);
        return new RoomMetrics(room.Volume, room.TotalSurfaceArea, room.MeanAbsorption,
            ReverbFormulas.Sabine(room, air), eyring, ReverbFormulas.SchroederFrequency(eyring, room.Volume));
    }
}

/// <summary>Counters for the speed benchmark and the tests.</summary>
internal sealed record TraceStats(long Reflections, long LostRays);
