using System.Numerics;
using System.Runtime.CompilerServices;
using System.Runtime.ExceptionServices;
using System.Runtime.InteropServices;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Solvers.Estimation;

namespace Acoustics.Solvers.Wave;

/// <summary>
/// The FDTD kernel (spec §7.4): pressure at cell centres, velocity on the faces between cells, stepped in turn.
/// <para>
/// Velocities are stored as u = ρc·v, so ρ and c drop out and one number is left: λ = c·Δt/Δ.
/// Memory is laid out [x][z][y]. Each column of cells (fixed x, z) is air in one or more segments, from its floor cell
/// up to its ceiling cell, interrupted by boxes that float or stand on others (<see cref="Segments"/>, half-open). The
/// inner loop runs up one segment, without any inside/outside tests, several cells at a time (SIMD). Cells outside the
/// segments stay 0 and are never read as air.
/// </para>
/// <para>
/// Boundaries: u_n = ξ·p with ξ = ρc/Z. Velocities on boundary faces stay 0 in memory; the flow into the boundary is
/// part of the pressure update, using the average of the old and new pressure. That form can only remove energy.
/// Every boundary face (side, floor or ceiling of an air cell) belongs to the nearest surface. A surface that the grid
/// follows as a staircase (angled wall, slope) has more face area than it really has, so each surface's ξ is scaled
/// by area / (faces · Δ²): the staircase then absorbs like the real surface. For a surface on cell faces the factor is 1.
/// </para>
/// </summary>
internal class FdtdLayout
{
    protected readonly int[] _lo, _hi;           // [x·nz + z]: the lowest and highest air cell + 1 (gaps possible)
    // The air segments of a column: _segFirst[c] … _segFirst[c + 1], each _segLo ≤ y < _segHi, bottom to top.
    protected readonly int[] _segFirst, _segLo, _segHi;
    protected readonly int[] _floor;             // [x·nz + z]: the floor's cell (lo, unless a box stands there)
    // The pressure update of a column in runs of cells with the same boundary admittance: runs _runFirst[c] … _runFirst[c + 1].
    protected readonly int[] _runFirst, _runY0, _runY1;
    protected readonly float[] _runKeep, _runFlow;
    protected readonly float _lambda;
    protected readonly int _first, _strideZ, _strideX;

    public FdtdGrid Grid { get; }
    public double OriginX { get; }
    public double OriginY => Grid.OriginY;
    public double OriginZ { get; }

    /// <summary>For tests: Σ over all boundary faces of β · face area (Δ²). Equals Σ ξ·area over the surfaces that got faces.</summary>
    internal double BoundaryAdmittanceArea { get; }

    /// <summary>For tests: how many boundary faces each surface got.</summary>
    internal IReadOnlyList<int> FacesPerSurface { get; }

    public static long FieldLength(FdtdGrid g) => (g.Ny / 16L + 1) * 16 * g.Nz * (g.Nx + 2L) + 32;

    /// <param name="xi">Wall admittance ξ = ρc/Z per surface, in the order of <see cref="RoomModel.Surfaces"/>.</param>
    public FdtdLayout(RoomGeometry g, RoomModel room, FdtdGrid grid, IReadOnlyList<double> xi)
    {
        Grid = grid;
        (OriginX, OriginZ) = (g.Vertices.Min(v => v.X), g.Vertices.Min(v => v.Z));
        _lambda = (float)(FdtdGrid.Courant / Math.Sqrt(3));
        var (nx, ny, nz) = (grid.Nx, grid.Ny, grid.Nz);

        // At least one unused element between columns: it stays 0 and acts as the closed face below the next column.
        _strideZ = (ny / 16 + 1) * 16;
        long needed = FieldLength(grid);
        if (needed > Array.MaxLength)
            throw new InvalidOperationException($"The wave grid is too large ({grid.Cells:N0} cells); lower the FDTD frequency.");
        Length = (int)needed;
        _strideX = _strideZ * nz;
        _first = _strideX + 16; // one empty plane in front, so x−1 and z−1 always exist

        // A cell is air when its centre is inside the plan, between the floor and the ceiling above that point, and
        // not inside a box.
        (_lo, _hi, _floor) = (new int[nx * nz], new int[nx * nz], new int[nx * nz]);
        _segFirst = new int[nx * nz + 1];
        var (segLo, segHi) = (new List<int>(), new List<int>());
        int Cell(double y) => (int)Math.Floor((y - OriginY) / grid.Dx + 0.5 + 1e-9);
        int Top(double y) => (int)Math.Floor((y - OriginY) / grid.Dx + 0.5 - 1e-9);
        for (int x = 0; x < nx; x++)
            for (int z = 0; z < nz; z++)
            {
                int c = Column(x, z);
                _segFirst[c] = segLo.Count;
                double cx = OriginX + (x + 0.5) * grid.Dx, cz = OriginZ + (z + 0.5) * grid.Dx;
                if (!g.IsInside(cx, cz)) continue;
                _floor[c] = Math.Max(0, Cell(g.FloorY(cx, cz)));
                foreach (var (low, high) in g.AirIntervals(cx, cz))
                {
                    int lo = Math.Max(0, Cell(low)), hi = Math.Min(ny, Top(high));
                    if (hi <= lo) continue;
                    int n = segLo.Count;
                    if (n > _segFirst[c] && lo <= segHi[n - 1]) segHi[n - 1] = Math.Max(segHi[n - 1], hi); // a box thinner than a cell
                    else { segLo.Add(lo); segHi.Add(hi); }
                }
                if (segLo.Count > _segFirst[c]) (_lo[c], _hi[c]) = (segLo[_segFirst[c]], segHi[^1]);
            }
        _segFirst[nx * nz] = segLo.Count;
        (_segLo, _segHi) = (segLo.ToArray(), segHi.ToArray());

        (_runFirst, _runY0, _runY1, _runKeep, _runFlow, double area, int[] counts) = Boundaries(room, xi);
        (BoundaryAdmittanceArea, FacesPerSurface) = (area, counts);
    }

    /// <summary>
    /// Finds every boundary face, gives it to the nearest surface, scales each surface's ξ to its true area, and
    /// turns the per-cell sums into runs of equal coefficients per column.
    /// </summary>
    private (int[] First, int[] Y0, int[] Y1, float[] Keep, float[] Flow, double Area, int[] Counts) Boundaries(RoomModel room, IReadOnlyList<double> xi)
    {
        var (nx, nz, dx) = (Grid.Nx, Grid.Nz, Grid.Dx);
        var surfaces = room.Surfaces;

        // Pass 1: the faces of every column, in column order, with their surface.
        var faces = new List<(int Column, int Y, int Surface)>();
        var counts = new int[surfaces.Count];
        (int Dx, int Dz)[] sides = [(1, 0), (-1, 0), (0, 1), (0, -1)];
        void Face(int column, int y, double fx, double fy, double fz)
        {
            var point = new Vec3(fx, fy, fz);
            int best = 0;
            double bestDistance = double.PositiveInfinity;
            for (int s = 0; s < surfaces.Count; s++)
            {
                var surface = surfaces[s];
                double plane = Math.Abs((point - surface.Polygon[0]).Dot(surface.Normal));
                if (plane >= bestDistance) continue; // the plane is a lower bound for the polygon
                double d = Polygon3.Distance(surface.Polygon, surface.Holes, surface.Normal, point);
                if (d < bestDistance) (best, bestDistance) = (s, d);
            }
            faces.Add((column, y, best));
            counts[best]++;
        }
        for (int x = 0; x < nx; x++)
            for (int z = 0; z < nz; z++)
            {
                int c = Column(x, z);
                double cx = OriginX + (x + 0.5) * dx, cz = OriginZ + (z + 0.5) * dx;
                for (int s = _segFirst[c]; s < _segFirst[c + 1]; s++)
                {
                    int lo = _segLo[s], hi = _segHi[s];
                    Face(c, lo, cx, OriginY + lo * dx, cz);
                    Face(c, hi - 1, cx, OriginY + hi * dx, cz);
                    foreach (var (sx, sz) in sides)
                        for (int y = lo; y < hi; y++)
                            if (!IsAir(x + sx, y, z + sz))
                                Face(c, y, cx + sx * dx / 2, OriginY + (y + 0.5) * dx, cz + sz * dx / 2);
                }
            }

        // Pass 2: per column, add up each cell's faces and cut the column into runs of equal β.
        var perFace = surfaces.Select((s, i) => counts[i] == 0 ? 0 : xi[i] * s.Area / (counts[i] * dx * dx)).ToArray();
        double total = faces.Sum(f => perFace[f.Surface]) * dx * dx;
        var first = new int[nx * nz + 1];
        var (y0s, y1s, keeps, flows) = (new List<int>(), new List<int>(), new List<float>(), new List<float>());
        var beta = new double[Grid.Ny];
        int next = 0;
        for (int c = 0; c < nx * nz; c++)
        {
            first[c] = y0s.Count;
            if (_hi[c] <= _lo[c]) continue;
            Array.Clear(beta, _lo[c], _hi[c] - _lo[c]);
            for (; next < faces.Count && faces[next].Column == c; next++) beta[faces[next].Y] += perFace[faces[next].Surface];
            for (int s = _segFirst[c]; s < _segFirst[c + 1]; s++)
                for (int y = _segLo[s], hi = _segHi[s]; y < hi;)
                {
                    int end = y + 1;
                    while (end < hi && beta[end] == beta[y]) end++;
                    var (k, f) = Coefficients((float)beta[y]);
                    y0s.Add(y); y1s.Add(end); keeps.Add(k); flows.Add(f);
                    y = end;
                }
        }
        first[nx * nz] = y0s.Count;
        return (first, y0s.ToArray(), y1s.ToArray(), keeps.ToArray(), flows.ToArray(), total, counts);
    }

    /// <summary>
    /// The lowest air cell and the highest + 1 of column (x, z); (0, 0) outside the room or the grid. Boxes can leave
    /// gaps in between: see <see cref="Segments"/>.
    /// </summary>
    public (int Lo, int Hi) Range(int x, int z) =>
        x >= 0 && z >= 0 && x < Grid.Nx && z < Grid.Nz ? (_lo[Column(x, z)], _hi[Column(x, z)]) : (0, 0);

    public int Lo(int x, int z) => Range(x, z).Lo;

    /// <summary>The floor's cell under column (x, z): below <see cref="Lo"/> where a box stands on it.</summary>
    public int FloorCell(int x, int z) => x >= 0 && z >= 0 && x < Grid.Nx && z < Grid.Nz ? _floor[Column(x, z)] : 0;
    public int Hi(int x, int z) => Range(x, z).Hi;

    /// <summary>Is column (x, z) inside the room (at least one air cell)?</summary>
    public bool IsInside(int x, int z) { var (lo, hi) = Range(x, z); return hi > lo; }

    /// <summary>Is cell (x, y, z) air?</summary>
    public bool IsAir(int x, int y, int z)
    {
        if (x < 0 || z < 0 || x >= Grid.Nx || z >= Grid.Nz) return false;
        int c = Column(x, z);
        for (int s = _segFirst[c]; s < _segFirst[c + 1]; s++)
            if (y >= _segLo[s] && y < _segHi[s]) return true;
        return false;
    }

    /// <summary>The air segments of column (x, z), bottom to top, each lo ≤ y &lt; hi; none outside the room or the grid.</summary>
    public IEnumerable<(int Lo, int Hi)> Segments(int x, int z)
    {
        if (x < 0 || z < 0 || x >= Grid.Nx || z >= Grid.Nz) yield break;
        int c = Column(x, z);
        for (int s = _segFirst[c]; s < _segFirst[c + 1]; s++) yield return (_segLo[s], _segHi[s]);
    }

    /// <summary>Index of a cell in the field arrays.</summary>
    public int Index(int x, int y, int z) => _first + x * _strideX + z * _strideZ + y;

    protected int Column(int x, int z) => x * Grid.Nz + z;

    public int Length { get; }
    public int First => _first;
    public int StrideX => _strideX;
    public int StrideZ => _strideZ;
    public float Lambda => _lambda;

    public void FillCoefficients(Span<(float Keep, float Flow)> coefficients)
    {
        for (int c = 0; c < _runFirst.Length - 1; c++)
            for (int r = _runFirst[c]; r < _runFirst[c + 1]; r++)
                coefficients.Slice(_first + c * _strideZ + _runY0[r], _runY1[r] - _runY0[r])
                    .Fill((_runKeep[r], _runFlow[r]));
    }

    private (float Keep, float Flow) Coefficients(float beta)
    {
        float half = _lambda * beta / 2;
        return ((1 - half) / (1 + half), _lambda / (1 + half));
    }
}

internal sealed class FdtdSimulation : FdtdLayout, IFdtdKernel
{
    private readonly float[] _p, _ux, _uy, _uz;
    private readonly (int From, int To)[] _chunks; // x ranges, the units of parallel work
    private readonly int _threads;
    private bool _used;

    public FdtdSimulation(RoomGeometry g, RoomModel room, FdtdGrid grid, IReadOnlyList<double> xi)
        : base(g, room, grid, xi)
    {
        (_p, _ux, _uy, _uz) = (new float[Length], new float[Length], new float[Length], new float[Length]);
        int nx = grid.Nx;
        _threads = SolverThreads.Count(nx);
        int chunks = Math.Min(nx, _threads * 4); // more chunks than threads: fast cores take more of them
        _chunks = Enumerable.Range(0, chunks).Select(i => ((int)((long)nx * i / chunks), (int)((long)nx * (i + 1) / chunks))).ToArray();
    }

    public FdtdLayout Layout => this;
    public void Dispose() { }

    public void Simulate(WaveRecording recording, CancellationToken ct)
    {
        if (_used)
        {
            Array.Clear(_p);
            Array.Clear(_ux);
            Array.Clear(_uy);
            Array.Clear(_uz);
        }
        _used = true;
        var source = recording.Source;
        Run(recording.Steps, n => source.Before(this, n), n =>
        {
            source.After(this, n);
            recording.Record(n, this);
        }, ct);
    }

    internal Span<float> Field(int index) => index switch
    {
        0 => _p, 1 => _ux, 2 => _uy, 3 => _uz,
        _ => throw new ArgumentOutOfRangeException(nameof(index))
    };

    public ReadOnlySpan<float> Pressure => _p;
    public void AddPressure(int index, float value) => _p[index] += value;

    /// <summary>Adds to a velocity face. <paramref name="axis"/>: 0 = x, 1 = y, 2 = z; the face lies after the cell.</summary>
    public void AddVelocity(int axis, int index, float value) => (axis == 0 ? _ux : axis == 1 ? _uy : _uz)[index] += value;

    public float Velocity(int axis, int index) => (axis == 0 ? _ux : axis == 1 ? _uy : _uz)[index];

    /// <summary>
    /// Runs <paramref name="steps"/> time steps. <paramref name="before"/>(n) and <paramref name="after"/>(n) are called by one
    /// thread while the others wait, so they may touch the fields (sources, receivers).
    /// </summary>
    public void Run(int steps, Action<int> before, Action<int> after, CancellationToken ct)
    {
        if (steps <= 0) return;
        int step = 0, phase = 0, next = -1;
        bool stop = false;
        before(0);

        // The barrier makes all threads wait for the slowest one, then runs this action once.
        using var barrier = new Barrier(_threads, _ =>
        {
            next = -1;
            if (phase == 0) { phase = 1; return; }
            phase = 0;
            after(step);
            step++;
            stop = step == steps || ct.IsCancellationRequested;
            if (!stop) before(step);
        });

        try
        {
            SolverThreads.Run(_threads, () =>
            {
                while (!stop)
                {
                    // Phase 0: velocities on the last plane of each chunk, which need the next chunk's old pressures.
                    for (int i; (i = Interlocked.Increment(ref next)) < _chunks.Length;) Velocities(_chunks[i].To - 1);
                    barrier.SignalAndWait();
                    // Phase 1: everything else. Chunks no longer depend on each other.
                    for (int i; (i = Interlocked.Increment(ref next)) < _chunks.Length;)
                        for (int x = _chunks[i].From; x < _chunks[i].To; x++) Update(x, velocities: x < _chunks[i].To - 1);
                    barrier.SignalAndWait();
                }
            });
        }
        catch (BarrierPostPhaseException e) when (e.InnerException is not null)
        {
            ExceptionDispatchInfo.Throw(e.InnerException); // show the real error, not the wrapper
        }
        ct.ThrowIfCancellationRequested();
    }

    private void Velocities(int x)
    {
        for (int z = 0; z < Grid.Nz; z++)
            if (_hi[Column(x, z)] > _lo[Column(x, z)]) Velocities(x, z);
    }

    /// <summary>Velocity and pressure together, column by column, while the data is still in the CPU cache.</summary>
    private void Update(int x, bool velocities)
    {
        for (int z = 0; z < Grid.Nz; z++)
        {
            if (_hi[Column(x, z)] <= _lo[Column(x, z)]) continue;
            if (velocities) Velocities(x, z);
            Pressures(x, z);
        }
    }

    /// <summary>
    /// The faces after each air cell: up each segment (not its top one, which is a ceiling or a box), and towards x + 1
    /// and z + 1 only where the neighbour's cell is air too. Any other face is a boundary and stays 0.
    /// </summary>
    private void Velocities(int x, int z)
    {
        int c = Column(x, z), end = _segFirst[c + 1];
        if (x + 1 < Grid.Nx) Across(_ux, x, z, c, Column(x + 1, z), _strideX);
        if (z + 1 < Grid.Nz) Across(_uz, x, z, c, Column(x, z + 1), _strideZ);
        for (int s = _segFirst[c]; s < end; s++)
            if (_segHi[s] - _segLo[s] > 1) Gradient(_uy, Index(x, _segLo[s], z), 1, _segHi[s] - _segLo[s] - 1);
    }

    /// <summary>The faces towards a neighbouring column, where a segment of each overlaps.</summary>
    private void Across(float[] velocity, int x, int z, int c, int n, int offset)
    {
        int s = _segFirst[c], sEnd = _segFirst[c + 1], t = _segFirst[n], tEnd = _segFirst[n + 1];
        while (s < sEnd && t < tEnd)
        {
            int a = Math.Max(_segLo[s], _segLo[t]), b = Math.Min(_segHi[s], _segHi[t]);
            if (b > a) Gradient(velocity, Index(x, a, z), offset, b - a);
            if (_segHi[s] < _segHi[t]) s++; else t++;
        }
    }

    /// <summary>u[i] −= λ·(p[i + offset] − p[i])</summary>
    private void Gradient(float[] velocity, int at, int offset, int count)
    {
        // Safe bounds: one slice check per column, then raw vector loads without a check per element.
        ref float u = ref MemoryMarshal.GetReference(velocity.AsSpan(at, count));
        ref float p = ref MemoryMarshal.GetReference(_p.AsSpan(at, count));
        ref float q = ref MemoryMarshal.GetReference(_p.AsSpan(at + offset, count));
        var lambda = new Vector<float>(_lambda);
        nuint i = 0, n = (nuint)count, width = (nuint)Vector<float>.Count;
        for (; i + width <= n; i += width)
            (Vector.LoadUnsafe(ref u, i) - lambda * (Vector.LoadUnsafe(ref q, i) - Vector.LoadUnsafe(ref p, i))).StoreUnsafe(ref u, i);
        for (; i < n; i++)
            Unsafe.Add(ref u, i) -= _lambda
                * (Unsafe.Add(ref q, i) - Unsafe.Add(ref p, i));
    }

    private void Pressures(int x, int z)
    {
        int c = Column(x, z);
        for (int r = _runFirst[c]; r < _runFirst[c + 1]; r++)
            Pressures(Index(x, _runY0[r], z), _runY1[r] - _runY0[r], _runKeep[r], _runFlow[r]);
    }

    /// <summary>p = keep·p − flow·(outflow through the six faces), for <paramref name="count"/> cells up from <paramref name="at"/>.</summary>
    private void Pressures(int at, int count, float keep, float flow)
    {
        ref float p = ref MemoryMarshal.GetReference(_p.AsSpan(at, count));
        ref float x1 = ref MemoryMarshal.GetReference(_ux.AsSpan(at, count));
        ref float x0 = ref MemoryMarshal.GetReference(_ux.AsSpan(at - _strideX, count));
        ref float z1 = ref MemoryMarshal.GetReference(_uz.AsSpan(at, count));
        ref float z0 = ref MemoryMarshal.GetReference(_uz.AsSpan(at - _strideZ, count));
        ref float y1 = ref MemoryMarshal.GetReference(_uy.AsSpan(at, count));
        ref float y0 = ref MemoryMarshal.GetReference(_uy.AsSpan(at - 1, count));
        var keepV = new Vector<float>(keep);
        var flowV = new Vector<float>(flow);
        nuint i = 0, n = (nuint)count, width = (nuint)Vector<float>.Count;
        for (; i + width <= n; i += width)
        {
            var outflow = Vector.LoadUnsafe(ref x1, i) - Vector.LoadUnsafe(ref x0, i)
                + (Vector.LoadUnsafe(ref z1, i) - Vector.LoadUnsafe(ref z0, i))
                + (Vector.LoadUnsafe(ref y1, i) - Vector.LoadUnsafe(ref y0, i));
            (keepV * Vector.LoadUnsafe(ref p, i) - flowV * outflow).StoreUnsafe(ref p, i);
        }
        for (int k = at + (int)i; k < at + count; k++) _p[k] = keep * _p[k] - flow * Outflow(k);
    }

    private float Outflow(int i) => _ux[i] - _ux[i - _strideX] + (_uz[i] - _uz[i - _strideZ]) + (_uy[i] - _uy[i - 1]);

}
