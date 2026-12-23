using System.Diagnostics;
using System.Runtime.InteropServices;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Simulation;
using Acoustics.Solvers.Estimation;
using Acoustics.Solvers.Wave;
using Xunit.Abstractions;

namespace Acoustics.Solvers.Tests;

public sealed class MetalTests(ITestOutputHelper output)
{
    internal static bool Enabled => Environment.GetEnvironmentVariable("ACOUSTICS_TEST_METAL") == "1";

    private sealed class MetalFactAttribute : FactAttribute
    {
        public MetalFactAttribute()
        {
            if (!Enabled)
                Skip = "Set ACOUSTICS_TEST_METAL=1 on a Mac with Metal access.";
        }
    }

    [Fact]
    public void Cpu_and_forced_metal_have_explicit_selection()
    {
        var grid = FdtdGrid.For(TestRooms.Rectangle(), 500);
        Assert.False(new WaveExecution(WaveBackend.Cpu).Predict(grid).Metal);
        Assert.True(new WaveExecution(WaveBackend.Metal).Predict(grid).Metal);
        Assert.False(new WaveExecution(WaveBackend.Auto).Predict(grid).Metal);
    }

    [MetalFact]
    public void Pressure_and_velocity_match_with_rigid_and_absorbing_boundaries()
    {
        var g = TestRooms.LShape().WithColumn(TestRooms.Square(2, 1, 0.6));
        var room = TestRooms.Model(g);
        var grid = FdtdGrid.For(g, 300);
        foreach (double xi in new[] { 0, 0.1, 1, 20 })
        {
            var cpu = new FdtdSimulation(g, room, grid, Enumerable.Repeat(xi, room.Surfaces.Count).ToArray());
            using var metal = new MetalKernel(cpu);
            int i = cpu.Index(5, 4, 7);
            cpu.AddPressure(i, 1);
            metal.Field(0)[i] = 1;
            foreach (int steps in new[] { 1, 32, 500 })
            {
                output.WriteLine($"xi={xi}, steps={steps}");
                cpu.Run(steps, _ => { }, _ => { }, default);
                metal.Advance(steps, default);
                RelativeError(cpu.Pressure, metal.Field(0));
                for (int axis = 0; axis < 3; axis++)
                    RelativeError(cpu.Field(axis + 1), metal.Field(axis + 1));
            }
        }
    }

    private static void RelativeError(ReadOnlySpan<float> reference, ReadOnlySpan<float> actual)
    {
        Assert.Equal(reference.Length, actual.Length);
        double error = 0, energy = 0;
        for (int i = 0; i < reference.Length; i++)
        {
            if (float.IsNaN(reference[i]) && float.IsNaN(actual[i])) continue;
            error += Math.Pow(reference[i] - actual[i], 2);
            energy += Math.Pow(reference[i], 2);
        }
        Assert.True(error <= 1e-6 * energy, $"Relative RMS error {Math.Sqrt(error / energy)}");
    }

    [MetalFact]
    public void Multi_source_recordings_metrics_and_animation_match()
    {
        var g = WaveSolverTests.Room([(0,0),(6,0),(6,3),(5,4),(0,4)], 3, 0.1,
            new Vec3(1,1.3,1), new Vec3(4,1.2,2), new Vec3(2.2,1.3,2.4));
        g = g with
        {
            SchemaVersion = 4,
            Sources = [g.Sources[0], g.Sources[0] with { Id = "s2", Position = new Vec3(4,1,1), Pattern = SourcePattern.Cardioid, YawDeg = 37, PitchDeg = 12 }],
            Furniture = [new Furniture("b", "Box", "m", 3, 2, 1, 1, 0.3, 30, 0.9)],
            Ceiling = new PanelNode("roof", "m", new Plane(3, new CutLine(0,4,0,0), 5))
        };
        var input = WaveSolverTests.Input(g, 0.3, 0, 700, 0.35, 0.25);
        SimulationOutput Solve(WaveBackend backend) => new WaveSolver(new WaveExecution(backend)).Run(input, new Progress<SolverProgress>(), default);
        var cpu = Solve(WaveBackend.Cpu);
        var gpu = Solve(WaveBackend.Metal);
        Assert.Equal(cpu.Metadata.ValidBands.ToArray(), gpu.Metadata.ValidBands.ToArray());
        Assert.Equal(cpu.Metadata.Animation, gpu.Metadata.Animation);
        Assert.Equal(cpu.Blobs.Count, gpu.Blobs.Count);
        foreach (var (a, b) in cpu.Blobs.Zip(gpu.Blobs))
        {
            output.WriteLine(a.Name);
            Assert.Equal(a.Name, b.Name);
            Assert.Equal(a.Shape, b.Shape);
            Assert.Equal(a.Dtype, b.Dtype);
            if (a.Dtype == "uint8") Assert.Equal(a.Data, b.Data);
            if (a.Dtype == "float32")
                RelativeError(MemoryMarshal.Cast<byte, float>(a.Data), MemoryMarshal.Cast<byte, float>(b.Data));
            if (a.Dtype == "int16")
                RelativeError(MemoryMarshal.Cast<byte, short>(a.Data).ToArray().Select(x => (float)x).ToArray(),
                    MemoryMarshal.Cast<byte, short>(b.Data).ToArray().Select(x => (float)x).ToArray());
        }
        foreach (var (a, b) in cpu.Metadata.Receivers.Zip(gpu.Metadata.Receivers))
        {
            foreach (var (x, y) in a.Bands.Spl.Zip(b.Bands.Spl))
                if (x != null) Assert.True(Math.Abs(x.Value - y!.Value) <= 0.1);
            foreach (var (x, y) in a.Bands.T30.Zip(b.Bands.T30))
                if (x > 0) Assert.True(Math.Abs(x.Value - y!.Value) <= 0.01 * x.Value);
        }
    }

    [MetalFact]
    public void BenchmarkKernels()
    {
        var auto = new WaveExecution(WaveBackend.Auto, output.WriteLine);
        auto.Calibrate(default);
        Assert.True(auto.Predict(FdtdGrid.For(TestRooms.Rectangle(), 1500)).Rate > 0);
    }

    private sealed class MemorySampler : IProgress<SolverProgress>
    {
        public long Peak { get; private set; }
        public void Report(SolverProgress value) => Peak = Math.Max(Peak, Environment.WorkingSet);
    }

    [MetalFact]
    public void BenchmarkRooms()
    {
        var g = TestRooms.FromPoints([(0,0),(3,0),(3,2),(0,2)], "medium") with
        {
            Height = 2.4,
            Receivers = [new Receiver("r", "Seat", new Vec3(2, 1.2, 1.5))]
        };
        foreach (var preset in new[] { SimulationPreset.Draft, SimulationPreset.Standard, SimulationPreset.High })
        {
            var settings = TestRooms.Settings(g, preset);
            var input = new SimulationInput(g, TestRooms.Model(g), settings);
            foreach (var backend in new[] { WaveBackend.Cpu, WaveBackend.Metal })
            {
                var memory = new MemorySampler();
                var timer = Stopwatch.StartNew();
                new WaveSolver(new WaveExecution(backend)).Run(input, memory, default);
                output.WriteLine($"{preset} {backend}: {timer.Elapsed.TotalSeconds:F3}s, sampled peak {memory.Peak / 1e6:F0} MB");
            }
        }
    }
}
