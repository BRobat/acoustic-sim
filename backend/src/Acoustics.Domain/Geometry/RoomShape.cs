namespace Acoustics.Domain.Geometry;

/// <summary>
/// A boundary surface of the room before materials are attached: its id, kind, material id, flat polygon (with
/// holes for floor and ceiling panels cut by columns), the normal towards the air, and its area.
/// </summary>
public sealed record ShapeSurface(
    string Id,
    SurfaceKind Kind,
    string MaterialId,
    IReadOnlyList<Vec3> Polygon,
    IReadOnlyList<IReadOnlyList<Vec3>> Holes,
    Vec3 Normal,
    double Area);

/// <summary>Floor and ceiling heights at a point of the plan, from the panel trees.</summary>
public static class RoomHeights
{
    /// <summary>A panel's height at (x, z): its own plane, or the default (0 for the floor, the room height for the ceiling).</summary>
    public static double PanelY(PanelNode leaf, double defaultY, double x, double z) => leaf.Plane?.At(x, z) ?? defaultY;

    /// <summary>The floor's height at (x, z).</summary>
    public static double FloorY(this RoomGeometry g, double x, double z) => PanelY(g.Floor.LeafAt(x, z), 0, x, z);

    /// <summary>The ceiling's height at (x, z).</summary>
    public static double CeilingY(this RoomGeometry g, double x, double z) => PanelY(g.Ceiling.LeafAt(x, z), g.Height, x, z);

    /// <summary>
    /// Is the 3D point in the air: inside the plan, strictly between the floor and the ceiling, and not inside a box?
    /// </summary>
    public static bool ContainsPoint(this RoomGeometry g, Vec3 p) =>
        g.IsInside(p.X, p.Z) && p.Y > g.FloorY(p.X, p.Z) && p.Y < g.CeilingY(p.X, p.Z) && g.BoxContaining(p) is null;
}

/// <summary>
/// The 3D boundary of a room: walls (vertical polygons that follow the floor and ceiling), one surface per floor and
/// ceiling panel, vertical risers where neighbouring panels don't meet, and the top and sides of every box. Built
/// from the geometry document alone; <see cref="RoomModel"/> adds the materials. Surfaces come in this order: walls
/// (outer loop, then columns), floor panels, ceiling panels, floor risers, ceiling risers, furniture (per box: the
/// four sides, then the top). A plain prism room gives exactly the v2 surfaces.
/// </summary>
public sealed class RoomShape
{
    private const double Probe = 1e-6;      // metres: how far off a line we look to see which panel is there
    private const double Tiny = 1e-9;

    public required RoomGeometry Geometry { get; init; }
    public required IReadOnlyList<ShapeSurface> Surfaces { get; init; }
    /// <summary>Floor area of the plan (outer loop minus columns), m².</summary>
    public required double FloorArea { get; init; }
    /// <summary>Air volume between the floor and the ceiling, m³.</summary>
    public required double Volume { get; init; }
    /// <summary>The lowest floor point and the highest ceiling point.</summary>
    public required double MinY { get; init; }
    public required double MaxY { get; init; }

    public static RoomShape Build(RoomGeometry g)
    {
        var surfaces = new List<ShapeSurface>();
        var floorCuts = Cuts(g.Floor);
        var ceilingCuts = Cuts(g.Ceiling);
        var allCuts = floorCuts.Concat(ceilingCuts).ToList();

        foreach (var (a, b, wall) in g.WallSegments())
        {
            if (Wall(g, a, b, wall.Id, wall.MaterialId, SurfaceKind.Wall, allCuts, top: null) is not { } s) continue;
            var glazing = new List<ShapeSurface>();
            foreach (var window in wall.Windows ?? [])
            {
                var (polygon, _) = WindowSpan(g, a, b, window);
                glazing.Add(new(window.Id, SurfaceKind.Wall, window.MaterialId, polygon, [], s.Normal, window.Width * window.Height));
            }
            surfaces.Add(s with { Holes = glazing.Select(p => p.Polygon).ToArray(), Area = s.Area - glazing.Sum(p => p.Area) });
            surfaces.AddRange(glazing);
        }

        var rings = g.Loops().Select(l => l.Vertices.Select(v => (v.X, v.Z)).ToList()).ToList();
        double volume = 0;
        foreach (var (node, ceiling) in new[] { (g.Floor, false), (g.Ceiling, true) })
            foreach (var (leaf, leafRings) in Regions(node, rings))
            {
                double defaultY = ceiling ? g.Height : 0;
                var (s, integral) = Panel(leaf, leafRings, defaultY, ceiling);
                volume += ceiling ? integral : -integral;
                if (s is not null) surfaces.Add(s);
            }

        surfaces.AddRange(Risers(g, g.Floor, 0, ceiling: false, floorCuts));
        surfaces.AddRange(Risers(g, g.Ceiling, g.Height, ceiling: true, ceilingCuts));

        foreach (var f in g.Furniture)
        {
            var (box, solid) = Box(g, f, floorCuts);
            surfaces.AddRange(box);
            volume -= solid;
        }
        HideContacts(g, surfaces);

        var panelPoints = surfaces.Where(s => s.Kind != SurfaceKind.Wall).SelectMany(s => s.Polygon).ToList();
        return new RoomShape
        {
            Geometry = g,
            Surfaces = surfaces,
            FloorArea = g.FloorArea(),
            Volume = volume,
            MinY = surfaces.Where(s => s.Kind == SurfaceKind.Floor).SelectMany(s => s.Polygon).Select(p => p.Y).DefaultIfEmpty(0).Min(),
            MaxY = surfaces.Where(s => s.Kind == SurfaceKind.Ceiling).SelectMany(s => s.Polygon).Select(p => p.Y).DefaultIfEmpty(g.Height).Max(),
        };
    }

    /// <summary>Distance from a point to the nearest surface (for clearance checks).</summary>
    public double Clearance(Vec3 p) =>
        Surfaces.Select(s => Polygon3.Distance(s.Polygon, s.Holes, s.Normal, p)).DefaultIfEmpty(double.PositiveInfinity).Min();

    /// <summary>The cut lines of every split node of a tree.</summary>
    public static List<CutLine> Cuts(PanelNode root) => root.Nodes().Where(n => n.IsSplit()).Select(n => n.Cut!).ToList();

    // ── walls ────────────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>
    /// A vertical face along a→b with the air on its left: from the floor up to the ceiling, or up to
    /// <paramref name="top"/> when given (a box side, which then faces out of the box).
    /// </summary>
    private static ShapeSurface? Wall(RoomGeometry g, Vertex a, Vertex b, string id, string materialId, SurfaceKind kind,
        List<CutLine> cuts, double? top)
    {
        double dx = b.X - a.X, dz = b.Z - a.Z;
        double length = Math.Sqrt(dx * dx + dz * dz);
        if (length < Tiny) return null;
        double nx = -dz / length, nz = dx / length; // towards the air

        var (bottom, upper) = WallProfile(g, a, b, cuts, top);
        upper.Reverse();
        var polygon = Polygon3.Simplify(bottom.Concat(upper));
        if (polygon.Count < 3) return null;
        double area = Polygon3.Area(polygon);
        if (area < Tiny) return null;
        return new ShapeSurface(id, kind, materialId, polygon, [], new Vec3(nx, 0, nz), area);
    }

    private static (List<Vec3> Bottom, List<Vec3> Upper) WallProfile(RoomGeometry g, Vertex a, Vertex b,
        List<CutLine> cuts, double? top)
    {
        double dx = b.X - a.X, dz = b.Z - a.Z;
        double length = Math.Sqrt(dx * dx + dz * dz);
        double nx = -dz / length, nz = dx / length;
        var ts = new List<double> { 0, 1 };
        foreach (var c in cuts)
            if (CrossParam(a.X, a.Z, b.X, b.Z, c) is { } t && t > Tiny && t < 1 - Tiny) ts.Add(t);
        ts.Sort();

        var bottom = new List<Vec3>();
        var upper = new List<Vec3>();
        for (int i = 0; i + 1 < ts.Count; i++)
        {
            double t0 = ts[i], t1 = ts[i + 1];
            if (t1 - t0 < Tiny) continue;
            double tm = (t0 + t1) / 2;
            double mx = a.X + dx * tm + nx * Probe, mz = a.Z + dz * tm + nz * Probe;
            var floor = g.Floor.LeafAt(mx, mz);
            var ceiling = g.Ceiling.LeafAt(mx, mz);
            foreach (var t in new[] { t0, t1 })
            {
                double x = a.X + dx * t, z = a.Z + dz * t;
                bottom.Add(new Vec3(x, RoomHeights.PanelY(floor, 0, x, z), z));
                upper.Add(new Vec3(x, top ?? RoomHeights.PanelY(ceiling, g.Height, x, z), z));
            }
        }
        return (bottom, upper);
    }

    public static (IReadOnlyList<Vec3> Polygon, double Ceiling) WindowSpan(RoomGeometry g, Vertex a, Vertex b, WallWindow w)
    {
        double dx = b.X - a.X, dz = b.Z - a.Z;
        double length = Math.Sqrt(dx * dx + dz * dz);
        Vertex At(double offset) => new("", a.X + dx * (0.5 + offset / length), a.Z + dz * (0.5 + offset / length));
        var left = At(w.Offset - w.Width / 2);
        var right = At(w.Offset + w.Width / 2);
        var (lower, upper) = WallProfile(g, left, right, [.. Cuts(g.Floor), .. Cuts(g.Ceiling)], null);
        double y = lower.Max(p => p.Y) + w.Sill;
        return ([new(left.X, y, left.Z), new(right.X, y, right.Z),
            new(right.X, y + w.Height, right.Z), new(left.X, y + w.Height, left.Z)], upper.Min(p => p.Y));
    }

    // ── furniture ────────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>
    /// A box's four sides (ids <c>{id}:s0</c>…<c>{id}:s3</c>, facing out), its top (<c>{id}:top</c>, facing up) and,
    /// when it floats, its bottom (<c>{id}:bottom</c>, facing down), plus the volume it takes from the air. A box on
    /// the floor reaches down to it: its sides follow the floor and it takes ∫ (top − floor) over the footprint.
    /// </summary>
    private static (List<ShapeSurface> Surfaces, double Volume) Box(RoomGeometry g, Furniture f, List<CutLine> floorCuts)
    {
        var (_, bottom, top) = g.Extent(f);
        var ring = f.Ring();
        var surfaces = new List<ShapeSurface>();
        for (int i = 0; i < ring.Count; i++)
        {
            var (ax, az) = ring[i];
            var (bx, bz) = ring[(i + 1) % ring.Count];
            var side = f.Floats()
                ? FloatingSide(ax, az, bx, bz, bottom, top, $"{f.Id}:s{i}", f.MaterialId)
                : Wall(g, new Vertex("", ax, az), new Vertex("", bx, bz), $"{f.Id}:s{i}", f.MaterialId, SurfaceKind.Furniture, floorCuts, top);
            if (side is not null) surfaces.Add(side);
        }

        double footprint = Math.Abs(SignedArea(ring));
        if (footprint < Tiny) return (surfaces, 0);
        surfaces.Add(new ShapeSurface($"{f.Id}:top", SurfaceKind.Furniture, f.MaterialId,
            ring.Select(p => new Vec3(p.X, top, p.Z)).ToArray(), [], new Vec3(0, 1, 0), footprint));
        if (f.Floats())
        {
            surfaces.Add(new ShapeSurface($"{f.Id}:bottom", SurfaceKind.Furniture, f.MaterialId,
                ring.Select(p => new Vec3(p.X, bottom, p.Z)).ToArray(), [], new Vec3(0, -1, 0), footprint));
            return (surfaces, footprint * f.Height);
        }

        double floorIntegral = 0;
        foreach (var (leaf, rings) in Regions(g.Floor, [ring]))
            foreach (var r in rings)
            {
                double a = Math.Abs(SignedArea(r));
                if (a < Tiny) continue;
                var (cx, cz) = Centroid(r, SignedArea(r));
                floorIntegral += a * RoomHeights.PanelY(leaf, 0, cx, cz);
            }
        return (surfaces, top * footprint - floorIntegral);
    }

    /// <summary>A side of a floating box: a plain rectangle a→b from <paramref name="bottom"/> to <paramref name="top"/>, air on its left.</summary>
    private static ShapeSurface? FloatingSide(double ax, double az, double bx, double bz, double bottom, double top, string id, string materialId)
    {
        double dx = bx - ax, dz = bz - az, length = Math.Sqrt(dx * dx + dz * dz);
        if (length < Tiny || top - bottom < Tiny) return null;
        Vec3[] polygon = [new(ax, bottom, az), new(bx, bottom, bz), new(bx, top, bz), new(ax, top, az)];
        return new ShapeSurface(id, SurfaceKind.Furniture, materialId, polygon, [], new Vec3(-dz / length, 0, dx / length), length * (top - bottom));
    }

    /// <summary>
    /// Where a box rests on another, the lower box's top and the upper box's bottom touch with no air between them.
    /// When one of the two faces lies wholly inside the other, it is dropped and cut out of the other as a hole (both
    /// go when they are the same). Faces that only partly touch are kept: a small overcount of absorbing area.
    /// </summary>
    private static void HideContacts(RoomGeometry g, List<ShapeSurface> surfaces)
    {
        const double eps = 1e-6;
        var byId = surfaces.Select((s, i) => (s, i)).Where(x => x.s.Kind == SurfaceKind.Furniture).ToDictionary(x => x.s.Id, x => x.i);
        var drop = new HashSet<string>();
        var holes = new Dictionary<string, List<IReadOnlyList<Vec3>>>();

        foreach (var lower in g.Furniture)
            foreach (var upper in g.Furniture)
            {
                if (ReferenceEquals(lower, upper) || !upper.Floats()) continue;
                if (!byId.TryGetValue($"{lower.Id}:top", out int ti) || !byId.TryGetValue($"{upper.Id}:bottom", out int bi)) continue;
                var top = surfaces[ti];
                var bottom = surfaces[bi];
                if (Math.Abs(top.Polygon[0].Y - bottom.Polygon[0].Y) > eps) continue;
                bool bottomInside = bottom.Polygon.All(p => lower.Covers(p.X, p.Z, eps));
                bool topInside = top.Polygon.All(p => upper.Covers(p.X, p.Z, eps));
                if (bottomInside && topInside) { drop.Add(top.Id); drop.Add(bottom.Id); }
                else if (bottomInside) { drop.Add(bottom.Id); Hole(top.Id, bottom.Polygon); }
                else if (topInside) { drop.Add(top.Id); Hole(bottom.Id, top.Polygon); }
            }

        void Hole(string id, IReadOnlyList<Vec3> ring) =>
            (holes.TryGetValue(id, out var list) ? list : holes[id] = []).Add(ring);

        for (int i = surfaces.Count - 1; i >= 0; i--)
        {
            var s = surfaces[i];
            if (drop.Contains(s.Id)) { surfaces.RemoveAt(i); continue; }
            if (!holes.TryGetValue(s.Id, out var cut)) continue;
            double area = s.Area - cut.Sum(Polygon3.Area);
            if (area < Tiny) surfaces.RemoveAt(i);
            else surfaces[i] = s with { Holes = [.. s.Holes, .. cut], Area = area };
        }
    }

    // ── floor and ceiling panels ─────────────────────────────────────────────────────────────────────────────

    /// <summary>Each leaf with its plan rings: the outer loop and holes clipped by the half-planes on its path.</summary>
    public static IEnumerable<(PanelNode Leaf, List<List<(double X, double Z)>> Rings)> Regions(
        PanelNode node, List<List<(double X, double Z)>> rings)
    {
        if (!node.IsSplit() || node.Left is null || node.Right is null)
        {
            yield return (node, rings);
            yield break;
        }
        var left = rings.Select(r => Clip(r, node.Cut!, keepLeft: true)).Where(r => r.Count >= 3).ToList();
        var right = rings.Select(r => Clip(r, node.Cut!, keepLeft: false)).Where(r => r.Count >= 3).ToList();
        foreach (var x in Regions(node.Left, left)) yield return x;
        foreach (var x in Regions(node.Right, right)) yield return x;
    }

    /// <summary>Sutherland–Hodgman clip of one ring to one side of a line. Keeps the ring's orientation.</summary>
    public static List<(double X, double Z)> Clip(List<(double X, double Z)> ring, CutLine c, bool keepLeft)
    {
        var output = new List<(double X, double Z)>();
        int n = ring.Count;
        for (int i = 0; i < n; i++)
        {
            var p = ring[i];
            var q = ring[(i + 1) % n];
            double sp = c.Side(p.X, p.Z), sq = c.Side(q.X, q.Z);
            if (!keepLeft) { sp = -sp; sq = -sq; }
            bool pin = sp >= 0, qin = sq >= 0;
            if (pin) output.Add(p);
            if (pin != qin)
            {
                double t = sp / (sp - sq);
                output.Add((p.X + (q.X - p.X) * t, p.Z + (q.Z - p.Z) * t));
            }
        }
        return output;
    }

    /// <summary>Signed plan area of a ring (positive counter-clockwise in spec terms).</summary>
    public static double SignedArea(List<(double X, double Z)> r)
    {
        double sum = 0;
        for (int i = 0; i < r.Count; i++)
        {
            var (a, b) = (r[i], r[(i + 1) % r.Count]);
            sum += a.X * b.Z - b.X * a.Z;
        }
        return sum / 2;
    }

    private static (double X, double Z) Centroid(List<(double X, double Z)> r, double signedArea)
    {
        double cx = 0, cz = 0;
        for (int i = 0; i < r.Count; i++)
        {
            var (a, b) = (r[i], r[(i + 1) % r.Count]);
            double k = a.X * b.Z - b.X * a.Z;
            cx += (a.X + b.X) * k;
            cz += (a.Z + b.Z) * k;
        }
        return (cx / (6 * signedArea), cz / (6 * signedArea));
    }

    /// <summary>A panel's surface and ∫ y dA over its plan region (for the volume).</summary>
    private static (ShapeSurface? Surface, double Integral) Panel(
        PanelNode leaf, List<List<(double X, double Z)>> rings, double defaultY, bool ceiling)
    {
        if (rings.Count == 0) return (null, 0);
        double sign = SignedArea(rings[0]) >= 0 ? 1 : -1; // outer ring positive, holes negative
        double area = 0, integral = 0;
        foreach (var r in rings)
        {
            double a = SignedArea(r) * sign;
            if (Math.Abs(a) < Tiny) continue;
            var (cx, cz) = Centroid(r, a * sign);
            area += a;
            integral += a * RoomHeights.PanelY(leaf, defaultY, cx, cz);
        }
        if (area < Tiny) return (null, 0);

        var (gx, gz) = leaf.Plane?.Gradient() ?? (0, 0);
        var up = new Vec3(-gx, 1, -gz).Normalized();
        Vec3[] Lift(List<(double X, double Z)> r) => r.Select(p => new Vec3(p.X, RoomHeights.PanelY(leaf, defaultY, p.X, p.Z), p.Z)).ToArray();
        var holes = rings.Skip(1).Where(r => Math.Abs(SignedArea(r)) >= Tiny).Select(r => (IReadOnlyList<Vec3>)Lift(r)).ToArray();
        var surface = new ShapeSurface(leaf.Id, ceiling ? SurfaceKind.Ceiling : SurfaceKind.Floor, leaf.MaterialId ?? "",
            Lift(rings[0]), holes, ceiling ? -up : up, area * Math.Sqrt(1 + gx * gx + gz * gz));
        return (surface, integral);
    }

    // ── risers ───────────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>
    /// Vertical faces along each cut where the two sides' planes differ. A floor riser belongs to the higher panel
    /// and faces the lower side; a ceiling riser belongs to the lower panel and faces the higher side.
    /// </summary>
    private static IEnumerable<ShapeSurface> Risers(RoomGeometry g, PanelNode root, double defaultY, bool ceiling, List<CutLine> cuts)
    {
        var used = new Dictionary<string, int>();
        foreach (var split in root.Nodes().Where(n => n.IsSplit() && n.Left is not null && n.Right is not null))
        {
            var c = split.Cut!;
            double len = c.Length();
            if (len < Tiny) continue;
            double dx = c.Bx - c.Ax, dz = c.Bz - c.Az;
            double nx = -dz / len, nz = dx / len; // towards the left
            var leftLeaves = split.Left!.Leaves().ToHashSet();
            var rightLeaves = split.Right!.Leaves().ToHashSet();

            var pieces = new List<(double T0, double T1, PanelNode L, PanelNode R)>();
            foreach (var (t0, t1) in Intervals(g, c, cuts))
            {
                double tm = (t0 + t1) / 2;
                double mx = c.Ax + dx * tm, mz = c.Az + dz * tm;
                double lx = mx + nx * Probe, lz = mz + nz * Probe, rx = mx - nx * Probe, rz = mz - nz * Probe;
                if (!g.IsInside(lx, lz) || !g.IsInside(rx, rz)) continue;
                var l = root.LeafAt(lx, lz);
                var r = root.LeafAt(rx, rz);
                if (!leftLeaves.Contains(l) || !rightLeaves.Contains(r)) continue;
                pieces.Add((t0, t1, l, r));
            }

            // Split each piece where the planes cross, then merge neighbours with the same owner.
            var parts = new List<(double T0, double T1, PanelNode Owner, PanelNode Other, bool FacesLeft)>();
            foreach (var (t0, t1, l, r) in pieces)
            {
                double D(double t)
                {
                    double x = c.Ax + dx * t, z = c.Az + dz * t;
                    return RoomHeights.PanelY(l, defaultY, x, z) - RoomHeights.PanelY(r, defaultY, x, z);
                }
                double d0 = D(t0), d1 = D(t1);
                var cutsAt = new List<double> { t0 };
                if (d0 * d1 < 0) cutsAt.Add(t0 + (t1 - t0) * d0 / (d0 - d1));
                cutsAt.Add(t1);
                for (int k = 0; k + 1 < cutsAt.Count; k++)
                {
                    double a = cutsAt[k], b = cutsAt[k + 1];
                    double dm = D((a + b) / 2);
                    if (Math.Abs(dm) < Tiny) continue;
                    bool leftHigher = dm > 0;
                    // Floor: the higher side owns it and it faces the lower side. Ceiling: the lower side owns it and it faces the higher side.
                    bool leftOwns = ceiling ? !leftHigher : leftHigher;
                    var owner = leftOwns ? l : r;
                    var other = leftOwns ? r : l;
                    bool facesLeft = ceiling ? leftHigher : !leftHigher;
                    if (parts.Count > 0 && parts[^1].Owner == owner && parts[^1].Other == other && Math.Abs(parts[^1].T1 - a) < Tiny)
                        parts[^1] = parts[^1] with { T1 = b };
                    else
                        parts.Add((a, b, owner, other, facesLeft));
                }
            }

            foreach (var (t0, t1, owner, other, facesLeft) in parts)
            {
                var points = new List<Vec3>();
                foreach (var (t, low) in new[] { (t0, true), (t1, true), (t1, false), (t0, false) })
                {
                    double x = c.Ax + dx * t, z = c.Az + dz * t;
                    double y1 = RoomHeights.PanelY(owner, defaultY, x, z), y2 = RoomHeights.PanelY(other, defaultY, x, z);
                    points.Add(new Vec3(x, low ? Math.Min(y1, y2) : Math.Max(y1, y2), z));
                }
                var polygon = Polygon3.Simplify(points);
                if (polygon.Count < 3) continue;
                double area = Polygon3.Area(polygon);
                if (area < Tiny) continue;
                string key = $"{owner.Id}~{other.Id}";
                used[key] = used.GetValueOrDefault(key) + 1;
                var normal = facesLeft ? new Vec3(nx, 0, nz) : new Vec3(-nx, 0, -nz);
                yield return new ShapeSurface($"{key}~{used[key]}", ceiling ? SurfaceKind.Ceiling : SurfaceKind.Floor,
                    owner.MaterialId ?? "", polygon, [], normal, area);
            }
        }
    }

    /// <summary>
    /// The cut line split into pieces at every crossing with a wall and with every other cut. Pieces are returned
    /// whether or not they are inside the room; callers probe each piece's middle.
    /// </summary>
    private static IEnumerable<(double T0, double T1)> Intervals(RoomGeometry g, CutLine c, List<CutLine> cuts)
    {
        var ts = new List<double>();
        foreach (var (a, b, _) in g.WallSegments())
        {
            double sa = c.Side(a.X, a.Z), sb = c.Side(b.X, b.Z);
            if (Math.Abs(sa) < Tiny && Math.Abs(sb) < Tiny) { ts.Add(Param(c, a.X, a.Z)); ts.Add(Param(c, b.X, b.Z)); continue; }
            if ((sa > 0 && sb > 0) || (sa < 0 && sb < 0)) continue;
            double t = sa / (sa - sb);
            ts.Add(Param(c, a.X + (b.X - a.X) * t, a.Z + (b.Z - a.Z) * t));
        }
        foreach (var other in cuts)
            if (!ReferenceEquals(other, c) && LineCross(c, other) is { } t) ts.Add(t);
        ts.Sort();
        for (int i = 0; i + 1 < ts.Count; i++)
            if (ts[i + 1] - ts[i] > Tiny) yield return (ts[i], ts[i + 1]);
    }

    /// <summary>Parameter t of (x, z) projected on the line A + t·(B − A).</summary>
    private static double Param(CutLine c, double x, double z)
    {
        double dx = c.Bx - c.Ax, dz = c.Bz - c.Az;
        return ((x - c.Ax) * dx + (z - c.Az) * dz) / (dx * dx + dz * dz);
    }

    /// <summary>Parameter on <paramref name="c"/> where it crosses <paramref name="other"/>, or null when parallel.</summary>
    private static double? LineCross(CutLine c, CutLine other)
    {
        double s0 = other.Side(c.Ax, c.Az), s1 = other.Side(c.Bx, c.Bz);
        if (Math.Abs(s0 - s1) < Tiny) return null;
        return s0 / (s0 - s1);
    }

    /// <summary>Parameter on segment a→b where it crosses the line, or null when parallel.</summary>
    public static double? CrossParam(double ax, double az, double bx, double bz, CutLine c)
    {
        double sa = c.Side(ax, az), sb = c.Side(bx, bz);
        if (Math.Abs(sa - sb) < Tiny) return null;
        return sa / (sa - sb);
    }

    /// <summary>The lowest floor and highest ceiling point: (0, height) for a flat room.</summary>
    public static (double Min, double Max) Extent(RoomGeometry g)
    {
        if (!g.HasPanels()) return (0, g.Height);
        var shape = Build(g);
        return (shape.MinY, shape.MaxY);
    }

    /// <summary>
    /// True when a cell grid can only follow the room as a staircase: an angled wall, a tilted panel, a cut that
    /// is not along x or z, or a turned box.
    /// </summary>
    public static bool IsStaircased(RoomGeometry g) =>
        g.HasAngledWalls()
        || g.Furniture.Any(f => f.IsAngled())
        || g.FloorAndCeilingPanels().Any(p => p.Plane?.IsTilted() == true)
        || Cuts(g.Floor).Concat(Cuts(g.Ceiling)).Any(c => Math.Abs(c.Ax - c.Bx) > 1e-9 && Math.Abs(c.Az - c.Bz) > 1e-9);

    // ── checks used by validation ────────────────────────────────────────────────────────────────────────────

    /// <summary>
    /// The points of the plan where the headroom (ceiling − floor) can be smallest or largest: it is linear on every
    /// cell of the arrangement of walls and cuts, so its extremes are at plan corners, cut × wall crossings and
    /// cut × cut crossings. Each point comes with the lowest ceiling and highest floor of the panels that touch it.
    /// </summary>
    public static IEnumerable<(double X, double Z, double Floor, double Ceiling)> CriticalPoints(RoomGeometry g)
    {
        var cuts = Cuts(g.Floor).Concat(Cuts(g.Ceiling)).ToList();
        var points = new List<(double X, double Z)>();
        foreach (var loop in g.Loops()) points.AddRange(loop.Vertices.Select(v => (v.X, v.Z)));
        foreach (var c in cuts)
        {
            foreach (var (a, b, _) in g.WallSegments())
                if (CrossParam(a.X, a.Z, b.X, b.Z, c) is { } t && t >= -Tiny && t <= 1 + Tiny)
                    points.Add((a.X + (b.X - a.X) * t, a.Z + (b.Z - a.Z) * t));
            foreach (var other in cuts)
                if (!ReferenceEquals(other, c) && LineCross(c, other) is { } t)
                    points.Add((c.Ax + (c.Bx - c.Ax) * t, c.Az + (c.Bz - c.Az) * t));
        }

        const double r = 1e-5;
        foreach (var (x, z) in points)
        {
            double floor = double.NegativeInfinity, ceiling = double.PositiveInfinity;
            for (int k = 0; k < 8; k++)
            {
                double px = x + r * Math.Cos(k * Math.PI / 4 + 0.1), pz = z + r * Math.Sin(k * Math.PI / 4 + 0.1);
                if (!g.IsInside(px, pz)) continue;
                floor = Math.Max(floor, g.FloorY(px, pz));
                ceiling = Math.Min(ceiling, g.CeilingY(px, pz));
            }
            if (!double.IsInfinity(floor)) yield return (x, z, floor, ceiling);
        }
    }
}
