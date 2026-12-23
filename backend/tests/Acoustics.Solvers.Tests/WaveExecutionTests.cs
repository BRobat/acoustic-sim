using Acoustics.Solvers.Estimation;
using Acoustics.Solvers.Wave;

namespace Acoustics.Solvers.Tests;

public sealed class WaveExecutionTests
{
    private static readonly MetalKernel.Device Device = new("Mock", 1_000_000_000, 2_000_000_000);

    private static SimulationInput Input()
    {
        var g = TestRooms.Rectangle();
        return new SimulationInput(g, TestRooms.Model(g), TestRooms.Settings(g));
    }

    [Fact]
    public void Auto_uses_the_faster_device_only_when_the_grid_fits()
    {
        var auto = new WaveExecution(WaveBackend.Auto);
        auto.Calibrate(default, () => Device, (side, metal) => !metal ? 100 : side == 64 ? 50 : 200);
        FdtdGrid Cube(int n) => new(0.1, n, n, n, 0.001);
        Assert.Equal((false, 100d), auto.Predict(Cube(64)));
        Assert.Equal((true, 200d), auto.Predict(Cube(128)));
        Assert.Equal((false, 100d), auto.Predict(Cube(512)));
        var input = Input();
        var estimate = CostEstimator.Wave(input.Geometry, input.Settings, new SolverThroughput { WaveExecution = auto });
        Assert.Equal(estimate.Cells * estimate.Steps / 200d, estimate.EstSeconds);
    }

    [Fact]
    public void Unavailable_device_falls_back_only_in_auto_mode()
    {
        foreach (var backend in new[] { WaveBackend.Auto, WaveBackend.Metal })
        {
            var execution = new WaveExecution(backend);
            execution.Calibrate(default, () => throw new MetalException("No GPU"), (_, _) => 123);
            var (metal, rate) = execution.Predict(FdtdGrid.For(TestRooms.Rectangle(), 700));
            Assert.Equal(backend == WaveBackend.Metal, metal);
            Assert.Equal(123, rate);
            if (metal)
                Assert.Throws<MetalException>(() => execution.Run(Input(), _ => throw new MetalException("No GPU"), default));
        }
    }

    [Fact]
    public void Auto_retries_once_on_cpu_and_propagates_cancellation()
    {
        var execution = new WaveExecution(WaveBackend.Auto);
        execution.Calibrate(default, () => Device, (_, metal) => metal ? 200 : 100);
        var attempts = new List<bool>();
        execution.Run(Input(), metal =>
        {
            attempts.Add(metal);
            if (metal) throw new MetalException("Command failed");
            return new SimulationOutput(null!, []);
        }, default);
        Assert.Equal([true, false], attempts);
        using var cts = new CancellationTokenSource();
        Assert.Throws<OperationCanceledException>(() => execution.Run(Input(), metal =>
        {
            Assert.True(metal);
            cts.Cancel();
            throw new MetalException("Interrupted");
        }, cts.Token));
    }
}
