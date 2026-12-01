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
}
