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
    /// <summary>Tolerance for "on the grid", "axis-aligned" and "touching" checks, in metres.</summary>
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

        if (g.SchemaVersion != RoomGeometry.CurrentSchemaVersion)
            errors.Add(new(ErrorCodes.UnsupportedSchemaVersion, $"Schema version {g.SchemaVersion} is not supported (expected {RoomGeometry.CurrentSchemaVersion})"));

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
        var ids = g.Vertices.Select(v => v.Id)
            .Concat(g.Walls.Select(w => w.Id))
            .Append(g.Floor.Id).Append(g.Ceiling.Id)
            .Concat(g.Sources.Select(s => s.Id))
            .Concat(g.Receivers.Select(r => r.Id));

        foreach (var dup in ids.GroupBy(id => id).Where(grp => grp.Count() > 1))
            errors.Add(new(ErrorCodes.DuplicateId, $"Id '{dup.Key}' is used more than once", dup.Key));
    }

    private static void CheckPolygon(RoomGeometry g, List<ValidationError> errors)
    {
        var v = g.Vertices;
        int n = v.Count;

        // G1
        if (n < 4)
        {
            errors.Add(new(ErrorCodes.TooFewVertices, $"The floor plan needs at least 4 vertices (has {n})"));
            return;
        }
        if (g.Walls.Count != n)
        {
            errors.Add(new(ErrorCodes.WallCountMismatch, $"There are {g.Walls.Count} walls for {n} vertices"));
            return;
        }

        bool snapOk = g.SnapStep >= MinSnapStep - Eps && g.SnapStep <= MaxSnapStep + Eps;
        if (!snapOk)
            errors.Add(new(ErrorCodes.InvalidSnapStep, $"snapStep must be between {MinSnapStep} and {MaxSnapStep} m"));

        bool allRectilinear = true;
        for (int i = 0; i < n; i++)
        {
            var (a, b, wall) = (v[i], v[(i + 1) % n], g.Walls[i]);
            double dx = Math.Abs(b.X - a.X), dz = Math.Abs(b.Z - a.Z);

            if (dx > Eps && dz > Eps) // G2
            {
                allRectilinear = false;
                errors.Add(new(ErrorCodes.NotRectilinear, $"Wall {wall.Id} is not axis-aligned", wall.Id));
            }
            else if (snapOk && dx + dz < g.SnapStep - Eps) // G3 (for an axis-aligned wall, length = dx + dz)
            {
                errors.Add(new(ErrorCodes.WallTooShort, $"Wall {wall.Id} is shorter than {g.SnapStep} m", wall.Id));
            }
        }

        if (snapOk) // G4
        {
            foreach (var vertex in v.Where(p => !OnGrid(p.X, g.SnapStep) || !OnGrid(p.Z, g.SnapStep)))
                errors.Add(new(ErrorCodes.OffGrid, $"Vertex {vertex.Id} is not on the {g.SnapStep} m grid", vertex.Id));
        }

        if (allRectilinear) // G5 (the box test below is exact only for axis-aligned segments)
            CheckSelfIntersection(g, errors);

        if (PolygonMath.SignedArea(v) <= Eps) // G6
            errors.Add(new(ErrorCodes.Orientation, "The floor plan must be counter-clockwise (positive signed area)"));
    }

    private static bool OnGrid(double value, double step) =>
        Math.Abs(value - Math.Round(value / step) * step) <= Eps;

    private static void CheckSelfIntersection(RoomGeometry g, List<ValidationError> errors)
    {
        var v = g.Vertices;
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
                    // Neighbours share one endpoint. They may continue straight (G8) or turn,
                    // but must not fold back onto each other.
                    var (first, second) = j == i + 1 ? ((a, b), (c, d)) : ((c, d), (a, b));
                    double dot = (first.Item2.X - first.Item1.X) * (second.Item2.X - second.Item1.X)
                               + (first.Item2.Z - first.Item1.Z) * (second.Item2.Z - second.Item1.Z);
                    bad = dot < -Eps;
                }
                else
                {
                    // An axis-aligned segment equals its bounding box, so "boxes overlap" = "segments intersect or touch".
                    bad = Math.Min(a.X, b.X) <= Math.Max(c.X, d.X) + Eps && Math.Min(c.X, d.X) <= Math.Max(a.X, b.X) + Eps
                       && Math.Min(a.Z, b.Z) <= Math.Max(c.Z, d.Z) + Eps && Math.Min(c.Z, d.Z) <= Math.Max(a.Z, b.Z) + Eps;
                }

                if (bad)
                {
                    var (wi, wj) = (g.Walls[i].Id, g.Walls[j].Id);
                    errors.Add(new(ErrorCodes.SelfIntersection, $"Walls {wi} and {wj} intersect", wi, wj));
                }
            }
        }
    }

    private void CheckHeightAndSize(RoomGeometry g, List<ValidationError> errors)
    {
        if (!(g.Height >= MinHeight && g.Height <= MaxHeight)) // G7
            errors.Add(new(ErrorCodes.HeightOutOfRange, $"Height must be between {MinHeight} and {MaxHeight} m"));

        if (g.Vertices.Count >= 3)
        {
            double area = Math.Abs(PolygonMath.SignedArea(g.Vertices));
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
            bool inside = p.Y > 0 && p.Y < g.Height && PolygonMath.Contains(g.Vertices, p.X, p.Z);
            if (!inside)
            {
                errors.Add(new(ErrorCodes.OutsideRoom, $"{kind} {id} is outside the room", id));
                continue;
            }

            double clearance = Math.Min(p.Y, g.Height - p.Y);
            for (int i = 0; i < g.Vertices.Count; i++)
                clearance = Math.Min(clearance,
                    PolygonMath.DistanceToSegment(g.Vertices[i], g.Vertices[(i + 1) % g.Vertices.Count], p.X, p.Z));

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
        var surfacesByMaterial = g.Walls.Append(g.Floor).Append(g.Ceiling)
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
