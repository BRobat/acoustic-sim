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
                _inside[x * nz + z] = PolygonMath.Contains(g.Vertices, OriginX + (x + 0.5) * grid.Dx, OriginZ + (z + 0.5) * grid.Dx);

        _lateral = new float[nx * nz];
        for (int s = 0; s < room.Surfaces.Count; s++)
        {
            var surface = room.Surfaces[s];
            if (surface.Kind == SurfaceKind.Floor) { _floor = (float)xi[s]; continue; }
            if (surface.Kind == SurfaceKind.Ceiling) { _ceiling = (float)xi[s]; continue; }

            // Walk along the wall; the cell just inside it gets this wall's admittance.
            Vec3 a = surface.Polygon[0], along = (surface.Polygon[1] - a).Normalized();
            int cells = (int)Math.Round((surface.Polygon[1] - a).Length() / grid.Dx);
            for (int i = 0; i < cells; i++)
            {
                var q = a + along * ((i + 0.5) * grid.Dx) + surface.Normal * (grid.Dx / 2);
                _lateral[Column((int)Math.Floor((q.X - OriginX) / grid.Dx), (int)Math.Floor((q.Z - OriginZ) / grid.Dx))] += (float)xi[s];
            }
        }

        _threads = SolverThreads.Count(nx);
        int chunks = Math.Min(nx, _threads * 4); // more chunks than threads: fast cores take more of them
        _chunks = Enumerable.Range(0, chunks).Select(i => ((int)((long)nx * i / chunks), (int)((long)nx * (i + 1) / chunks))).ToArray();
    }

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
