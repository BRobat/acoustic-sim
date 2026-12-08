namespace Acoustics.Domain.Geometry;

/// <summary>Helpers for flat polygons in 3D (with optional holes), as used by <see cref="Surface"/>.</summary>
public static class Polygon3
{
    /// <summary>Area of a flat polygon by Newell's method (any orientation).</summary>
    public static double Area(IReadOnlyList<Vec3> p)
    {
        var sum = Vec3.Zero;
        for (int i = 0; i < p.Count; i++) sum += p[i].Cross(p[(i + 1) % p.Count]);
        return sum.Length() / 2;
    }

    /// <summary>
    /// Is <paramref name="point"/>, assumed to lie on the polygon's plane, inside the polygon and outside its holes?
    /// Even–odd over every ring, in the 2D projection that drops the normal's largest axis. Points within
    /// <paramref name="eps"/> of an edge count as inside.
    /// </summary>
    public static bool Contains(IReadOnlyList<Vec3> polygon, IReadOnlyList<IReadOnlyList<Vec3>> holes, Vec3 normal, Vec3 point, double eps = 0)
    {
        if (eps > 0 && DistanceToEdges(polygon, holes, point) <= eps) return true;
        var (u, v) = Axes(normal);
        double px = Pick(point, u), pz = Pick(point, v);
        bool inside = Crossings(polygon, u, v, px, pz);
        foreach (var h in holes) inside ^= Crossings(h, u, v, px, pz);
        return inside;
    }

    /// <summary>Distance from any point to the polygon (with holes) as a flat area in 3D.</summary>
    public static double Distance(IReadOnlyList<Vec3> polygon, IReadOnlyList<IReadOnlyList<Vec3>> holes, Vec3 normal, Vec3 point)
    {
        double h = (point - polygon[0]).Dot(normal);
        var onPlane = point - normal * h;
        if (Contains(polygon, holes, normal, onPlane)) return Math.Abs(h);
        return DistanceToEdges(polygon, holes, point);
    }

    public static double DistanceToEdges(IReadOnlyList<Vec3> polygon, IReadOnlyList<IReadOnlyList<Vec3>> holes, Vec3 point)
    {
        double best = RingDistance(polygon, point);
        foreach (var h in holes) best = Math.Min(best, RingDistance(h, point));
        return best;
    }

    public static double SegmentDistance(Vec3 a, Vec3 b, Vec3 p)
    {
        var ab = b - a;
        double len2 = ab.Dot(ab);
        double t = len2 > 0 ? Math.Clamp((p - a).Dot(ab) / len2, 0, 1) : 0;
        return (a + ab * t - p).Length();
    }

    /// <summary>Removes repeated points and points in the middle of a straight run (keeps the shape and area).</summary>
    public static List<Vec3> Simplify(IEnumerable<Vec3> points, double eps = 1e-9)
    {
        var list = new List<Vec3>();
        foreach (var p in points)
            if (list.Count == 0 || (p - list[^1]).Length() > eps) list.Add(p);
        while (list.Count > 1 && (list[0] - list[^1]).Length() <= eps) list.RemoveAt(list.Count - 1);

        bool changed = true;
        while (changed && list.Count > 3)
        {
            changed = false;
            for (int i = 0; i < list.Count && list.Count > 3; i++)
            {
                var prev = list[(i - 1 + list.Count) % list.Count];
                var next = list[(i + 1) % list.Count];
                var d1 = list[i] - prev;
                var d2 = next - list[i];
                if (d1.Cross(d2).Length() <= eps * Math.Max(1, d1.Length() * d2.Length()) && d1.Dot(d2) > 0)
                {
                    list.RemoveAt(i);
                    changed = true;
                    i--;
                }
            }
        }
        return list;
    }

    /// <summary>The two axes (0 = x, 1 = y, 2 = z) kept when projecting a polygon with this normal to 2D.</summary>
    public static (int U, int V) Axes(Vec3 n)
    {
        double ax = Math.Abs(n.X), ay = Math.Abs(n.Y), az = Math.Abs(n.Z);
        if (ay >= ax && ay >= az) return (0, 2);
        if (ax >= az) return (2, 1);
        return (0, 1);
    }

    public static double Pick(Vec3 p, int axis) => axis switch { 0 => p.X, 1 => p.Y, _ => p.Z };

    private static double RingDistance(IReadOnlyList<Vec3> ring, Vec3 p)
    {
        double best = double.PositiveInfinity;
        for (int i = 0; i < ring.Count; i++) best = Math.Min(best, SegmentDistance(ring[i], ring[(i + 1) % ring.Count], p));
        return best;
    }

    private static bool Crossings(IReadOnlyList<Vec3> ring, int u, int v, double px, double pz)
    {
        bool inside = false;
        for (int i = 0, j = ring.Count - 1; i < ring.Count; j = i++)
        {
            double ax = Pick(ring[i], u), az = Pick(ring[i], v), bx = Pick(ring[j], u), bz = Pick(ring[j], v);
            if ((az > pz) != (bz > pz) && px < ax + (pz - az) * (bx - ax) / (bz - az)) inside = !inside;
        }
        return inside;
    }
}
