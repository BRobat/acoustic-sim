using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;

namespace Acoustics.Domain.Validation;

/// <summary>Settings for <see cref="RoomValidator"/> that come from configuration.</summary>
public sealed record RoomValidationOptions(double MaxFloorAreaM2 = 10_000);

/// <summary>
/// Checks a geometry document against every rule in spec §4 and returns all problems at once
/// (not just the first), so the editor can highlight everything in one go.
/// </summary>
public sealed class RoomValidator(RoomValidationOptions options)
{
    /// <summary>Tolerance for "on the grid" and "touching" checks, in metres.</summary>
    public const double Eps = 1e-6;

    /// <summary>Minimum distance from a source/receiver to any surface (rule S1), in metres.</summary>
    public const double MinClearance = 0.1;

    public const double MinHeight = 0.5, MaxHeight = 50;
    public const double MinSnapStep = 0.01, MaxSnapStep = 1.0;
    public const double MinTemperatureC = -20, MaxTemperatureC = 50;
    public const double MinHeatmapSpacing = 0.05, MaxHeatmapSpacing = 5.0;

    /// <summary>Floor and ceiling panels: steepest tilt (degrees) and most panels per tree.</summary>
    public const double MaxTiltDeg = 60;
    public const int MaxPanelsPerTree = 64;

    /// <summary>Furniture: the smallest box side and the most boxes per room.</summary>
    public const double MinFurnitureSize = 0.05;
    public const int MaxFurniture = 200;

    public IReadOnlyList<ValidationError> Validate(RoomGeometry g, IReadOnlyDictionary<string, MaterialProps> visibleMaterials)
    {
        var errors = new List<ValidationError>();

        if (g.SchemaVersion < RoomGeometry.MinSchemaVersion || g.SchemaVersion > RoomGeometry.CurrentSchemaVersion) // X1
            errors.Add(new(ErrorCodes.UnsupportedSchemaVersion,
                $"Schema version {g.SchemaVersion} is not supported (expected {RoomGeometry.MinSchemaVersion} to {RoomGeometry.CurrentSchemaVersion})"));
        else if (g.SchemaVersion < 2 && g.Holes.Count > 0)
            errors.Add(new(ErrorCodes.UnsupportedSchemaVersion, "Columns (holes) need schema version 2"));
        else if (g.SchemaVersion < 3 && g.HasPanels())
            errors.Add(new(ErrorCodes.UnsupportedSchemaVersion, "Floor and ceiling panels need schema version 3"));
        else if (g.SchemaVersion < 4 && g.Furniture.Count > 0)
            errors.Add(new(ErrorCodes.UnsupportedSchemaVersion, "Furniture needs schema version 4"));
        else if (g.SchemaVersion < 5 && g.HasOpenings())
            errors.Add(new(ErrorCodes.UnsupportedSchemaVersion, "Windows and doors need schema version 5"));

        else if (g.SchemaVersion < 6 && g.Furniture.Any(f => f.FurnishingType != null || f.Rating != null))
            errors.Add(new(ErrorCodes.UnsupportedSchemaVersion, "Typed furnishings need schema version 6"));

        CheckDuplicateIds(g, errors);
        CheckPolygon(g, errors);
        bool panelsOk = CheckPanels(g, g.Floor, "floor", errors) & CheckPanels(g, g.Ceiling, "ceiling", errors);
        CheckHeightAndSize(g, errors);
        bool furnitureOk = CheckFurnitureShape(g, errors);

        // Headroom and furniture placement need sound loops and panel trees.
        if (panelsOk && !errors.Any(e => e.Code.StartsWith("geometry.", StringComparison.Ordinal)))
            CheckHeadroom(g, errors);
        if (panelsOk && furnitureOk && !errors.Any(e => e.Code.StartsWith("geometry.", StringComparison.Ordinal)))
            CheckFurniturePlacement(g, errors);
        if (panelsOk && !errors.Any(e => e.Code.StartsWith("geometry.", StringComparison.Ordinal)))
            CheckOpenings(g, errors);

        if (g.Panels.Count > 0) // G9
            errors.Add(new(ErrorCodes.PanelsNotSupported, "Free-standing panels are not supported yet",
                g.Panels.Select(p => p.Id).OfType<string>().ToArray()));

        // S1 needs a sound polygon and height; with geometry errors its results would only be noise.
        if (!errors.Any(e => e.Code.StartsWith("geometry.", StringComparison.Ordinal)))
            CheckPlacement(g, errors);

        CheckSources(g, errors);
        CheckMaterials(g, visibleMaterials, errors);
        CheckEnvironment(g, errors);
        CheckHeatmap(g, errors);

        return errors;
    }

    /// <summary>Validates and throws <see cref="Errors.DomainValidationException"/> if anything is wrong.</summary>
    public void ValidateOrThrow(RoomGeometry g, IReadOnlyDictionary<string, MaterialProps> visibleMaterials)
    {
        var errors = Validate(g, visibleMaterials);
        if (errors.Count > 0) throw new Errors.DomainValidationException(errors);
    }

    private static void CheckDuplicateIds(RoomGeometry g, List<ValidationError> errors)
    {
        var ids = g.Loops().SelectMany(l => l.Vertices.Select(v => v.Id).Concat(l.Walls.Select(w => w.Id)))
            .Concat(g.Floor.Nodes().Select(n => n.Id)).Concat(g.Ceiling.Nodes().Select(n => n.Id))
            .Concat(g.Furniture.Select(f => f.Id))
            .Concat(g.Loops().SelectMany(l => l.Walls).SelectMany(w => w.OpeningList()).Select(o => o.Id))
            .Concat(g.Sources.Select(s => s.Id))
            .Concat(g.Receivers.Select(r => r.Id));

        foreach (var dup in ids.GroupBy(id => id).Where(grp => grp.Count() > 1))
            errors.Add(new(ErrorCodes.DuplicateId, $"Id '{dup.Key}' is used more than once", dup.Key));
    }

    private static void CheckPolygon(RoomGeometry g, List<ValidationError> errors)
    {
        bool snapOk = g.SnapStep >= MinSnapStep - Eps && g.SnapStep <= MaxSnapStep + Eps;
        if (!snapOk)
            errors.Add(new(ErrorCodes.InvalidSnapStep, $"snapStep must be between {MinSnapStep} and {MaxSnapStep} m"));

        bool loopsOk = CheckLoop(g, g.Outline(), name: "The floor plan", hole: false, snapOk, errors);
        for (int k = 0; k < g.Holes.Count; k++)
            loopsOk &= CheckLoop(g, g.Holes[k], name: $"Column {k + 1}", hole: true, snapOk, errors);
        if (!loopsOk || g.Holes.Count == 0) return;

        CheckLoopsApart(g, errors);
        CheckHolesInside(g, errors);
    }

    /// <summary>G1, G3, G4, G5 within the loop and G6 for one loop. Returns false when its walls can't be paired with its vertices.</summary>
    private static bool CheckLoop(RoomGeometry g, WallLoop loop, string name, bool hole, bool snapOk, List<ValidationError> errors)
    {
        var v = loop.Vertices;
        int n = v.Count;

        // G1
        if (n < 3)
        {
            errors.Add(new(ErrorCodes.TooFewVertices, $"{name} needs at least 3 vertices (has {n})", loop.Walls.Select(w => w.Id).ToArray()));
            return false;
        }
        if (loop.Walls.Count != n)
        {
            errors.Add(new(ErrorCodes.WallCountMismatch, $"{name} has {loop.Walls.Count} walls for {n} vertices"));
            return false;
        }

        // G2 (axis-aligned walls only) was removed on 2026-12-04: walls may have any angle.
        if (snapOk)
        {
            foreach (var (a, b, wall) in loop.Segments()) // G3
            {
                double length = Math.Sqrt((b.X - a.X) * (b.X - a.X) + (b.Z - a.Z) * (b.Z - a.Z));
                if (length < g.SnapStep - Eps)
                    errors.Add(new(ErrorCodes.WallTooShort, $"Wall {wall.Id} is shorter than {g.SnapStep} m", wall.Id));
            }

            foreach (var vertex in v.Where(p => !OnGrid(p.X, g.SnapStep) || !OnGrid(p.Z, g.SnapStep))) // G4
                errors.Add(new(ErrorCodes.OffGrid, $"Vertex {vertex.Id} is not on the {g.SnapStep} m grid", vertex.Id));
        }

        CheckSelfIntersection(loop, errors); // G5

        // G6: the air is on the left of every wall: outer loop counter-clockwise, holes clockwise.
        double area = PolygonMath.SignedArea(v);
        if (hole ? area >= -Eps : area <= Eps)
            errors.Add(new(ErrorCodes.Orientation, hole
                ? $"{name} must be clockwise (negative signed area)"
                : "The floor plan must be counter-clockwise (positive signed area)",
                hole ? loop.Walls.Select(w => w.Id).ToArray() : []));
        return true;
    }

    private static bool OnGrid(double value, double step) =>
        Math.Abs(value - Math.Round(value / step) * step) <= Eps;

    private static void CheckSelfIntersection(WallLoop loop, List<ValidationError> errors)
    {
        var v = loop.Vertices;
        int n = v.Count;

        for (int i = 0; i < n; i++)
        {
            var (a, b) = (v[i], v[(i + 1) % n]);
            for (int j = i + 1; j < n; j++)
            {
                var (c, d) = (v[j], v[(j + 1) % n]);
                bool adjacent = j == i + 1 || (i == 0 && j == n - 1);

                bool bad;
                if (adjacent)
                {
                    // Neighbours share one endpoint. They may continue straight (G8) or turn by any angle,
                    // but must not fold back onto each other (parallel and opposite: a zero-width spike).
                    var (first, second) = j == i + 1 ? ((a, b), (c, d)) : ((c, d), (a, b));
                    double ux = first.Item2.X - first.Item1.X, uz = first.Item2.Z - first.Item1.Z;
                    double wx = second.Item2.X - second.Item1.X, wz = second.Item2.Z - second.Item1.Z;
                    double lengths = Math.Sqrt((ux * ux + uz * uz) * (wx * wx + wz * wz));
                    double cross = ux * wz - uz * wx, dot = ux * wx + uz * wz;
                    bad = Math.Abs(cross) <= Eps * lengths && dot < 0;
                }
                else
                {
                    bad = PolygonMath.SegmentsIntersectOrTouch(a, b, c, d, Eps);
                }

                if (bad)
                {
                    var (wi, wj) = (loop.Walls[i].Id, loop.Walls[j].Id);
                    errors.Add(new(ErrorCodes.SelfIntersection, $"Walls {wi} and {wj} intersect", wi, wj));
                }
            }
        }
    }

    /// <summary>G5 across loops: no wall of one loop touches or crosses a wall of another.</summary>
    private static void CheckLoopsApart(RoomGeometry g, List<ValidationError> errors)
    {
        var loops = g.Loops().ToList();
        for (int p = 0; p < loops.Count; p++)
            for (int q = p + 1; q < loops.Count; q++)
                foreach (var (a, b, wi) in loops[p].Segments())
                    foreach (var (c, d, wj) in loops[q].Segments())
                        if (PolygonMath.SegmentsIntersectOrTouch(a, b, c, d, Eps))
                            errors.Add(new(ErrorCodes.SelfIntersection, $"Walls {wi.Id} and {wj.Id} intersect", wi.Id, wj.Id));
    }

    /// <summary>
    /// Every hole lies inside the outer loop and outside every other hole. Loops that pass G5 don't touch, so one
    /// corner decides. The error lists the column's wall ids.
    /// </summary>
    private static void CheckHolesInside(RoomGeometry g, List<ValidationError> errors)
    {
        for (int k = 0; k < g.Holes.Count; k++)
        {
            var corner = g.Holes[k].Vertices[0];
            bool inside = PolygonMath.Contains(g.Vertices, corner.X, corner.Z)
                && !g.Holes.Where((_, j) => j != k).Any(o => PolygonMath.Contains(o.Vertices, corner.X, corner.Z));
            if (!inside)
                errors.Add(new(ErrorCodes.HoleOutside, $"Column {k + 1} is not inside the room",
                    g.Holes[k].Walls.Select(w => w.Id).ToArray()));
        }
    }

    /// <summary>
    /// The shape of one floor or ceiling panel tree: every split has a cut and two children, every panel a material,
    /// cuts are on the grid and not degenerate, tilts are within range. Returns false when the tree can't be used.
    /// </summary>
    private static bool CheckPanels(RoomGeometry g, PanelNode root, string name, List<ValidationError> errors)
    {
        bool ok = true;
        bool snapOk = g.SnapStep >= MinSnapStep - Eps && g.SnapStep <= MaxSnapStep + Eps;
        int leaves = 0;
        foreach (var node in root.Nodes())
        {
            if (node.IsSplit())
            {
                var c = node.Cut!;
                if (node.Left is null || node.Right is null)
                {
                    errors.Add(new(ErrorCodes.InvalidPanel, $"Split {node.Id} of the {name} needs a left and a right part", node.Id));
                    ok = false;
                }
                if (!double.IsFinite(c.Ax + c.Az + c.Bx + c.Bz) || c.Length() < Eps)
                {
                    errors.Add(new(ErrorCodes.InvalidCut, $"The cut of {node.Id} needs two different points", node.Id));
                    ok = false;
                }
                else if (snapOk && !(OnGrid(c.Ax, g.SnapStep) && OnGrid(c.Az, g.SnapStep) && OnGrid(c.Bx, g.SnapStep) && OnGrid(c.Bz, g.SnapStep)))
                    errors.Add(new(ErrorCodes.CutOffGrid, $"The cut of {node.Id} is not on the {g.SnapStep} m grid", node.Id));
                continue;
            }

            leaves++;
            if (string.IsNullOrEmpty(node.MaterialId))
            {
                errors.Add(new(ErrorCodes.InvalidPanel, $"Panel {node.Id} of the {name} has no material", node.Id));
                ok = false;
            }
            if (node.Plane is { } plane)
            {
                if (!double.IsFinite(plane.Y) || Math.Abs(plane.Y) > MaxHeight || !double.IsFinite(plane.TiltDeg))
                {
                    errors.Add(new(ErrorCodes.HeightOutOfRange, $"Panel {node.Id} must be between {-MaxHeight} and {MaxHeight} m", node.Id));
                    ok = false;
                }
                if (Math.Abs(plane.TiltDeg) > MaxTiltDeg + Eps)
                {
                    errors.Add(new(ErrorCodes.TiltOutOfRange, $"Panel {node.Id} may tilt at most {MaxTiltDeg}°", node.Id));
                    ok = false;
                }
                if (plane.Hinge is { } h && (!double.IsFinite(h.Ax + h.Az + h.Bx + h.Bz) || h.Length() < Eps))
                {
                    errors.Add(new(ErrorCodes.InvalidCut, $"The hinge of {node.Id} needs two different points", node.Id));
                    ok = false;
                }
            }
        }
        if (leaves > MaxPanelsPerTree)
        {
            errors.Add(new(ErrorCodes.InvalidPanel, $"The {name} has {leaves} panels (at most {MaxPanelsPerTree})"));
            ok = false;
        }
        return ok;
    }

    /// <summary>
    /// The ceiling stays at least <see cref="MinHeight"/> above the floor everywhere, and the room is at most
    /// <see cref="MaxHeight"/> tall from its lowest floor to its highest ceiling.
    /// </summary>
    private static void CheckHeadroom(RoomGeometry g, List<ValidationError> errors)
    {
        if (!g.HasPanels()) return; // a flat room: G7 already covers it
        var points = RoomShape.CriticalPoints(g).ToList();
        if (points.Count == 0) return;

        var low = points.MinBy(p => p.Ceiling - p.Floor);
        if (low.Ceiling - low.Floor < MinHeight - Eps)
        {
            var ids = new[] { g.Floor.LeafAt(low.X, low.Z).Id, g.Ceiling.LeafAt(low.X, low.Z).Id };
            errors.Add(new(ErrorCodes.Headroom,
                $"The ceiling is only {low.Ceiling - low.Floor:0.##} m above the floor at ({low.X:0.##}, {low.Z:0.##}); it must be at least {MinHeight} m", ids));
        }

        double extent = points.Max(p => p.Ceiling) - points.Min(p => p.Floor);
        if (extent > MaxHeight + Eps)
            errors.Add(new(ErrorCodes.HeightOutOfRange, $"From the lowest floor to the highest ceiling the room is {extent:0.#} m; at most {MaxHeight} m"));
    }

    /// <summary>Each box on its own: finite position, sides of at least <see cref="MinFurnitureSize"/>, a material.</summary>
    private static bool CheckFurnitureShape(RoomGeometry g, List<ValidationError> errors)
    {
        bool ok = true;
        if (g.Furniture.Count > MaxFurniture)
        {
            errors.Add(new(ErrorCodes.InvalidFurniture, $"The room has {g.Furniture.Count} boxes (at most {MaxFurniture})"));
            ok = false;
        }
        foreach (var f in g.Furniture)
        {
            string? problem =
                !double.IsFinite(f.X + f.Z + f.YawDeg) ? $"Box {f.Id} needs a finite position and rotation" :
                !(f.Elevation >= 0 && f.Elevation <= MaxHeight) ? $"Box {f.Id} must be between 0 and {MaxHeight} m above the floor" :
                !(f.Width >= MinFurnitureSize - Eps && f.Depth >= MinFurnitureSize - Eps && f.Height >= MinFurnitureSize - Eps)
                    ? $"Box {f.Id} must be at least {MinFurnitureSize} m in every direction" :
                !(f.Width <= MaxHeight && f.Depth <= MaxHeight && f.Height <= MaxHeight)
                    ? $"Box {f.Id} must be at most {MaxHeight} m in every direction" :
                f.FurnishingType is { } type && (string.IsNullOrWhiteSpace(type) || type.Length > 64)
                    ? $"Box {f.Id} needs a furnishing type" :
                f.Rating is { } rating && (f.FurnishingType is null || string.IsNullOrWhiteSpace(rating.Source) ||
                    rating.AbsorptionArea is not { Length: 6 } || rating.AbsorptionArea.Any(a => !double.IsFinite(a) || a < 0))
                    ? $"Box {f.Id} needs a type, source and six non-negative absorption areas" :
                string.IsNullOrEmpty(f.MaterialId) ? $"Box {f.Id} has no material" :
                null;
            if (problem is null) continue;
            errors.Add(new(ErrorCodes.InvalidFurniture, problem, f.Id));
            ok = false;
        }
        return ok;
    }

    /// <summary>
    /// Every box stands inside the room (no wall or column runs through it; touching a wall is fine), takes up no
    /// space another box takes (touching is fine, so boxes may rest on each other) and stays below the ceiling.
    /// </summary>
    private static void CheckFurniturePlacement(RoomGeometry g, List<ValidationError> errors)
    {
        var boxes = g.Furniture;
        for (int i = 0; i < boxes.Count; i++)
        {
            var f = boxes[i];
            var crossed = g.WallSegments().Where(w => FurnitureLayout.SegmentEnters(f, w.A.X, w.A.Z, w.B.X, w.B.Z)).Select(w => w.Wall.Id).ToList();
            if (crossed.Count > 0 || !g.IsInside(f.X, f.Z))
            {
                errors.Add(new(ErrorCodes.FurnitureOutside, $"Box {f.Id} must stand inside the room, clear of walls and columns",
                    [f.Id, .. crossed]));
                continue;
            }

            for (int j = i + 1; j < boxes.Count; j++)
                if (g.Collide(f, boxes[j]))
                    errors.Add(new(ErrorCodes.FurnitureOverlap, $"Boxes {f.Id} and {boxes[j].Id} overlap", f.Id, boxes[j].Id));

            double top = g.Extent(f).Top, ceiling = g.CeilingOver(f);
            if (top > ceiling - Eps)
                errors.Add(new(ErrorCodes.FurnitureCeiling,
                    $"Box {f.Id} reaches {top:0.##} m but the ceiling above it is at {ceiling:0.##} m", f.Id));
        }
    }

    private void CheckHeightAndSize(RoomGeometry g, List<ValidationError> errors)
    {
        if (!(g.Height >= MinHeight && g.Height <= MaxHeight)) // G7
            errors.Add(new(ErrorCodes.HeightOutOfRange, $"Height must be between {MinHeight} and {MaxHeight} m"));

        if (g.Loops().All(l => l.Vertices.Count >= 3))
        {
            double area = g.FloorArea();
            if (area > options.MaxFloorAreaM2)
                errors.Add(new(ErrorCodes.TooLarge, $"Floor area {area:0.#} m² exceeds the maximum of {options.MaxFloorAreaM2:0.#} m²"));
        }
    }

    private static void CheckPlacement(RoomGeometry g, List<ValidationError> errors)
    {
        var points = g.Sources.Select(s => (s.Id, Kind: "Source", s.Position))
            .Concat(g.Receivers.Select(r => (r.Id, Kind: "Receiver", r.Position)));

        RoomShape? shape = null;
        foreach (var (id, kind, p) in points)
        {
            // Inside a column, inside a box, under the floor or above the ceiling counts as outside the room.
            if (!g.ContainsPoint(p))
            {
                string where = g.IsInside(p.X, p.Z) && g.BoxContaining(p) is { } box && p.Y > g.FloorY(p.X, p.Z)
                    && p.Y < g.CeilingY(p.X, p.Z) ? $"inside box {box.Id}" : "outside the room";
                errors.Add(new(ErrorCodes.OutsideRoom, $"{kind} {id} is {where}", id));
                continue;
            }

            // Flat empty rooms keep the exact v2 rule; with panels or furniture every surface counts.
            double clearance = g.HasPanels() || g.Furniture.Count > 0
                ? (shape ??= RoomShape.Build(g)).Clearance(p)
                : Math.Min(Math.Min(p.Y, g.Height - p.Y), g.DistanceToWalls(p.X, p.Z));

            if (clearance < MinClearance - Eps)
                errors.Add(new(ErrorCodes.TooCloseToSurface, $"{kind} {id} is closer than {MinClearance} m to a surface", id));
        }
    }

    private static void CheckSources(RoomGeometry g, List<ValidationError> errors) // S2
    {
        foreach (var s in g.Sources)
        {
            string? problem =
                !Enum.IsDefined(s.Pattern) ? $"Source {s.Id} has an unknown pattern" :
                !Enum.IsDefined(s.Level.Spectrum) ? $"Source {s.Id} has an unknown spectrum" :
                s.Level.Spectrum == SpectrumPreset.Custom && s.Level.BandsDb?.Count != Bands.Count
                    ? $"Source {s.Id} needs {Bands.Count} band levels for a Custom spectrum" :
                null;

            if (problem is not null)
                errors.Add(new(ErrorCodes.InvalidSourceLevel, problem, s.Id));
        }
    }

    private static void CheckMaterials(
        RoomGeometry g, IReadOnlyDictionary<string, MaterialProps> materials, List<ValidationError> errors)
    {
        var surfacesByMaterial = g.Loops().SelectMany(l => l.Walls)
            .Concat(g.FloorAndCeilingPanels().Where(p => !string.IsNullOrEmpty(p.MaterialId)).Select(p => new SurfaceRef(p.Id, p.MaterialId!)))
            .Concat(g.Furniture.Where(f => !string.IsNullOrEmpty(f.MaterialId)).Select(f => new SurfaceRef(f.Id, f.MaterialId)))
            .Concat(g.Loops().SelectMany(l => l.Walls).SelectMany(w => w.OpeningList())
                .Where(o => !string.IsNullOrEmpty(o.MaterialId)).Select(o => new SurfaceRef(o.Id, o.MaterialId)))
            .GroupBy(s => s.MaterialId);

        foreach (var group in surfacesByMaterial)
        {
            var surfaceIds = group.Select(s => s.Id).ToArray();
            if (!materials.TryGetValue(group.Key, out var material)) // M1
            {
                errors.Add(new(ErrorCodes.MaterialNotFound,
                    $"Material '{group.Key}' used by {string.Join(", ", surfaceIds)} was not found", surfaceIds));
                continue;
            }
            errors.AddRange(MaterialValidator.Validate(material)); // M2
        }
    }

    /// <summary>Smallest window or door side, in metres.</summary>
    public const double MinOpeningSize = 0.1;

    /// <summary>
    /// O1: each opening is a sane rectangle with a material, inside its wall's polygon; O2: openings in one wall do
    /// not overlap; O3: only walls of the outer loop have openings.
    /// </summary>
    private static void CheckOpenings(RoomGeometry g, List<ValidationError> errors)
    {
        foreach (var hole in g.Holes)
            foreach (var w in hole.Walls.Where(w => w.OpeningList().Count > 0))
                errors.Add(new(ErrorCodes.InvalidOpening, "Windows and doors can only be in the outer walls",
                    w.OpeningList().Select(o => o.Id).Append(w.Id).ToArray()));

        if (!g.HasOpenings()) return;
        var polygons = RoomShape.Build(g).Surfaces.Where(s => s.Kind == SurfaceKind.Wall).ToDictionary(s => s.Id, s => s.Polygon);
        var outline = g.Outline();
        foreach (var (a, b, wall) in outline.Segments())
        {
            var list = wall.OpeningList();
            if (list.Count == 0) continue;
            double length = Math.Sqrt((b.X - a.X) * (b.X - a.X) + (b.Z - a.Z) * (b.Z - a.Z));
            double ux = (b.X - a.X) / length, uz = (b.Z - a.Z) / length;
            var uy = polygons.TryGetValue(wall.Id, out var poly)
                ? poly.Select(p => ((p.X - a.X) * ux + (p.Z - a.Z) * uz, p.Y)).ToArray()
                : [];

            foreach (var o in list)
            {
                string? problem =
                    !new[] { o.Offset, o.Sill, o.Width, o.Height }.All(double.IsFinite) ? "its size and position must be numbers"
                    : o.Kind is not (Opening.Window or Opening.Door) ? "its kind must be 'window' or 'door'"
                    : o.Width < MinOpeningSize - Eps || o.Height < MinOpeningSize - Eps ? $"its sides must be at least {MinOpeningSize} m"
                    : o.Offset < -Eps || o.Sill < -Eps ? "it must start inside the wall"
                    : string.IsNullOrEmpty(o.MaterialId) ? "it has no material"
                    : !Corners(o).All(c => InsideOrOnEdge(c, uy)) ? "it does not fit inside the wall"
                    : null;
                if (problem is not null)
                    errors.Add(new(ErrorCodes.InvalidOpening, $"Opening {o.Id} in wall {wall.Id}: {problem}", o.Id, wall.Id));
            }

            for (int i = 0; i < list.Count; i++)
                for (int j = i + 1; j < list.Count; j++)
                    if (Overlap(list[i], list[j]))
                        errors.Add(new(ErrorCodes.OpeningOverlap, $"Openings {list[i].Id} and {list[j].Id} overlap", list[i].Id, list[j].Id, wall.Id));
        }

        static (double U, double Y)[] Corners(Opening o) =>
            [(o.Offset, o.Sill), (o.Offset + o.Width, o.Sill), (o.Offset + o.Width, o.Sill + o.Height), (o.Offset, o.Sill + o.Height)];

        static bool Overlap(Opening p, Opening q) =>
            p.Offset < q.Offset + q.Width - Eps && q.Offset < p.Offset + p.Width - Eps &&
            p.Sill < q.Sill + q.Height - Eps && q.Sill < p.Sill + p.Height - Eps;
    }

    /// <summary>Point in a polygon in a wall's (u, y) plane, counting points on (or within 1e-6 m of) its edges as inside.</summary>
    private static bool InsideOrOnEdge((double U, double Y) p, (double U, double Y)[] poly)
    {
        if (poly.Length < 3) return false;
        bool inside = false;
        for (int i = 0, j = poly.Length - 1; i < poly.Length; j = i++)
        {
            var (a, b) = (poly[i], poly[j]);
            if (SegmentDistance(p, a, b) <= Eps) return true;
            if ((a.Y > p.Y) != (b.Y > p.Y) && p.U < (b.U - a.U) * (p.Y - a.Y) / (b.Y - a.Y) + a.U) inside = !inside;
        }
        return inside;
    }

    private static double SegmentDistance((double U, double Y) p, (double U, double Y) a, (double U, double Y) b)
    {
        double du = b.U - a.U, dy = b.Y - a.Y, len2 = du * du + dy * dy;
        double t = len2 == 0 ? 0 : Math.Clamp(((p.U - a.U) * du + (p.Y - a.Y) * dy) / len2, 0, 1);
        return Math.Sqrt(Math.Pow(p.U - (a.U + du * t), 2) + Math.Pow(p.Y - (a.Y + dy * t), 2));
    }

    private static void CheckEnvironment(RoomGeometry g, List<ValidationError> errors) // E1
    {
        var e = g.Environment;
        if (!(e.TemperatureC >= MinTemperatureC && e.TemperatureC <= MaxTemperatureC))
            errors.Add(new(ErrorCodes.EnvironmentOutOfRange, $"Temperature must be between {MinTemperatureC} and {MaxTemperatureC} °C"));
        if (!(e.HumidityPct >= 0 && e.HumidityPct <= 100))
            errors.Add(new(ErrorCodes.EnvironmentOutOfRange, "Relative humidity must be between 0 and 100 %"));
        if (e.BackgroundNoiseDb is null || e.BackgroundNoiseDb.Count != Bands.Count)
            errors.Add(new(ErrorCodes.EnvironmentOutOfRange, $"Background noise needs {Bands.Count} band levels"));
    }

    private static void CheckHeatmap(RoomGeometry g, List<ValidationError> errors)
    {
        // The heatmap height is above the local floor; it must fit under the ceiling somewhere.
        var h = g.Heatmap;
        double headroom = g.Height;
        if (g.HasPanels() && !errors.Any(e => e.Code.StartsWith("geometry.", StringComparison.Ordinal)))
            headroom = RoomShape.CriticalPoints(g).Select(p => p.Ceiling - p.Floor).DefaultIfEmpty(g.Height).Max();
        if (!(h.HeightM > 0 && h.HeightM < headroom))
            errors.Add(new(ErrorCodes.HeatmapOutOfRange, "Heatmap height must be between the floor and the ceiling"));
        if (h.SpacingM is { } spacing && !(spacing >= MinHeatmapSpacing && spacing <= MaxHeatmapSpacing))
            errors.Add(new(ErrorCodes.HeatmapOutOfRange, $"Heatmap spacing must be between {MinHeatmapSpacing} and {MaxHeatmapSpacing} m"));
    }
}
