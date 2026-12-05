namespace Acoustics.Domain.Geometry;

/// <summary>2D helpers for the floor plan, working on (x, z) pairs.</summary>
public static class PolygonMath
{
    /// <summary>
    /// Shoelace formula: ½·Σ(xᵢ·zᵢ₊₁ − xᵢ₊₁·zᵢ). Positive means the loop has the orientation the backend requires
    /// ("counter-clockwise" in spec terms; this is the definition that counts).
    /// </summary>
    public static double SignedArea(IReadOnlyList<Vertex> v)
    {
        double sum = 0;
        for (int i = 0; i < v.Count; i++)
        {
            var a = v[i];
            var b = v[(i + 1) % v.Count];
            sum += a.X * b.Z - b.X * a.Z;
        }
        return sum / 2;
    }

    /// <summary>Even–odd ray casting. Points exactly on the boundary may go either way; callers also check distance.</summary>
    public static bool Contains(IReadOnlyList<Vertex> v, double x, double z)
    {
        bool inside = false;
        for (int i = 0, j = v.Count - 1; i < v.Count; j = i++)
        {
            var a = v[i];
            var b = v[j];
            if ((a.Z > z) != (b.Z > z))
            {
                var xCross = a.X + (z - a.Z) * (b.X - a.X) / (b.Z - a.Z);
                if (x < xCross) inside = !inside;
            }
        }
        return inside;
    }

    /// <summary>Distance from point (x, z) to the segment a→b.</summary>
    public static double DistanceToSegment(Vertex a, Vertex b, double x, double z)
    {
        double dx = b.X - a.X, dz = b.Z - a.Z;
        double lenSq = dx * dx + dz * dz;
        double t = lenSq > 0 ? Math.Clamp(((x - a.X) * dx + (z - a.Z) * dz) / lenSq, 0, 1) : 0;
        double px = a.X + t * dx - x, pz = a.Z + t * dz - z;
        return Math.Sqrt(px * px + pz * pz);
    }

    /// <summary>True when the wall a→b runs along x or along z (within <paramref name="eps"/> metres).</summary>
    public static bool IsAxisAligned(Vertex a, Vertex b, double eps = 1e-6) =>
        Math.Abs(b.X - a.X) <= eps || Math.Abs(b.Z - a.Z) <= eps;

    /// <summary>True when at least one wall of the loop is not axis-aligned.</summary>
    public static bool HasAngledWalls(IReadOnlyList<Vertex> v) =>
        Enumerable.Range(0, v.Count).Any(i => !IsAxisAligned(v[i], v[(i + 1) % v.Count]));

    /// <summary>
    /// z-component of (b − a) × (c − a): positive when c lies to the left of a→b, 0 when the three are on one line.
    /// </summary>
    public static double Cross(Vertex a, Vertex b, Vertex c) =>
        (b.X - a.X) * (c.Z - a.Z) - (b.Z - a.Z) * (c.X - a.X);

    /// <summary>
    /// True when the segments a→b and c→d share at least one point (crossing, touching or overlapping), at any angle.
    /// <paramref name="eps"/> is a distance in metres: points closer than that count as touching.
    /// </summary>
    public static bool SegmentsIntersectOrTouch(Vertex a, Vertex b, Vertex c, Vertex d, double eps = 1e-6)
    {
        // Touching (an end point on the other segment) also covers collinear overlaps.
        if (DistanceToSegment(a, b, c.X, c.Z) <= eps || DistanceToSegment(a, b, d.X, d.Z) <= eps
            || DistanceToSegment(c, d, a.X, a.Z) <= eps || DistanceToSegment(c, d, b.X, b.Z) <= eps)
            return true;

        // A proper crossing: c and d lie strictly on opposite sides of a→b, and a and b on opposite sides of c→d.
        double d1 = Cross(a, b, c), d2 = Cross(a, b, d), d3 = Cross(c, d, a), d4 = Cross(c, d, b);
        return (d1 > 0) != (d2 > 0) && (d3 > 0) != (d4 > 0);
    }
}
