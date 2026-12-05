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

    public IReadOnlyList<ValidationError> Validate(RoomGeometry g, IReadOnlyDictionary<string, MaterialProps> visibleMaterials)
    {
        var errors = new List<ValidationError>();

        if (g.SchemaVersion < RoomGeometry.MinSchemaVersion || g.SchemaVersion > RoomGeometry.CurrentSchemaVersion) // X1
            errors.Add(new(ErrorCodes.UnsupportedSchemaVersion,
                $"Schema version {g.SchemaVersion} is not supported (expected {RoomGeometry.MinSchemaVersion} to {RoomGeometry.CurrentSchemaVersion})"));
        else if (g.SchemaVersion < 2 && g.Holes.Count > 0)
            errors.Add(new(ErrorCodes.UnsupportedSchemaVersion, "Columns (holes) need schema version 2"));

        CheckDuplicateIds(g, errors);
        CheckPolygon(g, errors);
        CheckHeightAndSize(g, errors);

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
            .Append(g.Floor.Id).Append(g.Ceiling.Id)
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

        foreach (var (id, kind, p) in points)
        {
            // Inside a column counts as outside the room.
            bool inside = p.Y > 0 && p.Y < g.Height && g.IsInside(p.X, p.Z);
            if (!inside)
            {
                errors.Add(new(ErrorCodes.OutsideRoom, $"{kind} {id} is outside the room", id));
                continue;
            }

            double clearance = Math.Min(Math.Min(p.Y, g.Height - p.Y), g.DistanceToWalls(p.X, p.Z));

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
        var surfacesByMaterial = g.Loops().SelectMany(l => l.Walls).Append(g.Floor).Append(g.Ceiling)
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
        var h = g.Heatmap;
        if (!(h.HeightM > 0 && h.HeightM < g.Height))
            errors.Add(new(ErrorCodes.HeatmapOutOfRange, "Heatmap height must be between the floor and the ceiling"));
        if (h.SpacingM is { } spacing && !(spacing >= MinHeatmapSpacing && spacing <= MaxHeatmapSpacing))
            errors.Add(new(ErrorCodes.HeatmapOutOfRange, $"Heatmap spacing must be between {MinHeatmapSpacing} and {MaxHeatmapSpacing} m"));
    }
}
