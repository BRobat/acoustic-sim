using Acoustics.Domain.Geometry;
using Acoustics.Domain.Physics;
using Acoustics.Domain.Simulation;
using Acoustics.Solvers.Wave;

namespace Acoustics.Solvers.Estimation;

/// <summary>
/// How fast this machine is (spec §7.6). One shared instance: it starts with typical values, and the worker replaces
/// them with measured ones at start-up.
/// </summary>
public sealed class SolverThroughput
{
    public WaveExecution? WaveExecution { get; set; }
    public double CellUpdatesPerSecond { get; set; } = 1.5e9;
    public double RayReflectionsPerSecond { get; set; } = 2e7;
}

/// <summary>
/// The FDTD grid for a room (spec §7.4 "Choosing Δ"). Cell y = 0 starts at <see cref="OriginY"/>, the lowest floor
/// point (0 for a flat floor); <see cref="Ny"/> reaches the highest ceiling point.
/// </summary>
public sealed record FdtdGrid(double Dx, int Nx, int Ny, int Nz, double Dt, double OriginY = 0)
{
    public const double PointsPerWavelength = 10;
    public const double Courant = 0.99;

    public long Cells => (long)Nx * Ny * Nz;
    public double ValidUpToHz(double fGrid) => 0.65 * fGrid;

    public static FdtdGrid For(RoomGeometry g, double fGrid)
    {
        double c = Air.SpeedOfSound(g.Environment.TemperatureC);
        double target = c / (fGrid * PointsPerWavelength);
        int k = (int)Math.Ceiling(g.SnapStep / target - 1e-9); // whole cells per snap step → walls on cell faces
        double dx = g.SnapStep / k;
        double width = g.Vertices.Max(v => v.X) - g.Vertices.Min(v => v.X);
        double depth = g.Vertices.Max(v => v.Z) - g.Vertices.Min(v => v.Z);
        int Cells(double length) => Math.Max(1, (int)Math.Round(length / dx));
        double dt = Courant * dx / (c * Math.Sqrt(3));
        var (minY, maxY) = RoomShape.Extent(g);
        return new FdtdGrid(dx, Cells(width), Cells(maxY - minY), Cells(depth), dt, minY);
    }
}

/// <param name="ApproximateGeometry">True when an angled wall becomes a staircase on the grid (spec §7.4).</param>
public sealed record WaveCost(
    double GridDx, long Cells, double MemoryMb, long Steps, double EstSeconds, double ValidUpToHz, bool ApproximateGeometry);

public sealed record GeometricCost(int Rays, long IsmImages, double EstSeconds);

/// <summary>Cost estimates (spec §7.6). Pure arithmetic: nothing is allocated or run.</summary>
public static class CostEstimator
{
    private const double BytesPerCell = 17; // p, vx, vy, vz as float32 + 1 byte mask

    public static WaveCost Wave(RoomGeometry g, SimulationSettings s, SolverThroughput throughput)
    {
        var grid = FdtdGrid.For(g, s.FdtdGridMaxHz);
        // The simulation runs a little longer than the IR, so the band filters see its end completely.
        var pulse = new Pulse(grid, s.FdtdGridMaxHz, Air.SpeedOfSound(g.Environment.TemperatureC));
        long steps = (long)Math.Ceiling((s.IrLengthS + BandRecorder.ExtraSeconds(pulse)) / grid.Dt);
        int sources = Math.Max(1, g.Sources.Count); // one FDTD run per source
        var prediction = throughput.WaveExecution?.Predict(grid);
        double seconds = (double)grid.Cells * steps * sources / (prediction?.Rate ?? throughput.CellUpdatesPerSecond);
        return new WaveCost(grid.Dx, grid.Cells, (prediction?.Metal == true ? WaveExecution.FieldBytes(grid) : grid.Cells * BytesPerCell) / 1e6, steps, seconds, grid.ValidUpToHz(s.FdtdGridMaxHz),
            RoomShape.IsStaircased(g));
    }

    public static GeometricCost Geometric(RoomGeometry g, RoomModel room, SimulationSettings s, SolverThroughput throughput)
    {
        int surfaces = room.Surfaces.Count;
        int sources = Math.Max(1, g.Sources.Count);

        // Image sources up to order N: S + S(S−1) + S(S−1)² + … (before visibility checks remove most of them).
        long images = 0, perOrder = surfaces;
        for (int order = 1; order <= s.IsmOrder; order++)
        {
            images += perOrder;
            perOrder *= surfaces - 1;
        }

        double c = Air.SpeedOfSound(g.Environment.TemperatureC);
        double meanFreePath = 4 * room.Volume / room.TotalSurfaceArea;
        double reflectionsPerRay = s.IrLengthS * c / meanFreePath;
        double seconds = sources * s.RayCount * reflectionsPerRay / throughput.RayReflectionsPerSecond;
        return new GeometricCost(s.RayCount, images * sources, seconds);
    }
}
