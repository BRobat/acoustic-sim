using System.Diagnostics;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;
using Acoustics.Domain.Simulation;

namespace Acoustics.Solvers.Geometric;

/// <summary>Measures how many ray reflections per second this machine computes (spec §7.6), on a small typical room.</summary>
public static class RayBenchmark
{
    private static readonly TimeSpan WarmUp = TimeSpan.FromSeconds(0.3); // lets the JIT compile the hot loops properly
    private static readonly TimeSpan Measure = TimeSpan.FromSeconds(0.5);

    public static double ReflectionsPerSecond(CancellationToken ct)
    {
        (double X, double Z)[] corners = [(0, 0), (8, 0), (8, 6), (0, 6)];
        var g = new RoomGeometry(
            1, 3, 0.1,
            corners.Select((p, i) => new Vertex($"v{i}", p.X, p.Z)).ToArray(),
            corners.Select((_, i) => new SurfaceRef($"w{i}", "m")).ToArray(),
            new SurfaceRef("floor", "m"), new SurfaceRef("ceiling", "m"), [],
            [new SoundSource("s", "S", new Vec3(1.1, 1.5, 1.2), SourcePattern.Omni, 0, 0, new SourceLevel(90, SpectrumPreset.Pink, null))],
            [new Receiver("r", "R", new Vec3(4.2, 1.2, 2.1))],
            new EnvironmentSettings(20, 50, [40, 35, 30, 25, 20, 18]),
            new HeatmapSettings(1.2));
        var room = RoomModel.Build(g, new Dictionary<string, MaterialProps> { ["m"] = new("m", "M", [0.15, 0.15, 0.15, 0.15, 0.15, 0.15], 0.2) });
        var settings = new SimulationSettings(SimulationPreset.Draft, 20_000, 1, 1.0, 700, 0.5, 1.2, new AnimationSettings(1, 0, 32, 0));
        var input = new SimulationInput(g, room, settings);
        var solver = new GeometricSolver();

        Run(WarmUp);
        return Run(Measure);

        double Run(TimeSpan duration)
        {
            long reflections = 0;
            var clock = Stopwatch.StartNew();
            do
            {
                solver.Run(input, new NoProgress(), ct, out var stats);
                reflections += stats.Reflections;
            }
            while (clock.Elapsed < duration);
            return reflections / clock.Elapsed.TotalSeconds;
        }
    }

    private sealed class NoProgress : IProgress<SolverProgress>
    {
        public void Report(SolverProgress value) { }
    }
}
