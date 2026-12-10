using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Physics;
using Acoustics.Domain.Results;
using Acoustics.Domain.Simulation;
using Acoustics.Solvers.Estimation;
using Acoustics.Solvers.Geometric;
using Acoustics.Solvers.Metrics;

namespace Acoustics.Solvers.Wave;

/// <summary>
/// The wave method (spec §7.4): one FDTD run per source; results of several sources add as energy.
/// Contains the sources, the recording and the calibration; the time stepping itself is in <see cref="FdtdSimulation"/>.
/// </summary>
public sealed class WaveSolver : ISolver
{
    private const double EchogramBinS = ResultBuilder.EchogramBinS;

    /// <summary>f_valid is "about 1000 Hz" for f_grid = 1500 (exactly 975), and the 1 kHz band should count as valid then.</summary>
    private const double ValidTolerance = 1.05;

    public SimulationMethod Method => SimulationMethod.Wave;

    public static bool[] ValidBands(double validUpToHz) => Bands.CentersHz.Select(f => f <= validUpToHz * ValidTolerance).ToArray();

    public SimulationOutput Run(SimulationInput input, IProgress<SolverProgress> progress, CancellationToken ct)
    {
        var (g, room, s) = (input.Geometry, input.Room, input.Settings);
        progress.Report(new SolverProgress(0.01, "voxelizing"));
        var grid = FdtdGrid.For(g, s.FdtdGridMaxHz);
        double c = Air.SpeedOfSound(g.Environment.TemperatureC), validUpTo = grid.ValidUpToHz(s.FdtdGridMaxHz);
        bool[] valid = ValidBands(validUpTo);
        var pulse = new Pulse(grid, s.FdtdGridMaxHz, c);

        // One α per surface: the mean over the valid bands (v1 walls don't depend on frequency).
        var bands = Enumerable.Range(0, Bands.Count).Where(b => valid[b]).DefaultIfEmpty(0).ToList();
        var xi = room.Surfaces.Select(w => WallAdmittance.FromRandomIncidence(bands.Average(b => w.Absorption[b]))).ToList();

        // ── Recording ──
        int nBins = (int)Math.Ceiling(s.IrLengthS / EchogramBinS - 1e-9);
        int steps = (int)Math.Ceiling((s.IrLengthS + BandRecorder.ExtraSeconds(pulse)) / grid.Dt);
        // The signal ends at f_grid, far below the simulation's sample rate, so the band filters get every nth sample.
        int every = Math.Max(1, (int)(1 / (4 * s.FdtdGridMaxHz * grid.Dt)));
        var receiverBuffer = new EchogramBuffer(g.Receivers.Count, nBins, EchogramBinS);
        var heatmap = HeatmapGrid.Create(g.Vertices, s.HeatmapSpacingM);
        var cells = ResultBuilder.CellsInside(g, heatmap, s.HeatmapHeightM);
        var cellBuffer = ResultBuilder.CellBuffer(cells.Count, nBins);
        var irs = g.Receivers.Select(_ => new double[(int)Math.Ceiling(s.IrLengthS / grid.Dt)]).ToArray();
        var slice = new SliceRecorder(g, grid, s, pulse);

        for (int i = 0; i < g.Sources.Count; i++)
        {
            var source = g.Sources[i];
            var sim = new FdtdSimulation(g, room, grid, xi);
            var power = SourcePower.BandPowersWatts(source.Level);
            // Free field at 1 m: p² = ρc·W/4π. The pulse recordings are scaled to 1 there.
            var scale = power.Select(w => ResultBuilder.RhoC * w / (4 * Math.PI)).ToArray();
            double amplitude = Math.Sqrt(scale.Sum());

            var injector = new Injector(sim, source, pulse);
            var receivers = g.Receivers.Select(r => Stencil.At(sim, r.Position)).ToArray();
            var recordings = receivers.Select(_ => new float[steps]).ToArray();
            var cellIndex = cells.Select(x => Stencil.Nearest(sim, x.Position)).ToArray();
            var receiverBands = new BandRecorder(receiverBuffer, receivers.Length, pulse, every * grid.Dt, valid, scale);
            var cellBands = new BandRecorder(cellBuffer, cells.Count, pulse, every * grid.Dt, valid, scale);

            int report = Math.Max(1, steps / 200);
            sim.Run(steps, injector.Before, n =>
            {
                injector.After(n);
                for (int r = 0; r < receivers.Length; r++) recordings[r][n] = receivers[r].Read(sim);
                if ((n + 1) % every == 0)
                {
                    receiverBands.Add(r => recordings[r][n]);
                    cellBands.Add(k => sim.Pressure[cellIndex[k]]);
                }
                slice.Record(sim, n, amplitude);
                if (n % report == 0)
                {
                    double done = (double)n / steps;
                    progress.Report(new SolverProgress(0.02 + 0.93 * (i + done) / g.Sources.Count, $"time stepping {100 * (i + done) / g.Sources.Count:0}%"));
                }
            }, ct);
            receiverBands.Finish();
            cellBands.Finish();

            for (int r = 0; r < recordings.Length; r++)
            {
                var ir = pulse.ImpulseResponse(recordings[r], grid.Dt, irs[r].Length, validUpTo);
                for (int k = 0; k < ir.Length; k++) irs[r][k] += ir[k] * amplitude;
            }
        }

        // ── Results ──
        progress.Report(new SolverProgress(0.95, "computing metrics"));
        var air = Air.EnergyAttenuationPerBand(g.Environment.TemperatureC, g.Environment.HumidityPct);
        var direct = g.Sources.Select(source => new ImageSources(g, room, source, maxOrder: 0, ct)).ToList();
        // First direct sound, or null when no source is visible (then the metrics detect the onset themselves).
        double? Finish(EchogramBuffer buffer, int i, Vec3 position)
        {
            ResultBuilder.ApplyAir(buffer, i, air, c); // the simulated air is lossless
            var arrivals = direct.SelectMany(d => d.ArrivalsAt(position)).Where(a => a.Intensity.Any(v => v > 0)).ToList();
            return arrivals.Count == 0 ? null : arrivals.Min(a => a.Distance) / c;
        }

        var blobs = new List<OutputBlob>();
        var results = new List<ReceiverResult>();
        var metrics = new EchogramMetrics(nBins, EchogramBinS);
        for (int i = 0; i < g.Receivers.Count; i++)
        {
            var r = g.Receivers[i];
            double? onset = Finish(receiverBuffer, i, r.Position);
            var m = metrics.Compute(receiverBuffer[i], onset, g.Environment.BackgroundNoiseDb, valid);
            var names = new ReceiverBlobs($"receiver.{r.Id}.echogram", $"receiver.{r.Id}.ir");
            blobs.Add(OutputBlob.Float32(names.Echogram, receiverBuffer[i], Bands.Count, nBins));
            blobs.Add(OutputBlob.Float32(names.Ir!, irs[i].Select(v => (float)v).ToArray(), irs[i].Length));
            results.Add(new ReceiverResult(r.Id, m.Bands, m.SplTotal, m.Sti, names, 1 / grid.Dt));
        }
        var gridResult = ResultBuilder.Heatmap(g, heatmap, s.HeatmapHeightM, cells, cellBuffer,
            i => Finish(cellBuffer, i, cells[i].Position), valid, blobs,
            f => progress.Report(new SolverProgress(0.95 + 0.04 * f, "computing metrics")), ct);
        var animation = slice.Build(blobs);

        var metadata = new ResultMetadata(
            Guid.Empty, Method, RoomShape.IsStaircased(g), Bands.CentersHz, valid, validUpTo, EchogramBinS * 1000, s.IrLengthS, s,
            ResultBuilder.Room(room, air), results, gridResult, animation, blobs.Select(b => b.Info).ToList());
        progress.Report(new SolverProgress(1, "writing results"));
        return new SimulationOutput(metadata, blobs);
    }
}

/// <summary>Up to 8 grid points with weights, for a position between grid points (trilinear interpolation).</summary>
internal sealed class Stencil
{
    private readonly List<(int Index, float Weight)> _points = [];

    public static Stencil At(FdtdSimulation sim, Vec3 position) => new(sim, position, axis: -1);

    /// <param name="axis">−1: pressure points (cell centres). 0, 1, 2: velocity faces, half a cell further along x, y or z.</param>
    public Stencil(FdtdSimulation sim, Vec3 position, int axis)
    {
        double dx = sim.Grid.Dx;
        double fx = (position.X - sim.OriginX) / dx - (axis == 0 ? 1 : 0.5);
        double fy = (position.Y - sim.OriginY) / dx - (axis == 1 ? 1 : 0.5);
        double fz = (position.Z - sim.OriginZ) / dx - (axis == 2 ? 1 : 0.5);
        int x0 = (int)Math.Floor(fx), y0 = (int)Math.Floor(fy), z0 = (int)Math.Floor(fz);
        double total = 0;
        var found = new List<(int, double)>();
        for (int i = 0; i < 8; i++)
        {
            int x = x0 + (i & 1), y = y0 + (i >> 1 & 1), z = z0 + (i >> 2);
            double w = Math.Abs(1 - (i & 1) - (fx - x0)) * Math.Abs(1 - (i >> 1 & 1) - (fy - y0)) * Math.Abs(1 - (i >> 2) - (fz - z0));
            // Points outside the room (and closed faces in its walls) are left out; the others share their weight.
            bool usable = sim.IsAir(x, y, z)
                && (axis != 0 || sim.IsAir(x + 1, y, z)) && (axis != 1 || sim.IsAir(x, y + 1, z)) && (axis != 2 || sim.IsAir(x, y, z + 1));
            if (!usable || w <= 0) continue;
            found.Add((sim.Index(x, y, z), w));
            total += w;
        }
        foreach (var (index, w) in found) _points.Add((index, (float)(w / total)));
    }

    /// <summary>
    /// The cell containing <paramref name="p"/>. Next to an angled wall or a slope that cell's centre can be outside the
    /// room (it never gets any sound), so the nearest air cell around it is used instead.
    /// </summary>
    public static int Nearest(FdtdSimulation sim, Vec3 p)
    {
        double dx = sim.Grid.Dx;
        double fx = (p.X - sim.OriginX) / dx, fy = (p.Y - sim.OriginY) / dx, fz = (p.Z - sim.OriginZ) / dx;
        int cx = (int)Math.Floor(fx), cy = (int)Math.Floor(fy), cz = (int)Math.Floor(fz);
        if (sim.IsAir(cx, cy, cz)) return sim.Index(cx, cy, cz);

        var (bestX, bestY, bestZ) = (cx, Math.Clamp(cy, 0, sim.Grid.Ny - 1), cz);
        double best = double.PositiveInfinity;
        for (int x = cx - 1; x <= cx + 1; x++)
            for (int z = cz - 1; z <= cz + 1; z++)
            {
                var (lo, hi) = sim.Range(x, z);
                if (hi <= lo) continue;
                int y = Math.Clamp(cy, lo, hi - 1);
                double d = (x + 0.5 - fx) * (x + 0.5 - fx) + (y + 0.5 - fy) * (y + 0.5 - fy) + (z + 0.5 - fz) * (z + 0.5 - fz);
                if (d < best) (best, bestX, bestY, bestZ) = (d, x, y, z);
            }
        return sim.Index(bestX, bestY, bestZ);
    }

    public float Read(FdtdSimulation sim)
    {
        float sum = 0;
        foreach (var (index, w) in _points) sum += sim.Pressure[index] * w;
        return sum;
    }

    public void AddPressure(FdtdSimulation sim, float value)
    {
        foreach (var (index, w) in _points) sim.AddPressure(index, value * w);
    }

    public void AddVelocity(FdtdSimulation sim, int axis, float value)
    {
        foreach (var (index, w) in _points) sim.AddVelocity(axis, index, value * w);
    }
}

/// <summary>
/// Adds the source signal to the fields. Omni: a monopole in the pressure. Cardioid: half monopole, half dipole (a force
/// on the air along the axis), times √3 so that the radiated power stays the same (Q = 3 on the axis).
/// </summary>
internal sealed class Injector
{
    private readonly FdtdSimulation _sim;
    private readonly Pulse _pulse;
    private readonly Stencil _monopole;
    private readonly (Stencil Faces, int Axis, double Strength)[] _dipole = [];
    private readonly double _strength = 1;

    public Injector(FdtdSimulation sim, SoundSource source, Pulse pulse)
    {
        (_sim, _pulse, _monopole) = (sim, pulse, Stencil.At(sim, source.Position));
        if (source.Pattern != SourcePattern.Cardioid) return;
        _strength = Math.Sqrt(3) / 2;
        var axis = Directivity.Axis(source.YawDeg, source.PitchDeg);
        _dipole = new[] { axis.X, axis.Y, axis.Z }.Select((v, i) => (new Stencil(sim, source.Position, i), i, v * _strength)).ToArray();
    }

    // Velocities live at whole steps ± ½, so their source is sampled at n; the pressure source in between, at n + ½.
    public void Before(int n)
    {
        foreach (var (faces, axis, strength) in _dipole)
            faces.AddVelocity(_sim, axis, (float)(strength * _pulse.At(n * _sim.Grid.Dt)));
    }

    public void After(int n) => _monopole.AddPressure(_sim, (float)(_strength * _pulse.At((n + 0.5) * _sim.Grid.Dt)));
}

/// <summary>
/// Records the pressure slice for the animation (spec §8.1): in each column, the cell at the heatmap height above that
/// column's floor. Frame 0 is the moment of emission.
/// </summary>
internal sealed class SliceRecorder
{
    private readonly FdtdGrid _grid;
    private readonly AnimationSettings _anim;
    private readonly int _factor, _nx, _nz, _dy, _frames;
    private readonly double _originX, _originZ, _centre, _toPascal;
    private readonly float[] _values;

    public SliceRecorder(RoomGeometry g, FdtdGrid grid, SimulationSettings s, Pulse pulse)
    {
        (_grid, _anim, _centre) = (grid, s.Animation, pulse.Centre);
        _toPascal = 1 / pulse.PeakAt1M;
        _factor = Math.Max(1, (int)Math.Ceiling((double)Math.Max(grid.Nx, grid.Nz) / _anim.MaxSliceResolution));
        (_nx, _nz) = (Math.Max(1, grid.Nx / _factor), Math.Max(1, grid.Nz / _factor));
        _dy = Math.Clamp((int)(s.HeatmapHeightM / grid.Dx), 0, grid.Ny - 1); // cells above the floor cell
        _frames = (int)Math.Floor(Math.Min(_anim.MaxSeconds, s.IrLengthS) * 1000 / _anim.FrameIntervalMs + 1e-9);
        (_originX, _originZ) = (g.Vertices.Min(v => v.X), g.Vertices.Min(v => v.Z));
        _values = new float[checked(_frames * _nx * _nz)];
    }

    /// <summary>Called after every step n; stores the frames whose time falls on it. Several sources add up.</summary>
    public void Record(FdtdSimulation sim, int n, double amplitude)
    {
        double interval = _anim.FrameIntervalMs / 1000, from = (n + 0.5) * _grid.Dt - _centre, to = from + _grid.Dt;
        for (int f = Math.Max(0, (int)Math.Ceiling(from / interval)); f < _frames && f * interval < to; f++)
            for (int k = 0; k < _nz; k++)
                for (int i = 0; i < _nx; i++)
                {
                    // Average of the cells in one block (cells outside the room are 0).
                    float sum = 0;
                    for (int x = i * _factor; x < Math.Min((i + 1) * _factor, _grid.Nx); x++)
                        for (int z = k * _factor; z < Math.Min((k + 1) * _factor, _grid.Nz); z++)
                        {
                            // The slice is the heatmap height above the floor; inside a box it stays 0.
                            var (lo, hi) = sim.Range(x, z);
                            int y = Math.Min(sim.FloorCell(x, z) + _dy, hi - 1);
                            if (hi > lo && y >= lo) sum += sim.Pressure[sim.Index(x, y, z)];
                        }
                    _values[(f * _nz + k) * _nx + i] += (float)(sum / (_factor * _factor) * amplitude * _toPascal);
                }
    }

    public WaveSliceAnimation Build(List<OutputBlob> blobs)
    {
        int size = _nx * _nz;
        var quantized = new short[_values.Length];
        var scale = new float[_frames];
        for (int f = 0; f < _frames; f++)
        {
            var frame = _values.AsSpan(f * size, size);
            float peak = 0;
            foreach (float v in frame) peak = Math.Max(peak, Math.Abs(v));
            scale[f] = peak > 0 ? peak / short.MaxValue : 1;
            for (int i = 0; i < size; i++) quantized[f * size + i] = (short)Math.Clamp(MathF.Round(frame[i] / scale[f]), -short.MaxValue, short.MaxValue);
        }
        blobs.Add(OutputBlob.Int16("anim.waveslice", quantized, _frames, _nz, _nx));
        blobs.Add(OutputBlob.Float32("anim.waveslice.scale", scale, _frames));
        double spacing = _factor * _grid.Dx;
        return new WaveSliceAnimation("anim.waveslice", _anim.FrameIntervalMs, _frames, _nx, _nz, "int16", "anim.waveslice.scale",
            _originX + spacing / 2, _originZ + spacing / 2, spacing, (_dy + 0.5) * _grid.Dx);
    }
}
