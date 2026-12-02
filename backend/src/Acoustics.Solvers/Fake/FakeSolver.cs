using System.Diagnostics;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Physics;
using Acoustics.Domain.Results;
using Acoustics.Domain.Simulation;
using Acoustics.Solvers.Estimation;
using Acoustics.Solvers.Metrics;

namespace Acoustics.Solvers.Fake;

/// <summary>
/// FOR TESTS ONLY (the API's integration tests need a solver that finishes at once). Produces results with the real shapes
/// (metadata, blob names, dtypes, sizes) from the classic diffuse-field model, so the pipeline and the frontend
/// can be built against it:
/// <list type="bullet">
/// <item>direct sound p² = ρc·W·Q·e^(−m·r) / (4πr²), reverberant p² = 4ρc·W·(1 − ᾱ) / A, decaying with Eyring's T;</item>
/// <item>Geometric: specular ray paths that really bounce off the walls (for the animation);</item>
/// <item>Wave: a synthetic expanding pulse for the slice animation and a decaying-noise impulse response.</item>
/// </list>
/// It takes about <paramref name="duration"/> in total and honours cancellation, like a real solver.
/// </summary>
public sealed class FakeSolver(SimulationMethod method, TimeSpan duration) : ISolver
{
    public const double EchogramBinMs = 1.0;
    private const int RayMaxPoints = 64;

    public SimulationMethod Method => method;

    public SimulationOutput Run(SimulationInput input, IProgress<SolverProgress> progress, CancellationToken ct)
    {
        var pacer = new Pacer(duration, progress, ct);
        var (g, room, s) = (input.Geometry, input.Room, input.Settings);
        var model = new DiffuseModel(g, room);
        pacer.Step(0.05, "preparing");

        double validUpTo = method == SimulationMethod.Wave ? FdtdGrid.For(g, s.FdtdGridMaxHz).ValidUpToHz(s.FdtdGridMaxHz) : Bands.CentersHz[^1];
        bool[] valid = Bands.CentersHz.Select(f => f <= validUpTo).ToArray();
        bool hasSti = valid.All(v => v);
        int nBins = (int)Math.Ceiling(s.IrLengthS * 1000 / EchogramBinMs);

        var blobs = new List<OutputBlob>();
        var receivers = new List<ReceiverResult>();

        // ── Receivers ──
        var wave = method == SimulationMethod.Wave ? FdtdGrid.For(g, s.FdtdGridMaxHz) : null;
        for (int i = 0; i < g.Receivers.Count; i++)
        {
            var r = g.Receivers[i];
            var at = model.At(r.Position);
            var m = at.Metrics(valid, hasSti);

            string echogramName = $"receiver.{r.Id}.echogram";
            blobs.Add(OutputBlob.Float32(echogramName, at.Echogram(nBins, EchogramBinMs / 1000), Bands.Count, nBins));

            string? irName = null;
            double? sampleRate = null;
            if (wave is not null)
            {
                irName = $"receiver.{r.Id}.ir";
                sampleRate = 1 / wave.Dt;
                var ir = at.ImpulseResponse(sampleRate.Value, s.IrLengthS, seed: i);
                blobs.Add(OutputBlob.Float32(irName, ir, ir.Length));
            }

            receivers.Add(new ReceiverResult(r.Id, m.Bands, m.SplTotal, m.Sti, new ReceiverBlobs(echogramName, irName), sampleRate));
            pacer.Step(0.05 + 0.25 * (i + 1) / Math.Max(1, g.Receivers.Count), "receivers");
        }

        // ── Heatmap grid ──
        var grid = HeatmapGrid.Create(g.Vertices, s.HeatmapSpacingM);
        var gridResult = BuildGrid(g, model, grid, s.HeatmapHeightM, valid, hasSti, blobs, pacer);

        // ── Animation ──
        pacer.Step(0.75, "animation");
        AnimationResult animation = wave is null
            ? RayPaths(g, model.SpeedOfSound, s.Animation, blobs)
            : WaveSlice(g, model.SpeedOfSound, wave, s, blobs, ct);
        pacer.Step(0.95, "writing results");

        var metadata = new ResultMetadata(
            JobId: Guid.Empty,
            Method: method,
            BandsHz: Bands.CentersHz,
            ValidBands: valid,
            ValidUpToHz: validUpTo,
            EchogramBinMs: EchogramBinMs,
            IrLengthS: s.IrLengthS,
            Settings: s,
            Room: model.RoomMetrics(),
            Receivers: receivers,
            Grid: gridResult,
            Animation: animation,
            Blobs: blobs.Select(b => b.Info).ToList());
        pacer.Step(1.0, "done");
        return new SimulationOutput(metadata, blobs);
    }

    private static GridResult BuildGrid(
        RoomGeometry g, DiffuseModel model, HeatmapGrid grid, double y, bool[] valid, bool hasSti,
        List<OutputBlob> blobs, Pacer pacer)
    {
        int nx = grid.Nx, nz = grid.Nz, cells = nx * nz;
        var mask = new byte[cells];
        var spl = Filled(Bands.Count * cells);
        var t30 = Filled(Bands.Count * cells);
        var edt = Filled(Bands.Count * cells);
        var c80 = Filled(Bands.Count * cells);
        var d50 = Filled(Bands.Count * cells);
        var sti = hasSti ? Filled(cells) : null;

        for (int k = 0; k < nz; k++)
        {
            for (int i = 0; i < nx; i++)
            {
                double x = grid.X(i), z = grid.Z(k);
                if (!PolygonMath.Contains(g.Vertices, x, z)) continue;
                int cell = k * nx + i;
                mask[cell] = 1;

                var m = model.At(new Vec3(x, y, z)).Metrics(valid, hasSti);
                for (int b = 0; b < Bands.Count; b++)
                {
                    int idx = b * cells + cell; // [6, nz, nx]
                    spl[idx] = F(m.Bands.Spl[b]);
                    t30[idx] = F(m.Bands.T30[b]);
                    edt[idx] = F(m.Bands.Edt[b]);
                    c80[idx] = F(m.Bands.C80[b]);
                    d50[idx] = F(m.Bands.D50[b]);
                }
                if (sti is not null) sti[cell] = F(m.Sti);
            }
            pacer.Step(0.3 + 0.45 * (k + 1) / nz, "heatmap");
        }

        blobs.Add(OutputBlob.UInt8("grid.mask", mask, nz, nx));
        blobs.Add(OutputBlob.Float32("grid.spl", spl, Bands.Count, nz, nx));
        blobs.Add(OutputBlob.Float32("grid.t30", t30, Bands.Count, nz, nx));
        blobs.Add(OutputBlob.Float32("grid.edt", edt, Bands.Count, nz, nx));
        blobs.Add(OutputBlob.Float32("grid.c80", c80, Bands.Count, nz, nx));
        blobs.Add(OutputBlob.Float32("grid.d50", d50, Bands.Count, nz, nx));
        if (sti is not null) blobs.Add(OutputBlob.Float32("grid.sti", sti, nz, nx));

        return new GridResult(y, grid.SpacingM, grid.OriginX, grid.OriginZ, nx, nz, "grid.mask",
            new GridMetricBlobs("grid.spl", "grid.t30", "grid.edt", "grid.c80", "grid.d50"),
            sti is null ? null : "grid.sti");

        static float[] Filled(int n) { var a = new float[n]; Array.Fill(a, float.NaN); return a; }
        static float F(double? v) => v is { } d && double.IsFinite(d) ? (float)d : float.NaN;
    }

    /// <summary>Specular ray paths from the first source, bouncing off walls, floor and ceiling.</summary>
    private static RayPathsAnimation RayPaths(RoomGeometry g, double c, AnimationSettings anim, List<OutputBlob> blobs)
    {
        int paths = g.Sources.Count == 0 ? 0 : anim.RayPaths;
        var data = new float[paths * RayMaxPoints * 4];
        Array.Fill(data, float.NaN);

        for (int p = 0; p < paths; p++)
        {
            var pos = g.Sources[0].Position;
            var dir = FibonacciDirection(p, paths);
            double t = 0;
            for (int n = 0; n < RayMaxPoints; n++)
            {
                int o = (p * RayMaxPoints + n) * 4;
                (data[o], data[o + 1], data[o + 2], data[o + 3]) = ((float)pos.X, (float)pos.Y, (float)pos.Z, (float)t);
                if (t >= anim.MaxSeconds) break;

                if (NextHit(g, pos, dir) is not { } hit) break;
                double tNext = t + hit.Distance / c;
                if (tNext > anim.MaxSeconds) // stop exactly at the animation's end
                {
                    double part = (anim.MaxSeconds - t) * c;
                    pos += dir * part;
                    t = anim.MaxSeconds;
                    continue;
                }
                pos += dir * hit.Distance;
                t = tNext;
                dir -= hit.Normal * (2 * dir.Dot(hit.Normal)); // mirror reflection
            }
        }

        blobs.Add(OutputBlob.Float32("anim.rays", data, paths, RayMaxPoints, 4));
        return new RayPathsAnimation("anim.rays", paths, RayMaxPoints, "float32",
            "[paths, maxPoints, 4] = x, y, z, t; unused points have t = NaN");
    }

    private static (double Distance, Vec3 Normal)? NextHit(RoomGeometry g, Vec3 p, Vec3 d)
    {
        const double eps = 1e-9;
        double best = double.PositiveInfinity;
        Vec3 normal = default;

        if (d.Y < -eps) { double u = -p.Y / d.Y; if (u > eps && u < best) (best, normal) = (u, Vec3.UnitY); }
        if (d.Y > eps) { double u = (g.Height - p.Y) / d.Y; if (u > eps && u < best) (best, normal) = (u, -Vec3.UnitY); }

        int n = g.Vertices.Count;
        for (int i = 0; i < n; i++)
        {
            var a = g.Vertices[i];
            var b = g.Vertices[(i + 1) % n];
            double ex = b.X - a.X, ez = b.Z - a.Z;
            double denom = d.X * ez - d.Z * ex;
            if (Math.Abs(denom) < eps) continue;
            double wx = a.X - p.X, wz = a.Z - p.Z;
            double u = (wx * ez - wz * ex) / denom;     // along the ray
            double v = (wx * d.Z - wz * d.X) / denom;   // along the wall, 0..1
            if (u > eps && u < best && v >= 0 && v <= 1)
            {
                double len = Math.Sqrt(ex * ex + ez * ez);
                (best, normal) = (u, new Vec3(-ez / len, 0, ex / len)); // inward normal (spec §3.3)
            }
        }
        return double.IsFinite(best) ? (best, normal) : null;
    }

    private static Vec3 FibonacciDirection(int i, int n)
    {
        double y = 1 - 2 * (i + 0.5) / n;
        double r = Math.Sqrt(1 - y * y);
        double phi = i * Math.PI * (3 - Math.Sqrt(5));
        return new Vec3(r * Math.Cos(phi), y, r * Math.Sin(phi));
    }

    /// <summary>A synthetic pressure slice: a Ricker pulse expanding from each source at speed c.</summary>
    private static WaveSliceAnimation WaveSlice(
        RoomGeometry g, double c, FdtdGrid fdtd, SimulationSettings s, List<OutputBlob> blobs, CancellationToken ct)
    {
        var anim = s.Animation;
        double minX = g.Vertices.Min(v => v.X), minZ = g.Vertices.Min(v => v.Z);
        double width = g.Vertices.Max(v => v.X) - minX, depth = g.Vertices.Max(v => v.Z) - minZ;
        int factor = (int)Math.Ceiling((double)Math.Max(fdtd.Nx, fdtd.Nz) / anim.MaxSliceResolution);
        double spacing = fdtd.Dx * Math.Max(1, factor);
        int nx = Math.Max(1, (int)Math.Floor(width / spacing + 1e-9));
        int nz = Math.Max(1, (int)Math.Floor(depth / spacing + 1e-9));
        double ox = minX + spacing / 2, oz = minZ + spacing / 2;
        double y = (Math.Floor(s.HeatmapHeightM / fdtd.Dx) + 0.5) * fdtd.Dx;
        int frames = (int)Math.Floor(anim.MaxSeconds * 1000 / anim.FrameIntervalMs + 1e-9);
        double pulseWidth = c / s.FdtdGridMaxHz;

        var inside = new bool[nx * nz];
        for (int k = 0; k < nz; k++)
            for (int i = 0; i < nx; i++)
                inside[k * nx + i] = PolygonMath.Contains(g.Vertices, ox + i * spacing, oz + k * spacing);

        var values = new short[frames * nx * nz];
        var scale = new float[frames];
        var frame = new double[nx * nz];
        for (int f = 0; f < frames; f++)
        {
            ct.ThrowIfCancellationRequested();
            double t = f * anim.FrameIntervalMs / 1000, peak = 0;
            for (int k = 0; k < nz; k++)
            {
                for (int i = 0; i < nx; i++)
                {
                    int cell = k * nx + i;
                    if (!inside[cell]) { frame[cell] = 0; continue; }
                    double p = 0;
                    foreach (var src in g.Sources)
                    {
                        var d = new Vec3(ox + i * spacing, y, oz + k * spacing) - src.Position;
                        double r = Math.Max(d.Length(), spacing);
                        double u = (r - c * t) / pulseWidth;
                        p += (1 - 2 * u * u) * Math.Exp(-u * u) / r;
                    }
                    frame[cell] = p;
                    peak = Math.Max(peak, Math.Abs(p));
                }
            }
            scale[f] = (float)(peak > 0 ? peak / short.MaxValue : 1);
            for (int cell = 0; cell < frame.Length; cell++)
                values[f * frame.Length + cell] = (short)Math.Round(frame[cell] / scale[f]);
        }

        blobs.Add(OutputBlob.Int16("anim.waveslice", values, frames, nz, nx));
        blobs.Add(OutputBlob.Float32("anim.waveslice.scale", scale, frames));
        return new WaveSliceAnimation("anim.waveslice", anim.FrameIntervalMs, frames, nx, nz, "int16",
            "anim.waveslice.scale", ox, oz, spacing, y);
    }

    /// <summary>Reports progress and spreads the configured duration over the steps.</summary>
    private sealed class Pacer(TimeSpan duration, IProgress<SolverProgress> progress, CancellationToken ct)
    {
        private readonly Stopwatch _clock = Stopwatch.StartNew();

        public void Step(double fraction, string stage)
        {
            ct.ThrowIfCancellationRequested();
            progress.Report(new SolverProgress(fraction, stage));
            var wait = duration * fraction - _clock.Elapsed;
            if (wait > TimeSpan.Zero && ct.WaitHandle.WaitOne(wait)) ct.ThrowIfCancellationRequested();
        }
    }
}

/// <summary>Classic diffuse-field room model: direct sound plus an exponentially decaying reverberant field.</summary>
internal sealed class DiffuseModel
{
    private const double PRef = 20e-6;
    private readonly RoomGeometry _g;
    private readonly RoomModel _room;
    private readonly double[] _air, _sabine, _eyring, _tau, _reverbFactor;
    private readonly double _rhoC;

    public double SpeedOfSound { get; }

    public DiffuseModel(RoomGeometry g, RoomModel room)
    {
        (_g, _room) = (g, room);
        var env = g.Environment;
        SpeedOfSound = Air.SpeedOfSound(env.TemperatureC);
        _rhoC = Air.CharacteristicImpedance(env.TemperatureC);
        _air = Air.EnergyAttenuationPerBand(env.TemperatureC, env.HumidityPct);
        _sabine = ReverbFormulas.Sabine(room, _air);
        _eyring = ReverbFormulas.Eyring(room, _air);
        _tau = _eyring.Select(t => Math.Max(t, 1e-3) / (6 * Math.Log(10))).ToArray(); // energy decay time constant
        // Reverberant p² per watt: 4ρc(1 − ᾱ)/A  (room constant form), A including air absorption.
        _reverbFactor = Enumerable.Range(0, Bands.Count).Select(b =>
        {
            double a = room.AbsorptionArea[b] + 4 * _air[b] * room.Volume;
            return 4 * _rhoC * Math.Max(1 - room.MeanAbsorption[b], 1e-3) / Math.Max(a, 1e-6);
        }).ToArray();
    }

    public RoomMetrics RoomMetrics() => new(
        _room.Volume, _room.TotalSurfaceArea, _room.MeanAbsorption, _sabine, _eyring,
        ReverbFormulas.SchroederFrequency(_eyring, _room.Volume));

    public Point At(Vec3 position)
    {
        var direct = new double[Bands.Count];
        var reverb = new double[Bands.Count];
        double firstArrival = double.PositiveInfinity;
        var arrivals = new List<(double Time, double[] Energy)>();

        foreach (var src in _g.Sources)
        {
            var w = SourcePower.BandPowersWatts(src.Level);
            var d = position - src.Position;
            double r = Math.Max(d.Length(), 0.1);
            double q = Directivity.Factor(src.Pattern, Directivity.Axis(src.YawDeg, src.PitchDeg), d);
            var e = new double[Bands.Count];
            for (int b = 0; b < Bands.Count; b++)
            {
                e[b] = _rhoC * w[b] * q * Math.Exp(-_air[b] * r) / (4 * Math.PI * r * r);
                direct[b] += e[b];
                reverb[b] += _reverbFactor[b] * w[b];
            }
            arrivals.Add((r / SpeedOfSound, e));
            firstArrival = Math.Min(firstArrival, r / SpeedOfSound);
        }
        return new Point(this, direct, reverb, double.IsFinite(firstArrival) ? firstArrival : 0, arrivals);
    }

    internal sealed record Point(DiffuseModel Model, double[] Direct, double[] Reverb, double T0, List<(double Time, double[] Energy)> Arrivals)
    {
        public (BandMetrics Bands, double? SplTotal, double? Sti) Metrics(bool[] valid, bool withSti)
        {
            var t30 = new double?[Bands.Count];
            var c80 = new double?[Bands.Count];
            var d50 = new double?[Bands.Count];
            var spl = new double?[Bands.Count];
            double total = 0;
            for (int b = 0; b < Bands.Count; b++)
            {
                double d = Direct[b], r = Reverb[b], tau = Model._tau[b];
                total += d + r;
                if (!valid[b]) continue;
                t30[b] = Model._eyring[b]; // a pure exponential decay: T30 = EDT = T
                double early80 = d + r * (1 - Math.Exp(-0.08 / tau)), late80 = r * Math.Exp(-0.08 / tau);
                c80[b] = 10 * Math.Log10(early80 / Math.Max(late80, 1e-30));
                d50[b] = (d + r * (1 - Math.Exp(-0.05 / tau))) / (d + r);
                spl[b] = 10 * Math.Log10((d + r) / (PRef * PRef));
            }
            bool allValid = valid.All(v => v);
            return (new BandMetrics(t30, t30.ToArray(), c80, d50, spl),
                allValid ? 10 * Math.Log10(total / (PRef * PRef)) : null,
                withSti ? Sti(spl) : null);
        }

        /// <summary>m(F) = direct + reverberant part with m = 1/√(1 + (2πFτ)²), times the noise factor.</summary>
        private double Sti(double?[] spl)
        {
            var m = new double[7, SpeechTransmission.ModulationHz.Count];
            for (int b = 0; b < 7; b++)
            {
                int src = Math.Min(b, Bands.Count - 1); // 8 kHz extrapolated from 4 kHz
                double d = Direct[src], r = Reverb[src], tau = Model._tau[src];
                double snr = (spl[src] ?? 0) - Model._g.Environment.BackgroundNoiseDb[src];
                double noise = 1 / (1 + Math.Pow(10, -snr / 10));
                for (int f = 0; f < SpeechTransmission.ModulationHz.Count; f++)
                {
                    double w = 2 * Math.PI * SpeechTransmission.ModulationHz[f] * tau;
                    m[b, f] = (d + r / Math.Sqrt(1 + w * w)) / (d + r) * noise;
                }
            }
            return SpeechTransmission.Sti(m);
        }

        /// <summary>float32 [6, nBins] in Pa² per bin; the bins of a band add up to its steady-state p².</summary>
        public float[] Echogram(int nBins, double binSeconds)
        {
            var e = new float[Bands.Count * nBins];
            for (int b = 0; b < Bands.Count; b++)
            {
                foreach (var (time, energy) in Arrivals)
                {
                    int bin = (int)(time / binSeconds);
                    if (bin < nBins) e[b * nBins + bin] += (float)energy[b];
                }
                double tau = Model._tau[b];
                for (int k = 0; k < nBins; k++)
                {
                    double a = Math.Max(k * binSeconds - T0, 0), z = Math.Max((k + 1) * binSeconds - T0, 0);
                    e[b * nBins + k] += (float)(Reverb[b] * (Math.Exp(-a / tau) - Math.Exp(-z / tau)));
                }
            }
            return e;
        }

        /// <summary>Pressure IR in Pa: direct spikes plus exponentially decaying noise (mid-band decay).</summary>
        public float[] ImpulseResponse(double sampleRate, double lengthS, int seed)
        {
            int n = (int)Math.Ceiling(lengthS * sampleRate);
            var ir = new float[n];
            var rng = new Random(seed);
            double tau = (Model._tau[2] + Model._tau[3]) / 2, reverb = (Reverb[2] + Reverb[3]) / 2;
            double noiseAmp = Math.Sqrt(reverb / (tau * sampleRate) * 2);
            for (int i = (int)(T0 * sampleRate); i < n; i++)
            {
                double t = i / sampleRate - T0;
                double gauss = Math.Sqrt(-2 * Math.Log(1 - rng.NextDouble())) * Math.Cos(2 * Math.PI * rng.NextDouble());
                ir[i] = (float)(noiseAmp * gauss * Math.Exp(-t / (2 * tau)));
            }
            foreach (var (time, energy) in Arrivals)
            {
                int i = (int)(time * sampleRate);
                if (i < n) ir[i] += (float)Math.Sqrt((energy[2] + energy[3]) / 2);
            }
            return ir;
        }
    }
}
