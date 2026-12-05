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
/// The room is a vertical prism, so a column of cells (fixed x, z) is completely inside or outside. Memory is laid out
/// [x][z][y]: the inner loop runs up one column, without any inside/outside tests, several cells at a time (SIMD).
/// </para>
/// <para>
/// Walls: u_n = ξ·p with ξ = ρc/Z. Velocities on wall faces stay 0 in memory; the flow into the wall is part of the
/// pressure update, using the average of the old and new pressure. That form can only remove energy.
/// </para>
/// </summary>
internal sealed class FdtdSimulation
{
    private readonly float[] _p, _ux, _uy, _uz;
    private readonly bool[] _inside;          // [x·nz + z]
    private readonly float[] _lateral;        // Σ ξ of the column's side walls
    private readonly float _floor, _ceiling;  // ξ of floor and ceiling
    private readonly float _lambda;
    private readonly int _first, _strideZ, _strideX;
    private readonly (int From, int To)[] _chunks; // x ranges, the units of parallel work
    private readonly int _threads;

    public FdtdGrid Grid { get; }
    public double OriginX { get; }
    public double OriginZ { get; }

    /// <param name="xi">Wall admittance ξ = ρc/Z per surface, in the order of <see cref="RoomModel.Surfaces"/>.</param>
    public FdtdSimulation(RoomGeometry g, RoomModel room, FdtdGrid grid, IReadOnlyList<double> xi)
    {
        Grid = grid;
        (OriginX, OriginZ) = (g.Vertices.Min(v => v.X), g.Vertices.Min(v => v.Z));
        _lambda = (float)(FdtdGrid.Courant / Math.Sqrt(3));
        var (nx, ny, nz) = (grid.Nx, grid.Ny, grid.Nz);

        // At least one unused element between columns: it stays 0 and acts as the closed face below the next column.
        _strideZ = (ny / 16 + 1) * 16;
        long needed = (long)_strideZ * nz * (nx + 2) + 32;
        if (needed > Array.MaxLength)
            throw new InvalidOperationException($"The wave grid is too large ({grid.Cells:N0} cells); lower the FDTD frequency.");
        int length = (int)needed;
        _strideX = _strideZ * nz;
        _first = _strideX + 16; // one empty plane in front, so x−1 and z−1 always exist
        (_p, _ux, _uy, _uz) = (new float[length], new float[length], new float[length], new float[length]);

        _inside = new bool[nx * nz];
        for (int x = 0; x < nx; x++)
            for (int z = 0; z < nz; z++)
                _inside[x * nz + z] = g.IsInside(OriginX + (x + 0.5) * grid.Dx, OriginZ + (z + 0.5) * grid.Dx);

        for (int s = 0; s < room.Surfaces.Count; s++)
        {
            if (room.Surfaces[s].Kind == SurfaceKind.Floor) _floor = (float)xi[s];
            if (room.Surfaces[s].Kind == SurfaceKind.Ceiling) _ceiling = (float)xi[s];
        }
        _lateral = LateralAdmittance(room, xi);

        _threads = SolverThreads.Count(nx);
        int chunks = Math.Min(nx, _threads * 4); // more chunks than threads: fast cores take more of them
        _chunks = Enumerable.Range(0, chunks).Select(i => ((int)((long)nx * i / chunks), (int)((long)nx * (i + 1) / chunks))).ToArray();
    }

    /// <summary>
    /// Σ ξ of the side walls touching each column. Every lateral boundary face (an inside column next to an outside one,
    /// which may be inside a room column, i.e. a hole) belongs to the nearest wall of any loop. An angled wall becomes a staircase with more faces than its length needs, so each
    /// wall's ξ is scaled by length / (faces · Δ): the staircase then absorbs like the real wall (spec §7.4).
    /// For an axis-aligned wall on the snap grid the factor is exactly 1.
    /// </summary>
    private float[] LateralAdmittance(RoomModel room, IReadOnlyList<double> xi)
    {
        var (nx, nz, dx) = (Grid.Nx, Grid.Nz, Grid.Dx);
        var walls = Enumerable.Range(0, room.Surfaces.Count).Where(s => room.Surfaces[s].Kind == SurfaceKind.Wall).ToArray();
        var ends = walls.Select(s => (A: new Vertex("", room.Surfaces[s].Polygon[0].X, room.Surfaces[s].Polygon[0].Z),
                                       B: new Vertex("", room.Surfaces[s].Polygon[1].X, room.Surfaces[s].Polygon[1].Z))).ToArray();

        // Pass 1: which wall owns each boundary face (column, side).
        var faces = new List<(int Column, int Wall)>();
        var counts = new int[walls.Length];
        (int Dx, int Dz)[] sides = [(1, 0), (-1, 0), (0, 1), (0, -1)];
        for (int x = 0; x < nx; x++)
            for (int z = 0; z < nz; z++)
            {
                if (!_inside[Column(x, z)]) continue;
                foreach (var (sx, sz) in sides)
                {
                    if (IsInside(x + sx, z + sz)) continue;
                    double fx = OriginX + (x + 0.5 + sx * 0.5) * dx, fz = OriginZ + (z + 0.5 + sz * 0.5) * dx;
                    int best = 0;
                    double bestDistance = double.PositiveInfinity;
                    for (int w = 0; w < walls.Length; w++)
                    {
                        double d = PolygonMath.DistanceToSegment(ends[w].A, ends[w].B, fx, fz);
                        if (d < bestDistance) (best, bestDistance) = (w, d);
                    }
                    faces.Add((Column(x, z), best));
                    counts[best]++;
                }
            }

        // Pass 2: add each face's scaled admittance to its column.
        var lateral = new float[nx * nz];
        var perFace = walls.Select((s, w) => counts[w] == 0 ? 0 : xi[s] * room.Surfaces[s].Area / room.Height / (counts[w] * dx)).ToArray();
        foreach (var (column, wall) in faces) lateral[column] += (float)perFace[wall];
        return lateral;
    }

    /// <summary>For tests: Σ over all lateral boundary faces of ξ · face width (Δ). Equals Σ ξ·length over the walls.</summary>
    internal double LateralAdmittanceLength => _lateral.Sum(v => (double)v) * Grid.Dx;

    public bool IsInside(int x, int z) => x >= 0 && z >= 0 && x < Grid.Nx && z < Grid.Nz && _inside[Column(x, z)];

    /// <summary>Index of a cell in the field arrays.</summary>
    public int Index(int x, int y, int z) => _first + x * _strideX + z * _strideZ + y;

    private int Column(int x, int z) => x * Grid.Nz + z;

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
            if (_inside[Column(x, z)]) Velocities(x, z);
    }

    /// <summary>Velocity and pressure together, column by column, while the data is still in the CPU cache.</summary>
    private void Update(int x, bool velocities)
    {
        for (int z = 0; z < Grid.Nz; z++)
        {
            if (!_inside[Column(x, z)]) continue;
            if (velocities) Velocities(x, z);
            Pressures(x, z);
        }
    }

    private void Velocities(int x, int z)
    {
        int at = Index(x, 0, z), ny = Grid.Ny;
        if (IsInside(x + 1, z)) Gradient(_ux, at, _strideX, ny);
        if (IsInside(x, z + 1)) Gradient(_uz, at, _strideZ, ny);
        Gradient(_uy, at, 1, ny - 1);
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
        int at = Index(x, 0, z), ny = Grid.Ny;
        float side = _lateral[Column(x, z)];
        float bottom = _p[at], top = _p[at + ny - 1];

        var (keep, flow) = Coefficients(side);
        ref float p = ref MemoryMarshal.GetReference(_p.AsSpan(at, ny));
        ref float x1 = ref MemoryMarshal.GetReference(_ux.AsSpan(at, ny));
        ref float x0 = ref MemoryMarshal.GetReference(_ux.AsSpan(at - _strideX, ny));
        ref float z1 = ref MemoryMarshal.GetReference(_uz.AsSpan(at, ny));
        ref float z0 = ref MemoryMarshal.GetReference(_uz.AsSpan(at - _strideZ, ny));
        ref float y1 = ref MemoryMarshal.GetReference(_uy.AsSpan(at, ny));
        ref float y0 = ref MemoryMarshal.GetReference(_uy.AsSpan(at - 1, ny));
        var keepV = new Vector<float>(keep);
        var flowV = new Vector<float>(flow);
        nuint i = 0, n = (nuint)ny, width = (nuint)Vector<float>.Count;
        for (; i + width <= n; i += width)
        {
            var outflow = Vector.LoadUnsafe(ref x1, i) - Vector.LoadUnsafe(ref x0, i)
                + (Vector.LoadUnsafe(ref z1, i) - Vector.LoadUnsafe(ref z0, i))
                + (Vector.LoadUnsafe(ref y1, i) - Vector.LoadUnsafe(ref y0, i));
            (keepV * Vector.LoadUnsafe(ref p, i) - flowV * outflow).StoreUnsafe(ref p, i);
        }
        for (int y = (int)i; y < ny; y++) _p[at + y] = keep * _p[at + y] - flow * Outflow(at + y);

        // The lowest and highest cell also touch floor and ceiling: redo them with their own coefficients.
        if (ny == 1) { End(0, bottom, side + _floor + _ceiling); return; }
        End(0, bottom, side + _floor);
        End(ny - 1, top, side + _ceiling);

        void End(int y, float old, float beta)
        {
            var (k, f) = Coefficients(beta);
            _p[at + y] = k * old - f * Outflow(at + y);
        }
    }

    private float Outflow(int i) => _ux[i] - _ux[i - _strideX] + (_uz[i] - _uz[i - _strideZ]) + (_uy[i] - _uy[i - 1]);

    private (float Keep, float Flow) Coefficients(float beta)
    {
        float half = _lambda * beta / 2;
        return ((1 - half) / (1 + half), _lambda / (1 + half));
    }
}
