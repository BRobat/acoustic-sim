using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Physics;
using Acoustics.Domain.Results;
using Acoustics.Solvers.Metrics;

namespace Acoustics.Solvers;

/// <summary>Parts of the result (spec §8.1) that both solvers build in the same way.</summary>
internal static class ResultBuilder
{
    /// <summary>Intensity (W/m²) → p² (Pa²). Calibration of spec §7.1: with ρc = 400, Lp = Lw + 10·log10(Q/4πr²) exactly.</summary>
    public const double RhoC = 400;

    public const double EchogramBinS = 0.001;
    private const long MaxHeatmapBytes = 512L * 1024 * 1024;

    public static RoomMetrics Room(RoomModel room, double[] air)
    {
        var eyring = ReverbFormulas.Eyring(room, air);
        return new RoomMetrics(room.Volume, room.TotalSurfaceArea, room.MeanAbsorption,
            ReverbFormulas.Sabine(room, air), eyring, ReverbFormulas.SchroederFrequency(eyring, room.Volume));
    }

    /// <summary>
    /// Heatmap cells inside the room (not inside a column): index in the full grid, and position. Each cell is
    /// <paramref name="height"/> above the floor under it; cells where that is not below the ceiling, or is inside a
    /// box, are left out.
    /// </summary>
    public static List<(int Cell, Vec3 Position)> CellsInside(RoomGeometry g, HeatmapGrid grid, double height)
    {
        var cells = new List<(int, Vec3)>();
        for (int k = 0; k < grid.Nz; k++)
            for (int i = 0; i < grid.Nx; i++)
            {
                double x = grid.X(i), z = grid.Z(k);
                if (!g.IsInside(x, z)) continue;
                double y = g.FloorY(x, z) + height;
                if (y < g.CeilingY(x, z) && y > g.AirFloorY(x, z)) cells.Add((k * grid.Nx + i, new Vec3(x, y, z)));
            }
        return cells;
    }

    /// <summary>Echograms for the cells. Large heatmaps get wider time bins (a whole number of ms) to limit the memory.</summary>
    public static EchogramBuffer CellBuffer(int cells, int nBins)
    {
        long bytes = (long)cells * Bands.Count * nBins * sizeof(float);
        int merge = (int)Math.Max(1, Math.Ceiling((double)bytes / MaxHeatmapBytes));
        return new EchogramBuffer(cells, (nBins + merge - 1) / merge, EchogramBinS * merge);
    }

    /// <summary>Energy that arrives at time t has travelled c·t through air: multiplies each bin by e^(−m·c·t).</summary>
    public static void ApplyAir(EchogramBuffer buffer, int detector, double[] air, double c, double scale = 1)
    {
        var e = buffer[detector];
        for (int b = 0; b < Bands.Count; b++)
        {
            double factor = scale * Math.Exp(-air[b] * c * buffer.BinSeconds / 2), step = Math.Exp(-air[b] * c * buffer.BinSeconds);
            for (int k = 0; k < buffer.Bins; k++, factor *= step) e[b * buffer.Bins + k] *= (float)factor;
        }
    }

    /// <summary>Computes the metrics of every cell and adds the grid blobs. <paramref name="finish"/> completes a cell's echogram and returns its onset.</summary>
    public static GridResult Heatmap(
        RoomGeometry g, HeatmapGrid grid, double height, List<(int Cell, Vec3 Position)> cells, EchogramBuffer buffer,
        Func<int, double?> finish, bool[] valid, List<OutputBlob> blobs, Action<double> progress, CancellationToken ct)
    {
        int size = checked((int)grid.Cells), done = 0;
        bool hasSti = valid.All(v => v);
        var mask = new byte[size];
        float[] spl = NaN(Bands.Count), t30 = NaN(Bands.Count), edt = NaN(Bands.Count), c80 = NaN(Bands.Count), d50 = NaN(Bands.Count), sti = NaN(1);
        var metrics = new EchogramMetrics(buffer.Bins, buffer.BinSeconds);

        // Each cell writes only its own array elements, so no locking is needed.
        SolverThreads.For(cells.Count, ct, i =>
        {
            int cell = cells[i].Cell;
            double? onset = finish(i);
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
            if (n % 64 == 0) progress((double)n / cells.Count);
        });

        blobs.Add(OutputBlob.UInt8("grid.mask", mask, grid.Nz, grid.Nx));
        foreach (var (name, data) in new[] { ("grid.spl", spl), ("grid.t30", t30), ("grid.edt", edt), ("grid.c80", c80), ("grid.d50", d50) })
            blobs.Add(OutputBlob.Float32(name, data, Bands.Count, grid.Nz, grid.Nx));
        if (hasSti) blobs.Add(OutputBlob.Float32("grid.sti", sti, grid.Nz, grid.Nx));
        return new GridResult(height, grid.SpacingM, grid.OriginX, grid.OriginZ, grid.Nx, grid.Nz, "grid.mask",
            new GridMetricBlobs("grid.spl", "grid.t30", "grid.edt", "grid.c80", "grid.d50"), hasSti ? "grid.sti" : null);

        float[] NaN(int bands) { var a = new float[bands * size]; Array.Fill(a, float.NaN); return a; }
        static float F(double? v) => v is { } d ? (float)d : float.NaN;
    }
}
