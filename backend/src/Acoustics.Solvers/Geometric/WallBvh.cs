using System.Numerics;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;

namespace Acoustics.Solvers.Geometric;

/// <summary>
/// Finds the first surface a ray hits. Walls are rectangles in a BVH (a tree of bounding boxes: if the ray misses a
/// box, everything inside is skipped). Floor and ceiling are plain planes: the walls already bound them.
/// Only surfaces facing the ray count, so a ray can't hit the wall it just left.
/// </summary>
internal sealed class WallBvh
{
    private const float Tolerance = 1e-3f; // catches rays that rounding put slightly behind a wall near a corner
    private const float EdgeTolerance = 1e-4f;

    private readonly record struct Wall(Vector3 Origin, Vector3 Along, float Length, Vector3 Normal, int Surface);
    private readonly record struct Node(Vector3 Min, Vector3 Max, int Left, int Right, int First, int Count);

    private readonly Wall[] _walls;
    private readonly List<Node> _nodes = [];
    private readonly float _height;
    private readonly int _floor, _ceiling;

    public WallBvh(RoomModel room)
    {
        _height = (float)room.Height;
        _walls = room.Surfaces.Select((s, i) => (s, i)).Where(x => x.s.Kind == SurfaceKind.Wall).Select(x =>
        {
            Vector3 a = V(x.s.Polygon[0]), b = V(x.s.Polygon[1]);
            return new Wall(a, Vector3.Normalize(b - a), Vector3.Distance(a, b), V(x.s.Normal), x.i);
        }).ToArray();
        _floor = room.Surfaces.ToList().FindIndex(s => s.Kind == SurfaceKind.Floor);
        _ceiling = room.Surfaces.ToList().FindIndex(s => s.Kind == SurfaceKind.Ceiling);
        Build(0, _walls.Length);
    }

    public static Vector3 V(Vec3 v) => new((float)v.X, (float)v.Y, (float)v.Z);

    private int Build(int first, int count)
    {
        var min = new Vector3(float.PositiveInfinity);
        var max = new Vector3(float.NegativeInfinity);
        for (int i = first; i < first + count; i++)
        {
            Vector3 a = _walls[i].Origin, b = a + _walls[i].Along * _walls[i].Length + new Vector3(0, _height, 0);
            min = Vector3.Min(min, Vector3.Min(a, b));
            max = Vector3.Max(max, Vector3.Max(a, b));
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
        Array.Sort(_walls, first, count, Comparer<Wall>.Create((p, q) => size.X >= size.Z
            ? (p.Origin.X + p.Along.X * p.Length / 2).CompareTo(q.Origin.X + q.Along.X * q.Length / 2)
            : (p.Origin.Z + p.Along.Z * p.Length / 2).CompareTo(q.Origin.Z + q.Along.Z * q.Length / 2)));
        int half = count / 2;
        int left = Build(first, half), right = Build(first + half, count - half);
        _nodes[index] = new Node(min, max, left, right, 0, 0);
        return index;
    }

    /// <summary>Surface index and distance of the first hit; -1 if the ray escaped (rounding; practically never).</summary>
    public int Hit(Vector3 p, Vector3 d, out float distance)
    {
        distance = float.PositiveInfinity;
        int surface = -1;
        if (d.Y < 0) { distance = Math.Max(0, -p.Y / d.Y); surface = _floor; }
        else if (d.Y > 0) { distance = Math.Max(0, (_height - p.Y) / d.Y); surface = _ceiling; }

        // Division by zero gives ±infinity, which the box test below handles; tiny values avoid 0·∞ = NaN.
        var inv = new Vector3(1 / NonZero(d.X), 1 / NonZero(d.Y), 1 / NonZero(d.Z));
        Span<int> stack = stackalloc int[64];
        int top = 0;
        stack[top++] = 0;
        bool hitWall = false;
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
                ref readonly var w = ref _walls[i];
                float facing = Vector3.Dot(d, w.Normal);
                if (facing >= 0) continue;
                float t = Vector3.Dot(w.Origin - p, w.Normal) / facing;
                if (t < -Tolerance || t >= distance) continue;
                float along = Vector3.Dot(p + d * t - w.Origin, w.Along);
                if (along < -EdgeTolerance || along > w.Length + EdgeTolerance) continue;
                (distance, surface, hitWall) = (Math.Max(t, 0), w.Surface, true);
            }
        }
        // A horizontal ray must end on a wall; a floor/ceiling hit is only real if no wall was closer (checked above).
        return float.IsFinite(distance) && (hitWall || d.Y != 0) ? surface : -1;
    }

    private static float NonZero(float v) => Math.Abs(v) < 1e-12f ? 1e-12f : v;
}
