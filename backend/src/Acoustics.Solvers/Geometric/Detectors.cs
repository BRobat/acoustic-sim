using System.Numerics;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;

namespace Acoustics.Solvers.Geometric;

/// <summary>
/// Band echograms of many detectors, shared by all threads. One buffer per thread would need tens of GB for a large
/// heatmap, so deposits take a lock chosen by detector index instead; two threads rarely want the same one.
/// </summary>
internal sealed class EchogramBuffer
{
    private readonly float[][] _data; // [detector][band · bins + bin]
    private readonly Lock[] _locks = Enumerable.Range(0, 256).Select(_ => new Lock()).ToArray();

    public int Bins { get; }
    public double BinSeconds { get; }

    public EchogramBuffer(int detectors, int bins, double binSeconds)
    {
        (Bins, BinSeconds) = (bins, binSeconds);
        _data = new float[detectors][];
        for (int i = 0; i < detectors; i++) _data[i] = new float[Bands.Count * bins];
    }

    public float[] this[int detector] => _data[detector];

    public void Add(int detector, double seconds, ReadOnlySpan<float> energy, float factor)
    {
        int bin = (int)(seconds / BinSeconds);
        if (bin >= Bins) return;
        var data = _data[detector];
        lock (_locks[detector & 255])
            for (int b = 0; b < Bands.Count; b++) data[b * Bins + bin] += energy[b] * factor;
    }
}

/// <summary>
/// A sphere that counts ray energy. <see cref="InverseVolume"/> uses only the part of the sphere inside the room.
/// </summary>
internal readonly record struct Detector(Vector3 Centre, float Radius, float InverseVolume)
{
    private const double MinRadius = 0.1;

    /// <summary>
    /// The sphere shrinks near surfaces so that it stays inside the room. Below 0.1 m too few rays would hit it, so
    /// then it may stick out, and the volume outside the room is measured on a fine point grid and left out.
    /// </summary>
    public static Detector Create(RoomGeometry g, Vec3 centre, double maxRadius)
    {
        double nearest = Math.Min(centre.Y, g.Height - centre.Y);
        for (int i = 0; i < g.Vertices.Count; i++)
            nearest = Math.Min(nearest, PolygonMath.DistanceToSegment(g.Vertices[i], g.Vertices[(i + 1) % g.Vertices.Count], centre.X, centre.Z));
        double r = Math.Clamp(nearest, Math.Min(MinRadius, maxRadius), maxRadius);
        double fraction = nearest >= r ? 1 : FractionInside(g, centre, r);
        return new Detector(WallBvh.V(centre), (float)r, (float)(1 / (4.0 / 3 * Math.PI * r * r * r * fraction)));
    }

    private static double FractionInside(RoomGeometry g, Vec3 c, double r)
    {
        const int n = 16;
        int total = 0, inside = 0;
        for (int i = 0; i < n; i++)
            for (int j = 0; j < n; j++)
                for (int k = 0; k < n; k++)
                {
                    double x = (2 * (i + 0.5) / n - 1) * r, y = (2 * (j + 0.5) / n - 1) * r, z = (2 * (k + 0.5) / n - 1) * r;
                    if (x * x + y * y + z * z > r * r) continue;
                    total++;
                    if (c.Y + y >= 0 && c.Y + y <= g.Height && PolygonMath.Contains(g.Vertices, c.X + x, c.Z + z)) inside++;
                }
        return Math.Max(inside, 1) / (double)total;
    }

    /// <summary>Length of the segment p → p + d·length inside the sphere, and the distance to the closest point.</summary>
    public float Chord(Vector3 p, Vector3 d, float length, out float at)
    {
        var to = Centre - p;
        at = Vector3.Dot(to, d);
        float missSq = to.LengthSquared() - at * at, rSq = Radius * Radius;
        if (missSq >= rSq) return 0;
        float half = MathF.Sqrt(rSq - missSq);
        float chord = Math.Min(at + half, length) - Math.Max(at - half, 0);
        at = Math.Clamp(at, 0, length);
        return Math.Max(chord, 0);
    }
}

/// <summary>
/// The heatmap cells as detectors. A cell's sphere never leaves its own grid square (radius ≤ spacing/2), so it is
/// enough to walk the squares the ray crosses while it is at the height of the spheres.
/// </summary>
internal sealed class CellDetectors
{
    private const double MaxRadius = 0.3;

    private readonly HeatmapGrid _grid;
    private readonly int[] _index; // grid cell → detector, −1 outside the room
    private readonly Detector[] _detectors;
    private readonly float _x0, _z0, _spacing, _yMin, _yMax;

    /// <summary>Positions of the cells inside the room, with their index in the full grid.</summary>
    public IReadOnlyList<(int Cell, Vec3 Position)> Cells { get; }

    public CellDetectors(RoomGeometry g, HeatmapGrid grid, double height)
    {
        _grid = grid;
        _index = new int[checked((int)grid.Cells)];
        Array.Fill(_index, -1);
        var cells = new List<(int, Vec3)>();
        for (int k = 0; k < grid.Nz; k++)
            for (int i = 0; i < grid.Nx; i++)
            {
                if (!PolygonMath.Contains(g.Vertices, grid.X(i), grid.Z(k))) continue;
                _index[k * grid.Nx + i] = cells.Count;
                cells.Add((k * grid.Nx + i, new Vec3(grid.X(i), height, grid.Z(k))));
            }
        Cells = cells;

        double radius = Math.Min(grid.SpacingM / 2, MaxRadius);
        _detectors = cells.Select(c => Detector.Create(g, c.Item2, radius)).ToArray();
        (_yMin, _yMax) = ((float)(height - radius), (float)(height + radius));
        _spacing = (float)grid.SpacingM;
        (_x0, _z0) = ((float)(grid.OriginX - grid.SpacingM / 2), (float)(grid.OriginZ - grid.SpacingM / 2));
    }

    public void Deposit(EchogramBuffer buffer, Vector3 p, Vector3 d, float length, double travelled, double c, ReadOnlySpan<float> energy)
    {
        // Clip the segment to the slab of the spheres and to the grid's rectangle.
        float from = 0, to = length;
        if (!Clip(p.Y, d.Y, _yMin, _yMax, ref from, ref to)
            || !Clip(p.X, d.X, _x0, _x0 + _grid.Nx * _spacing, ref from, ref to)
            || !Clip(p.Z, d.Z, _z0, _z0 + _grid.Nz * _spacing, ref from, ref to)) return;

        // Walk from square to square (Amanatides–Woo): always cross the nearest square border next.
        float x = (p.X + d.X * from - _x0) / _spacing, z = (p.Z + d.Z * from - _z0) / _spacing;
        int i = Math.Clamp((int)x, 0, _grid.Nx - 1), k = Math.Clamp((int)z, 0, _grid.Nz - 1);
        int stepX = d.X > 0 ? 1 : -1, stepZ = d.Z > 0 ? 1 : -1;
        float deltaX = d.X == 0 ? float.PositiveInfinity : _spacing / Math.Abs(d.X);
        float deltaZ = d.Z == 0 ? float.PositiveInfinity : _spacing / Math.Abs(d.Z);
        float nextX = d.X == 0 ? float.PositiveInfinity : from + (d.X > 0 ? i + 1 - x : x - i) * deltaX;
        float nextZ = d.Z == 0 ? float.PositiveInfinity : from + (d.Z > 0 ? k + 1 - z : z - k) * deltaZ;

        while (true)
        {
            int detector = _index[k * _grid.Nx + i];
            if (detector >= 0)
            {
                ref readonly var s = ref _detectors[detector];
                float chord = s.Chord(p, d, length, out float at);
                if (chord > 0) buffer.Add(detector, (travelled + at) / c, energy, chord * s.InverseVolume);
            }
            if (Math.Min(nextX, nextZ) > to) return;
            if (nextX < nextZ) { i += stepX; nextX += deltaX; } else { k += stepZ; nextZ += deltaZ; }
            if (i < 0 || i >= _grid.Nx || k < 0 || k >= _grid.Nz) return;
        }
    }

    private static bool Clip(float p, float d, float min, float max, ref float from, ref float to)
    {
        if (d == 0) return p >= min && p <= max;
        float a = (min - p) / d, b = (max - p) / d;
        from = Math.Max(from, Math.Min(a, b));
        to = Math.Min(to, Math.Max(a, b));
        return from <= to;
    }
}
