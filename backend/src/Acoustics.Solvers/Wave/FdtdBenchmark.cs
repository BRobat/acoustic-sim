using System.Diagnostics;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;
using Acoustics.Solvers.Estimation;

namespace Acoustics.Solvers.Wave;

/// <summary>Measures FDTD cell updates per second on a 128³ grid (spec §7.6).</summary>
public static class FdtdBenchmark
{
    public static double CellUpdatesPerSecond(CancellationToken ct, int cellsPerSide = 128, bool metal = false)
    {
        double side = cellsPerSide * 0.1;
        (double X, double Z)[] corners = [(0, 0), (side, 0), (side, side), (0, side)];
        var g = new RoomGeometry(
            1, side, 0.1,
            corners.Select((p, i) => new Vertex($"v{i}", p.X, p.Z)).ToArray(),
            corners.Select((_, i) => new SurfaceRef($"w{i}", "m")).ToArray(),
            new SurfaceRef("floor", "m"), new SurfaceRef("ceiling", "m"), [], [], [],
            new EnvironmentSettings(20, 50, [0, 0, 0, 0, 0, 0]), new HeatmapSettings(1.2));
        var room = RoomModel.Build(g, new Dictionary<string, MaterialProps> { ["m"] = new("m", "M", [0, 0, 0, 0, 0, 0], 0) });
        var grid = new FdtdGrid(0.1, cellsPerSide, cellsPerSide, cellsPerSide, FdtdGrid.Courant * 0.1 / (343 * Math.Sqrt(3)));
        var xi = new double[room.Surfaces.Count];
        using IFdtdKernel kernel = metal ? new MetalKernel(new FdtdLayout(g, room, grid, xi)) : new FdtdSimulation(g, room, grid, xi);
        int centre = kernel.Layout.Index(cellsPerSide / 2, cellsPerSide / 2, cellsPerSide / 2);
        if (kernel is MetalKernel gpu) gpu.Field(0)[centre] = 1;
        else ((FdtdSimulation)kernel).AddPressure(centre, 1);

        Run(TimeSpan.FromSeconds(0.4)); // warm-up: lets the JIT compile the inner loops properly
        return Run(TimeSpan.FromSeconds(0.8));

        double Run(TimeSpan duration)
        {
            const int steps = 25;
            long updates = 0;
            var clock = Stopwatch.StartNew();
            while (clock.Elapsed < duration)
            {
                if (kernel is MetalKernel m) m.Advance(steps, ct);
                else ((FdtdSimulation)kernel).Run(steps, _ => { }, _ => { }, ct);
                updates += steps * grid.Cells;
            }
            return updates / clock.Elapsed.TotalSeconds;
        }
    }
}
