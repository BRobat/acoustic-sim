namespace Acoustics.Domain.Geometry;

/// <summary>
/// A piece of furniture (schema v4): a solid box. (<see cref="X"/>, <see cref="Z"/>) is the centre of its footprint;
/// <see cref="Width"/> runs along its own x axis and <see cref="Depth"/> along its own z axis, both turned by
/// <see cref="YawDeg"/> (from +X towards +Z, like a source's yaw). Its <i>base</i> is the highest floor point under
/// the footprint.
/// <para>
/// With <see cref="Elevation"/> 0 the box stands on the floor: it is <see cref="Height"/> tall from its base, its
/// sides reach down to the floor wherever the floor is lower (no gap underneath), and its bottom is not a surface.
/// With an elevation it floats: its flat bottom is <see cref="Elevation"/> above its base and is a surface too, with
/// air below it (a tabletop on legs, a shelf, a box stacked on another). One material covers every face.
/// </para>
/// </summary>
public sealed record Furniture(
    string Id,
    string Name,
    string MaterialId,
    double X,
    double Z,
    double Width,
    double Depth,
    double Height,
    double YawDeg = 0,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingDefault)]
    double Elevation = 0,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? FurnishingType = null,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    ObjectRating? Rating = null)
{
    /// <summary>True when the box is lifted off the floor (it has a bottom face and air below).</summary>
    public bool Floats() => Elevation > 0;

    /// <summary>The box's own x axis in the plan: (cos yaw, sin yaw).</summary>
    public (double X, double Z) AxisU()
    {
        double r = YawDeg * Math.PI / 180;
        return (Math.Cos(r), Math.Sin(r));
    }

    /// <summary>
    /// The four footprint corners, clockwise like a column (air on the left of every edge), so the side faces built
    /// from them face out of the box.
    /// </summary>
    public IReadOnlyList<(double X, double Z)> Footprint()
    {
        var (ux, uz) = AxisU();
        double vx = -uz, vz = ux;
        double hw = Width / 2, hd = Depth / 2;
        (double, double) P(double su, double sv) => (X + ux * hw * su + vx * hd * sv, Z + uz * hw * su + vz * hd * sv);
        return [P(-1, -1), P(-1, 1), P(1, 1), P(1, -1)];
    }

    /// <summary>(x, z) in the box's own frame: along its width and along its depth, from its centre.</summary>
    public (double U, double V) ToLocal(double x, double z)
    {
        var (ux, uz) = AxisU();
        double dx = x - X, dz = z - Z;
        return (dx * ux + dz * uz, -dx * uz + dz * ux);
    }

    /// <summary>Is (x, z) on the footprint (edges included, widened by <paramref name="eps"/>)?</summary>
    public bool Covers(double x, double z, double eps = 0)
    {
        var (u, v) = ToLocal(x, z);
        return Math.Abs(u) <= Width / 2 + eps && Math.Abs(v) <= Depth / 2 + eps;
    }

    /// <summary>True when the footprint's edges are not along x and z (FDTD then staircases it).</summary>
    public bool IsAngled()
    {
        double r = ((YawDeg % 90) + 90) % 90;
        return r > 1e-9 && r < 90 - 1e-9;
    }
}

/// <summary>Where the boxes stand: their base and top heights, and which points of the room they fill.</summary>
public static class FurnitureLayout
{
    /// <summary>The footprint as a plan ring for <see cref="RoomShape.Regions"/>.</summary>
    public static List<(double X, double Z)> Ring(this Furniture f) => f.Footprint().ToList();

    /// <summary>
    /// The box's base (the highest floor point under the footprint), its bottom (base + elevation) and its top
    /// (bottom + height). The footprint is clipped to every floor panel, so steps and slopes are exact.
    /// </summary>
    public static (double Base, double Bottom, double Top) Extent(this RoomGeometry g, Furniture f)
    {
        double bottom = double.NegativeInfinity;
        foreach (var (leaf, rings) in RoomShape.Regions(g.Floor, [f.Ring()]))
            foreach (var r in rings)
                foreach (var (x, z) in r)
                    bottom = Math.Max(bottom, RoomHeights.PanelY(leaf, 0, x, z));
        if (double.IsNegativeInfinity(bottom)) bottom = g.FloorY(f.X, f.Z);
        double lifted = bottom + Math.Max(0, f.Elevation);
        return (bottom, lifted, lifted + f.Height);
    }

    /// <summary>The lowest ceiling point over the footprint.</summary>
    public static double CeilingOver(this RoomGeometry g, Furniture f)
    {
        double low = double.PositiveInfinity;
        foreach (var (leaf, rings) in RoomShape.Regions(g.Ceiling, [f.Ring()]))
            foreach (var r in rings)
                foreach (var (x, z) in r)
                    low = Math.Min(low, RoomHeights.PanelY(leaf, g.Height, x, z));
        return double.IsPositiveInfinity(low) ? g.CeilingY(f.X, f.Z) : low;
    }

    /// <summary>
    /// The solid parts of the column at (x, z): one [low, high] y range per box covering it, lowest first. A box on
    /// the floor starts at the floor (its sides reach down to it); a floating box starts at its bottom.
    /// </summary>
    public static List<(double Low, double High, Furniture Box)> SolidIntervals(this RoomGeometry g, double x, double z)
    {
        var list = new List<(double, double, Furniture)>();
        if (g.Furniture.Count == 0) return list;
        double floor = g.FloorY(x, z);
        foreach (var f in g.Furniture)
        {
            if (!f.Covers(x, z)) continue;
            var (_, bottom, top) = g.Extent(f);
            list.Add((f.Floats() ? bottom : Math.Min(floor, bottom), top, f));
        }
        list.Sort((a, b) => a.Item1.CompareTo(b.Item1));
        return list;
    }

    /// <summary>
    /// The air of the column at (x, z): [floor, ceiling] minus every box, as y ranges from low to high (one range
    /// unless boxes float there). Empty outside the plan.
    /// </summary>
    public static List<(double Low, double High)> AirIntervals(this RoomGeometry g, double x, double z)
    {
        var air = new List<(double, double)>();
        if (!g.IsInside(x, z)) return air;
        double low = g.FloorY(x, z), ceiling = g.CeilingY(x, z);
        foreach (var (a, b, _) in g.SolidIntervals(x, z))
        {
            if (a > low) air.Add((low, Math.Min(a, ceiling)));
            low = Math.Max(low, b);
            if (low >= ceiling) break;
        }
        if (ceiling > low) air.Add((low, ceiling));
        return air.Where(r => r.Item2 > r.Item1).ToList();
    }

    /// <summary>The box whose inside holds <paramref name="p"/> (strictly between its bottom and top), or null.</summary>
    public static Furniture? BoxContaining(this RoomGeometry g, Vec3 p)
    {
        foreach (var (low, high, box) in g.SolidIntervals(p.X, p.Z))
            if (p.Y > low && p.Y < high) return box;
        return null;
    }

    /// <summary>
    /// The highest solid surface at (x, z) no higher than <paramref name="below"/>: a box top or the floor. Used to
    /// stand things on boxes.
    /// </summary>
    public static double StandingY(this RoomGeometry g, double x, double z, double below = double.PositiveInfinity)
    {
        double y = g.FloorY(x, z);
        foreach (var (_, high, _) in g.SolidIntervals(x, z))
            if (high <= below) y = Math.Max(y, high);
        return y;
    }

    /// <summary>Do the two boxes take up some common space (footprints and heights both overlap by more than eps)?</summary>
    public static bool Collide(this RoomGeometry g, Furniture a, Furniture b, double eps = 1e-6)
    {
        if (!Overlaps(a, b, eps)) return false;
        var (_, aBottom, aTop) = g.Extent(a);
        var (_, bBottom, bTop) = g.Extent(b);
        // A grounded box fills down to the floor.
        double aLow = a.Floats() ? aBottom : double.NegativeInfinity, bLow = b.Floats() ? bBottom : double.NegativeInfinity;
        return Math.Min(aTop, bTop) - Math.Max(aLow, bLow) > eps;
    }

    /// <summary>
    /// Do the two footprints overlap by more than <paramref name="eps"/> (separating axis test on their four edge
    /// directions)? Footprints that only touch don't.
    /// </summary>
    public static bool Overlaps(Furniture a, Furniture b, double eps = 1e-6)
    {
        var pa = a.Footprint();
        var pb = b.Footprint();
        foreach (var (ax, az) in new[] { a.AxisU(), (-a.AxisU().Z, a.AxisU().X), b.AxisU(), (-b.AxisU().Z, b.AxisU().X) })
        {
            var (minA, maxA) = Project(pa, ax, az);
            var (minB, maxB) = Project(pb, ax, az);
            if (Math.Min(maxA, maxB) - Math.Max(minA, minB) <= eps) return false;
        }
        return true;
    }

    /// <summary>
    /// Does the segment a→b pass through the inside of the footprint (by more than <paramref name="eps"/>)? A wall
    /// along an edge or ending on it only touches, which is allowed (a sofa against a wall).
    /// </summary>
    public static bool SegmentEnters(Furniture f, double ax, double az, double bx, double bz, double eps = 1e-6)
    {
        var (u0, v0) = f.ToLocal(ax, az);
        var (u1, v1) = f.ToLocal(bx, bz);
        double hu = f.Width / 2 - eps, hv = f.Depth / 2 - eps;
        if (hu <= 0 || hv <= 0) return false;
        double t0 = 0, t1 = 1;
        // Liang–Barsky against |u| ≤ hu, |v| ≤ hv.
        foreach (var (p, q) in new[] { (-(u1 - u0), u0 + hu), (u1 - u0, hu - u0), (-(v1 - v0), v0 + hv), (v1 - v0, hv - v0) })
        {
            if (Math.Abs(p) < 1e-15)
            {
                if (q < 0) return false;
                continue;
            }
            double t = q / p;
            if (p < 0) t0 = Math.Max(t0, t);
            else t1 = Math.Min(t1, t);
            if (t0 > t1) return false;
        }
        double len = Math.Sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az));
        return (t1 - t0) * len > eps;
    }

    private static (double Min, double Max) Project(IReadOnlyList<(double X, double Z)> pts, double ax, double az)
    {
        double min = double.PositiveInfinity, max = double.NegativeInfinity;
        foreach (var (x, z) in pts)
        {
            double d = x * ax + z * az;
            min = Math.Min(min, d);
            max = Math.Max(max, d);
        }
        return (min, max);
    }
}

/// <summary>Equivalent absorption area per item in m², 125 Hz to 4 kHz, supplied by the designer.</summary>
public sealed record ObjectRating(string Source, double[] AbsorptionArea);
