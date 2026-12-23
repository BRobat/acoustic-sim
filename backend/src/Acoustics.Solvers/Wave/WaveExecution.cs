using System.Diagnostics;
using Acoustics.Solvers.Estimation;

namespace Acoustics.Solvers.Wave;

public enum WaveBackend { Auto, Cpu, Metal }

/// <summary>Worker-wide selection and calibration. The same prediction drives execution and estimates.</summary>
public sealed class WaveExecution(WaveBackend backend, Action<string>? log = null)
{
    private static readonly SemaphoreSlim DeviceLock = new(1);
    private sealed record Rate(long Cells, double Cpu, double Metal);
    private Rate[] _rates = [new(0, 1.5e9, 0)];
    private MetalKernel.Device? _device;

    public double Calibrate(CancellationToken ct) =>
        Calibrate(ct, () => MetalKernel.Gpu, (side, metal) => FdtdBenchmark.CellUpdatesPerSecond(ct, side, metal));

    internal double Calibrate(CancellationToken ct, Func<MetalKernel.Device> probe, Func<int, bool, double> benchmark)
    {
        if (backend != WaveBackend.Cpu)
        {
            try
            {
                _device = probe();
                log?.Invoke($"Metal device {_device.Name}, working set {_device.Budget / 1e6:N0} MB");
            }
            catch (MetalException e) { log?.Invoke($"Metal unavailable ({backend}): {e.Message}"); }
        }
        var rates = new List<Rate>();
        foreach (int side in _device == null ? new[] { 128 } : [64, 128, 256])
        {
            double cpu = benchmark(side, false), gpu = 0;
            if (_device != null)
            {
                DeviceLock.Wait(ct);
                try { gpu = benchmark(side, true); }
                catch (MetalException e) { log?.Invoke($"Metal benchmark failed: {e.Message}"); }
                finally { DeviceLock.Release(); }
            }
            rates.Add(new Rate(side * side * side, cpu, gpu));
            log?.Invoke($"{side}³ FDTD: CPU {cpu / 1e6:N0}, Metal {gpu / 1e6:N0} M updates/s");
        }
        _rates = rates.ToArray();
        return rates.Single(r => r.Cells == 128 * 128 * 128).Cpu;
    }

    // Three velocities and pressure, plus two coefficients and a face mask on Metal.
    internal static long FieldBytes(FdtdGrid grid, bool metal = true) => (metal ? 25L : 16L) * FdtdLayout.FieldLength(grid);

    internal (bool Metal, double Rate) Predict(FdtdGrid grid)
    {
        // Select the closest benchmark on a logarithmic grid-size scale.
        var rate = _rates.MinBy(r => Math.Abs(Math.Log((double)Math.Max(1, grid.Cells) / Math.Max(1, r.Cells))))!;
        bool metal = backend == WaveBackend.Metal || (backend == WaveBackend.Auto && _device != null &&
            rate.Metal > rate.Cpu && FieldBytes(grid) <= _device.Budget && FdtdLayout.FieldLength(grid) * 8 <= _device.MaxBuffer);
        return (metal, metal && rate.Metal > 0 ? rate.Metal : rate.Cpu);
    }

    internal SimulationOutput Run(SimulationInput input, Func<bool, SimulationOutput> solve, CancellationToken ct)
    {
        var grid = FdtdGrid.For(input.Geometry, input.Settings.FdtdGridMaxHz);
        var (metal, rate) = Predict(grid);
        var timer = Stopwatch.StartNew();
        log?.Invoke($"Wave {(metal ? "Metal" : "CPU")}, {grid.Cells:N0} cells, " +
            $"{FieldBytes(grid, metal) / 1e6:N1} MB fields, {rate / 1e6:N0} M updates/s");
        try
        {
            if (metal)
            {
                DeviceLock.Wait(ct);
                try { return solve(true); }
                catch (MetalException e) when (backend == WaveBackend.Auto)
                {
                    ct.ThrowIfCancellationRequested();
                    var memory = GC.GetGCMemoryInfo();
                    if (FieldBytes(grid, false) > memory.TotalAvailableMemoryBytes - GC.GetTotalMemory(false))
                        throw new MetalException($"Insufficient memory for CPU fallback after: {e.Message}");
                    log?.Invoke($"Metal failed, restarting on CPU: {e.Message}");
                }
                finally { DeviceLock.Release(); }
            }
            return solve(false);
        }
        finally { log?.Invoke($"Wave elapsed {timer.Elapsed.TotalSeconds:F2}s"); }
    }
}
