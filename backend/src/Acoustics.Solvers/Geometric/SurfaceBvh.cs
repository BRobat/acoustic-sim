using System.Numerics;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;

namespace Acoustics.Solvers.Geometric;

/// <summary>
/// Finds the first surface a ray hits. Every surface (walls, floor and ceiling panels, risers) is a flat polygon,
/// possibly with holes, kept in a BVH (a tree of bounding boxes: if the ray misses a box, everything inside is
/// skipped). Only surfaces facing the ray count, so a ray can't hit the surface it just left.
/// </summary>
internal sealed class SurfaceBvh
{
    private const float Tolerance = 1e-3f;      // catches rays that rounding put slightly behind a surface near a corner
    private const float EdgeTolerance = 1e-4f;  // a hit this close outside a polygon still counts: no leaks at seams

    /// <summary>
    /// A surface's plane (normal, offset), its 2D projection axes, and its rings (outer loop then holes) as
    /// projected points in <see cref="_u"/>/<see cref="_v"/> from <see cref="RingFirst"/> for <see cref="RingCount"/> rings.
    /// </summary>
    private readonly record struct Face(Vector3 Normal, float Offset, int U, int V, int RingFirst, int RingCount, int Surface, Vector3 Min, Vector3 Max);
    private readonly record struct Node(Vector3 Min, Vector3 Max, int Left, int Right, int First, int Count);

    private readonly Face[] _faces;
    private readonly List<Node> _nodes = [];
    private readonly List<int> _ringStart = [], _ringLength = [];
    private readonly List<float> _u = [], _v = [];

    public SurfaceBvh(RoomModel room)
    {
        _faces = room.Surfaces.Select((s, i) =>
        {
            var normal = V(s.Normal);
            var (u, v) = Polygon3.Axes(s.Normal);
            int first = _ringStart.Count;
            foreach (var ring in s.Holes.Prepend(s.Polygon))
            {
                _ringStart.Add(_u.Count);
                _ringLength.Add(ring.Count);
                foreach (var p in ring)
                {
                    _u.Add((float)Polygon3.Pick(p, u));
                    _v.Add((float)Polygon3.Pick(p, v));
                }
            }
            var min = new Vector3(float.PositiveInfinity);
            var max = new Vector3(float.NegativeInfinity);
            foreach (var p in s.Polygon)
            {
                min = Vector3.Min(min, V(p));
                max = Vector3.Max(max, V(p));
            }
            return new Face(normal, (float)s.Polygon[0].Dot(s.Normal), u, v, first, s.Holes.Count + 1, i, min, max);
        }).ToArray();
        Build(0, _faces.Length);
    }

    public static Vector3 V(Vec3 v) => new((float)v.X, (float)v.Y, (float)v.Z);

    private int Build(int first, int count)
    {
        var min = new Vector3(float.PositiveInfinity);
        var max = new Vector3(float.NegativeInfinity);
        for (int i = first; i < first + count; i++)
        {
            min = Vector3.Min(min, _faces[i].Min);
            max = Vector3.Max(max, _faces[i].Max);
        }
        min -= new Vector3(2 * Tolerance);
        max += new Vector3(2 * Tolerance);

        int index = _nodes.Count;
        _nodes.Add(default);
        if (count <= 2)
        {
            _nodes[index] = new Node(min, max, -1, -1, first, count);
            return index;
        }

        var size = max - min;
        int axis = size.X >= size.Y && size.X >= size.Z ? 0 : size.Y >= size.Z ? 1 : 2;
        Array.Sort(_faces, first, count, Comparer<Face>.Create((p, q) => Centre(p, axis).CompareTo(Centre(q, axis))));
        int half = count / 2;
        int left = Build(first, half), right = Build(first + half, count - half);
        _nodes[index] = new Node(min, max, left, right, 0, 0);
        return index;
    }

    private static float Centre(Face f, int axis) => axis switch
    {
        0 => f.Min.X + f.Max.X,
        1 => f.Min.Y + f.Max.Y,
        _ => f.Min.Z + f.Max.Z,
    };

    /// <summary>Surface index and distance of the first hit; -1 if the ray escaped (rounding; practically never).</summary>
    public int Hit(Vector3 p, Vector3 d, out float distance)
    {
        distance = float.PositiveInfinity;
        int surface = -1;

        // Division by zero gives ±infinity, which the box test below handles; tiny values avoid 0·∞ = NaN.
        var inv = new Vector3(1 / NonZero(d.X), 1 / NonZero(d.Y), 1 / NonZero(d.Z));
        Span<int> stack = stackalloc int[64];
        int top = 0;
        stack[top++] = 0;
        while (top > 0)
        {
            var node = _nodes[stack[--top]];
            Vector3 t1 = (node.Min - p) * inv, t2 = (node.Max - p) * inv;
            Vector3 near = Vector3.Min(t1, t2), far = Vector3.Max(t1, t2);
            float enter = Math.Max(near.X, Math.Max(near.Y, near.Z)), exit = Math.Min(far.X, Math.Min(far.Y, far.Z));
            if (exit < Math.Max(enter, -Tolerance) || enter > distance) continue;

            if (node.Left >= 0)
            {
                stack[top++] = node.Left;
                stack[top++] = node.Right;
                continue;
            }
            for (int i = node.First; i < node.First + node.Count; i++)
            {
                ref readonly var f = ref _faces[i];
                float facing = Vector3.Dot(d, f.Normal);
                if (facing >= 0) continue;
                float t = (f.Offset - Vector3.Dot(p, f.Normal)) / facing;
                if (t < -Tolerance || t >= distance) continue;
                var hit = p + d * t;
                if (!Inside(f, Pick(hit, f.U), Pick(hit, f.V))) continue;
                (distance, surface) = (Math.Max(t, 0), f.Surface);
            }
        }
        return float.IsFinite(distance) ? surface : -1;
    }

    private static float Pick(Vector3 p, int axis) => axis switch { 0 => p.X, 1 => p.Y, _ => p.Z };

    /// <summary>Even–odd test over the face's rings in its 2D projection; within <see cref="EdgeTolerance"/> of an edge counts.</summary>
    private bool Inside(in Face f, float x, float z)
    {
        bool inside = false;
        float nearSq = float.PositiveInfinity;
        for (int r = f.RingFirst; r < f.RingFirst + f.RingCount; r++)
        {
            int start = _ringStart[r], n = _ringLength[r];
            for (int i = 0, j = n - 1; i < n; j = i++)
            {
                float ax = _u[start + i], az = _v[start + i], bx = _u[start + j], bz = _v[start + j];
                if ((az > z) != (bz > z) && x < ax + (z - az) * (bx - ax) / (bz - az)) inside = !inside;
                // Squared distance to the edge, for hits just outside it.
                float ex = bx - ax, ez = bz - az, lenSq = ex * ex + ez * ez;
                float s = lenSq > 0 ? Math.Clamp(((x - ax) * ex + (z - az) * ez) / lenSq, 0, 1) : 0;
                float dx = ax + s * ex - x, dz = az + s * ez - z;
                nearSq = Math.Min(nearSq, dx * dx + dz * dz);
            }
        }
        return inside || nearSq <= EdgeTolerance * EdgeTolerance;
    }

    private static float NonZero(float v) => Math.Abs(v) < 1e-12f ? 1e-12f : v;
}
