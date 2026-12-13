using Acoustics.Domain;
using Acoustics.Domain.Errors;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;
using Acoustics.Domain.Validation;

namespace Acoustics.Domain.Tests.Validation;

/// <summary>One test (or theory) per rule in spec §4.</summary>
public sealed class RoomValidatorTests
{
    private readonly RoomValidator _validator = new(new RoomValidationOptions(MaxFloorAreaM2: 1000));

    private IReadOnlyList<ValidationError> Validate(RoomGeometry g, IReadOnlyDictionary<string, MaterialProps>? materials = null) =>
        _validator.Validate(g, materials ?? TestRooms.Materials);

    private static ValidationError Single(IReadOnlyList<ValidationError> errors, string code) =>
        Assert.Single(errors, e => e.Code == code);

    // ── Valid rooms ──────────────────────────────────────────────

    [Fact]
    public void Spec_example_rectangle_is_valid() => Assert.Empty(Validate(TestRooms.Rectangle()));

    [Fact]
    public void L_shaped_room_is_valid() => Assert.Empty(Validate(TestRooms.LShape()));

    [Fact] // G1, G2 removed: a triangle with an angled wall
    public void Triangle_is_valid() => Assert.Empty(Validate(TestRooms.FromPoints([(0, 0), (6, 0), (0, 4)])));

    [Fact] // angled walls (2026-12-04)
    public void Room_with_angled_walls_is_valid()
    {
        // A trapezoid-ish room: w-3 runs at 45°, w-4 at a shallow angle.
        var g = TestRooms.FromPoints([(0, 0), (6, 0), (6, 2), (4, 4), (0, 4.3)]);
        Assert.Empty(Validate(g));
    }

    [Fact] // G5: no minimum angle between neighbours
    public void Sharp_corner_is_allowed()
    {
        // The corner at (6,0) is only about 9.5°. (The default receiver lies outside this thin room; only geometry matters here.)
        var g = TestRooms.FromPoints([(0, 0), (6, 0), (0, 1)]);
        Assert.DoesNotContain(Validate(g), e => e.Code.StartsWith("geometry.", StringComparison.Ordinal));
    }

    [Fact] // G8
    public void Collinear_consecutive_walls_are_allowed()
    {
        var g = TestRooms.FromPoints([(0, 0), (3, 0), (6, 0), (6, 4), (0, 4)]);
        Assert.Empty(Validate(g));
    }

    // ── Geometry ─────────────────────────────────────────────────

    [Fact] // G1
    public void Fewer_than_three_vertices_is_rejected()
    {
        var g = TestRooms.FromPoints([(0, 0), (6, 0)]);
        Single(Validate(g), ErrorCodes.TooFewVertices);
    }

    [Fact] // G1
    public void Wall_count_must_match_vertex_count()
    {
        var g = TestRooms.Rectangle();
        g = g with { Walls = g.Walls.Take(3).ToArray() };
        Single(Validate(g), ErrorCodes.WallCountMismatch);
    }

    [Fact] // G3
    public void Wall_shorter_than_snap_step_is_rejected()
    {
        // A repeated vertex makes a zero-length wall (w-2).
        var g = TestRooms.FromPoints([(0, 0), (6, 0), (6, 0), (6, 4), (0, 4)]);
        var error = Single(Validate(g), ErrorCodes.WallTooShort);
        Assert.Equal(["w-2"], error.Ids);
    }

    [Fact] // G3 uses the true length, not dx + dz
    public void Short_angled_wall_is_rejected()
    {
        // w-1 from (0,0) to (0.06,0.06): dx + dz = 0.12 but the length is only 0.085 (< 0.1). Off the grid, so G4 fires too.
        var g = TestRooms.FromPoints([(0, 0), (0.06, 0.06), (6, 0.06), (6, 4), (0, 4)]);
        var error = Single(Validate(g), ErrorCodes.WallTooShort);
        Assert.Equal(["w-1"], error.Ids);
    }

    [Fact] // G4
    public void Vertex_off_the_snap_grid_is_rejected()
    {
        var g = TestRooms.FromPoints([(0, 0), (6.05, 0), (6.05, 4), (0, 4)]);
        var errors = Validate(g).Where(e => e.Code == ErrorCodes.OffGrid).SelectMany(e => e.Ids);
        Assert.Equal(["v-2", "v-3"], errors);
    }

    [Fact] // G5: crossing walls
    public void Crossing_walls_are_rejected()
    {
        // w-4 runs from (1,3) down to (1,-1), crossing w-1 at (1,0).
        var g = TestRooms.FromPoints([(0, 0), (3, 0), (3, 3), (1, 3), (1, -1), (0, -1)]);
        var error = Assert.Single(Validate(g), e => e.Code == ErrorCodes.SelfIntersection);
        Assert.Equal(["w-1", "w-4"], error.Ids);
    }

    [Fact] // G5: touching walls
    public void Walls_that_touch_at_a_point_are_rejected()
    {
        // Two lobes pinched together at (3,3).
        var g = TestRooms.FromPoints([(0, 0), (3, 0), (3, 3), (6, 3), (6, 6), (3, 6), (3, 3), (0, 3)]);
        Assert.Contains(Validate(g), e => e.Code == ErrorCodes.SelfIntersection);
    }

    [Fact] // G5: angled walls crossing (a bow tie)
    public void Crossing_angled_walls_are_rejected()
    {
        // w-2 (4,0)→(0,4) and w-4 (4,4)→(0,0) cross at (2,2).
        var g = TestRooms.FromPoints([(0, 0), (4, 0), (0, 4), (4, 4)]);
        Assert.Contains(Validate(g), e => e.Code == ErrorCodes.SelfIntersection && e.Ids.SequenceEqual(["w-2", "w-4"]));
    }

    [Fact] // G5: a corner touching a non-adjacent angled wall
    public void Corner_touching_an_angled_wall_is_rejected()
    {
        // The corner (2,2) lies on w-1, which runs from (0,0) to (4,4).
        var g = TestRooms.FromPoints([(0, 0), (4, 4), (0, 4), (2, 2), (0, 3)]);
        Assert.Contains(Validate(g), e => e.Code == ErrorCodes.SelfIntersection && e.Ids.Contains("w-1"));
    }

    [Fact] // G5: angled walls that only come close are fine
    public void Angled_walls_whose_boxes_overlap_but_do_not_touch_are_allowed()
    {
        // w-4 (5,4)→(1,1) and w-6 (1,4)→(0,4) are not neighbours. Their bounding boxes meet at (1,4), which the old
        // axis-aligned box test treated as touching, but the walls are 2.4 m apart.
        var g = TestRooms.FromPoints([(0, 0), (6, 0), (6, 4), (5, 4), (1, 1), (1, 4), (0, 4)]);
        Assert.DoesNotContain(Validate(g), e => e.Code.StartsWith("geometry.", StringComparison.Ordinal));
    }

    [Fact] // G5: a wall folding back onto its neighbour
    public void Wall_folding_back_onto_its_neighbour_is_rejected()
    {
        var g = TestRooms.FromPoints([(0, 0), (6, 0), (6, 4), (0, 4), (0, 1), (0, 2)]);
        Assert.Contains(Validate(g), e => e.Code == ErrorCodes.SelfIntersection && e.Ids.SequenceEqual(["w-4", "w-5"]));
    }

    [Fact] // G6
    public void Clockwise_loop_is_rejected()
    {
        var g = TestRooms.FromPoints([(0, 0), (0, 4), (6, 4), (6, 0)]);
        Single(Validate(g), ErrorCodes.Orientation);
    }

    [Theory] // G7
    [InlineData(0.4)]
    [InlineData(51)]
    public void Height_out_of_range_is_rejected(double height)
    {
        var g = TestRooms.Rectangle() with { Height = height };
        Assert.Contains(Validate(g), e => e.Code == ErrorCodes.HeightOutOfRange);
    }

    [Fact] // G7
    public void Floor_area_over_the_maximum_is_rejected()
    {
        var small = new RoomValidator(new RoomValidationOptions(MaxFloorAreaM2: 20));
        var errors = small.Validate(TestRooms.Rectangle(), TestRooms.Materials); // 24 m²
        Single(errors, ErrorCodes.TooLarge);
    }

    [Fact] // G9
    public void Panels_are_not_supported_yet()
    {
        var g = TestRooms.Rectangle() with { Panels = [new Panel("p-1")] };
        Assert.Equal(["p-1"], Single(Validate(g), ErrorCodes.PanelsNotSupported).Ids);
    }

    [Fact]
    public void Unsupported_schema_version_is_rejected()
    {
        var g = TestRooms.Rectangle() with { SchemaVersion = RoomGeometry.CurrentSchemaVersion + 1 };
        Single(Validate(g), ErrorCodes.UnsupportedSchemaVersion);
    }

    [Fact] // X1: v2 without holes is fine too
    public void Schema_version_2_without_holes_is_valid() =>
        Assert.Empty(Validate(TestRooms.Rectangle() with { SchemaVersion = 2 }));

    [Fact] // X1: holes need v2
    public void Holes_in_a_version_1_document_are_rejected()
    {
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(3, 1, 1)) with { SchemaVersion = 1 };
        Single(Validate(g), ErrorCodes.UnsupportedSchemaVersion);
    }

    [Fact]
    public void Duplicate_ids_are_rejected()
    {
        var g = TestRooms.Rectangle();
        g = g with { Receivers = [.. g.Receivers, new Receiver("s-1", "Clash", new Vec3(3, 1.2, 2))] };
        Assert.Equal(["s-1"], Single(Validate(g), ErrorCodes.DuplicateId).Ids);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-0.1)]
    [InlineData(2)]
    public void Snap_step_out_of_range_is_rejected(double snap)
    {
        var g = TestRooms.Rectangle() with { SnapStep = snap };
        Single(Validate(g), ErrorCodes.InvalidSnapStep);
    }

    // ── Columns (holes, schema version 2) ────────────────────────

    [Fact]
    public void Room_with_a_column_is_valid()
    {
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(3, 1, 1));
        Assert.Empty(Validate(g));
    }

    [Fact]
    public void Room_with_an_angled_column_is_valid()
    {
        // A diamond: every wall at 45°.
        var g = TestRooms.Rectangle().WithColumn([(4, 1), (3.5, 1.5), (4, 2), (4.5, 1.5)]);
        Assert.Empty(Validate(g));
    }

    [Fact] // G1/G3/G4 per loop
    public void Column_loop_rules_are_checked_per_loop()
    {
        Assert.Contains(Validate(TestRooms.Rectangle().WithColumn([(3, 1), (3, 2)])), e => e.Code == ErrorCodes.TooFewVertices);

        var offGrid = TestRooms.Rectangle().WithColumn([(3, 1), (3, 2), (4.05, 2), (4.05, 1)]);
        Assert.Equal(["c1-v-3", "c1-v-4"], Validate(offGrid).Where(e => e.Code == ErrorCodes.OffGrid).SelectMany(e => e.Ids));

        var shortWall = TestRooms.Rectangle().WithColumn([(3, 1), (3, 2), (4, 2), (4, 1), (4, 1)]);
        Assert.Equal(["c1-w-4"], Single(Validate(shortWall), ErrorCodes.WallTooShort).Ids);
    }

    [Fact] // G5 within a hole
    public void Self_intersecting_column_is_rejected()
    {
        var g = TestRooms.Rectangle().WithColumn([(3, 1), (3, 2), (4, 1), (4, 2)]); // a bow tie
        Assert.Contains(Validate(g), e => e.Code == ErrorCodes.SelfIntersection && e.Ids.All(id => id.StartsWith("c1-w-")));
    }

    [Fact] // G5 across loops
    public void Column_touching_the_outer_wall_is_rejected()
    {
        // The column's right side lies on w-2 (x = 6).
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(5, 1, 1));
        var errors = Validate(g);
        Assert.Contains(errors, e => e.Code == ErrorCodes.SelfIntersection && e.Ids.Contains("w-2") && e.Ids.Contains("c1-w-3"));
        Assert.DoesNotContain(errors, e => e.Code == ErrorCodes.HoleOutside);
    }

    [Fact] // G5 across loops
    public void Column_crossing_the_outer_wall_is_rejected()
    {
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(5.5, 1, 1));
        Assert.Contains(Validate(g), e => e.Code == ErrorCodes.SelfIntersection && e.Ids.Contains("w-2"));
    }

    [Fact] // G5 across loops
    public void Two_columns_touching_at_a_corner_are_rejected()
    {
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(3, 1, 1)).WithColumn(TestRooms.Square(4, 2, 1));
        Assert.Contains(Validate(g), e => e.Code == ErrorCodes.SelfIntersection
            && e.Ids.Any(id => id.StartsWith("c1-")) && e.Ids.Any(id => id.StartsWith("c2-")));
    }

    [Fact]
    public void Column_outside_the_room_is_rejected()
    {
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(7, 1, 1));
        var error = Single(Validate(g), ErrorCodes.HoleOutside);
        Assert.Equal(["c1-w-1", "c1-w-2", "c1-w-3", "c1-w-4"], error.Ids);
    }

    [Fact]
    public void Column_inside_another_column_is_rejected()
    {
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(2.5, 0.5, 3)).WithColumn(TestRooms.Square(3, 1, 1));
        var error = Single(Validate(g), ErrorCodes.HoleOutside);
        Assert.All(error.Ids, id => Assert.StartsWith("c2-", id));
    }

    [Fact] // G6
    public void Counter_clockwise_column_is_rejected()
    {
        var g = TestRooms.Rectangle().WithColumn([(3, 1), (4, 1), (4, 2), (3, 2)]);
        var error = Single(Validate(g), ErrorCodes.Orientation);
        Assert.Contains("c1-w-1", error.Ids);
    }

    [Fact] // X2
    public void Column_ids_must_be_unique_across_loops()
    {
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(3, 1, 1));
        g = g with { Holes = [g.Holes[0] with { Walls = [new SurfaceRef("w-1", "mat-concrete"), .. g.Holes[0].Walls.Skip(1)] }] };
        Assert.Equal(["w-1"], Single(Validate(g), ErrorCodes.DuplicateId).Ids);
    }

    [Fact] // M1
    public void Column_wall_material_must_exist()
    {
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(3, 1, 1), materialId: "mat-missing");
        Assert.Equal(["c1-w-1", "c1-w-2", "c1-w-3", "c1-w-4"], Single(Validate(g), ErrorCodes.MaterialNotFound).Ids);
    }

    [Fact] // S1
    public void Source_inside_a_column_is_outside_the_room()
    {
        // The default source stands at (1, 1.5, 1).
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(0.5, 0.5, 1));
        Assert.Equal(["s-1"], Single(Validate(g), ErrorCodes.OutsideRoom).Ids);
    }

    [Fact] // S1: clearance includes column walls
    public void Source_closer_than_10cm_to_a_column_is_rejected()
    {
        var g = TestRooms.Rectangle().WithColumn(TestRooms.Square(1.1, 0.5, 1));
        Assert.Empty(Validate(g)); // exactly 0.1 m
        g = g with { Sources = [TestRooms.Source("s-1", 1.05, 1.5, 1.0)] };
        Assert.Equal(["s-1"], Single(Validate(g), ErrorCodes.TooCloseToSurface).Ids);
    }

    [Fact] // G7: the area limit uses the floor without the columns
    public void Floor_area_limit_excludes_columns()
    {
        // 40 × 25.1 = 1004 m² > 1000, minus a 2 × 2 column = 1000 m².
        var room = TestRooms.FromPoints([(0, 0), (40, 0), (40, 25.1), (0, 25.1)]);
        Assert.Contains(Validate(room), e => e.Code == ErrorCodes.TooLarge);
        Assert.DoesNotContain(Validate(room.WithColumn(TestRooms.Square(20, 10, 2))), e => e.Code == ErrorCodes.TooLarge);
    }

    // ── Placement ────────────────────────────────────────────────

    [Fact]
    public void Source_in_the_cut_out_corner_of_an_L_is_outside()
    {
        var g = TestRooms.LShape() with { Sources = [TestRooms.Source("s-1", 4.5, 1.5, 4.5)] };
        Assert.Equal(["s-1"], Single(Validate(g), ErrorCodes.OutsideRoom).Ids);
    }

    [Theory]
    [InlineData(1.0, 0.0, 1.0)]  // on the floor
    [InlineData(1.0, 3.0, 1.0)]  // on the ceiling
    [InlineData(1.0, 3.5, 1.0)]  // above the ceiling
    [InlineData(-1.0, 1.5, 1.0)] // outside the floor plan
    public void Source_outside_the_room_is_rejected(double x, double y, double z)
    {
        var g = TestRooms.Rectangle() with { Sources = [TestRooms.Source("s-1", x, y, z)] };
        Single(Validate(g), ErrorCodes.OutsideRoom);
    }

    [Theory]
    [InlineData(0.05, 1.5, 2.0)] // 5 cm from wall w-4
    [InlineData(3.0, 0.05, 2.0)] // 5 cm above the floor
    [InlineData(3.0, 2.95, 2.0)] // 5 cm below the ceiling
    public void Receiver_closer_than_10cm_to_a_surface_is_rejected(double x, double y, double z)
    {
        var g = TestRooms.Rectangle() with { Receivers = [new Receiver("r-1", "Seat", new Vec3(x, y, z))] };
        Assert.Equal(["r-1"], Single(Validate(g), ErrorCodes.TooCloseToSurface).Ids);
    }

    [Fact]
    public void Exactly_10cm_from_a_wall_is_allowed()
    {
        var g = TestRooms.Rectangle() with { Receivers = [new Receiver("r-1", "Seat", new Vec3(0.1, 1.2, 2))] };
        Assert.Empty(Validate(g));
    }

    [Fact]
    public void Placement_is_not_checked_when_the_polygon_is_broken()
    {
        var g = TestRooms.FromPoints([(0, 0), (0, 4), (6, 4), (6, 0)]); // clockwise
        g = g with { Sources = [TestRooms.Source("s-1", 50, 1.5, 50)] };
        Assert.DoesNotContain(Validate(g), e => e.Code.StartsWith("placement.", StringComparison.Ordinal));
    }

    // ── Sources (S2) ────────────────────────────────────────────

    [Theory]
    [InlineData(null)]
    [InlineData(new double[] { 1, 2, 3 })]
    public void Custom_spectrum_needs_six_band_levels(double[]? bands)
    {
        var g = TestRooms.Rectangle();
        var s = g.Sources[0] with { Level = new SourceLevel(90, SpectrumPreset.Custom, bands) };
        Single(Validate(g with { Sources = [s] }), ErrorCodes.InvalidSourceLevel);
    }

    [Fact]
    public void Unknown_pattern_is_rejected()
    {
        var g = TestRooms.Rectangle();
        var s = g.Sources[0] with { Pattern = (SourcePattern)99 };
        Single(Validate(g with { Sources = [s] }), ErrorCodes.InvalidSourceLevel);
    }

    // ── Materials (M1, M2) ──────────────────────────────────────

    [Fact]
    public void Unknown_material_is_rejected_with_every_surface_that_uses_it()
    {
        var g = TestRooms.Rectangle();
        g = g with { Walls = [.. g.Walls.Take(2).Select(w => w with { MaterialId = "mat-missing" }), .. g.Walls.Skip(2)] };
        Assert.Equal(["w-1", "w-2"], Single(Validate(g), ErrorCodes.MaterialNotFound).Ids);
    }

    [Theory]
    [InlineData(new double[] { 0.1, 0.1, 0.1, 0.1, 0.1, 1.0 }, 0.5)]  // α = 1 > 0.99
    [InlineData(new double[] { 0.1, 0.1, 0.1, 0.1, -0.1, 0.1 }, 0.5)] // α < 0
    [InlineData(new double[] { 0.1, 0.1, 0.1, 0.1, 0.1 }, 0.5)]       // 5 bands
    [InlineData(new double[] { 0.1, 0.1, 0.1, 0.1, 0.1, 0.1 }, 1.5)]  // s > 1
    public void Material_values_out_of_range_are_rejected(double[] absorption, double scattering)
    {
        var materials = new Dictionary<string, MaterialProps>(TestRooms.Materials)
        {
            ["mat-concrete"] = new("mat-concrete", "Bad", absorption, scattering),
        };
        Assert.Contains(Validate(TestRooms.Rectangle(), materials), e => e.Code == ErrorCodes.MaterialOutOfRange);
    }

    // ── Environment (E1) and heatmap ────────────────────────────

    [Theory]
    [InlineData(60, 50, 6)]
    [InlineData(-25, 50, 6)]
    [InlineData(20, 101, 6)]
    [InlineData(20, -1, 6)]
    [InlineData(20, 50, 5)]
    public void Environment_out_of_range_is_rejected(double t, double rh, int noiseBands)
    {
        var env = new EnvironmentSettings(t, rh, Enumerable.Repeat(30.0, noiseBands).ToArray());
        Single(Validate(TestRooms.Rectangle() with { Environment = env }), ErrorCodes.EnvironmentOutOfRange);
    }

    [Theory]
    [InlineData(0.0, 0.25)]
    [InlineData(3.0, 0.25)]
    [InlineData(1.2, 0.01)]
    [InlineData(1.2, 10)]
    public void Heatmap_out_of_range_is_rejected(double height, double spacing)
    {
        var g = TestRooms.Rectangle() with { Heatmap = new HeatmapSettings(height, spacing) };
        Single(Validate(g), ErrorCodes.HeatmapOutOfRange);
    }

    // ── Several errors at once ──────────────────────────────────

    [Fact]
    public void All_errors_are_reported_together()
    {
        var g = TestRooms.Rectangle() with
        {
            Height = 100,
            Environment = new EnvironmentSettings(99, 50, [40, 35, 30, 25, 20, 18]),
        };
        var codes = Validate(g).Select(e => e.Code).ToHashSet();
        Assert.Contains(ErrorCodes.HeightOutOfRange, codes);
        Assert.Contains(ErrorCodes.EnvironmentOutOfRange, codes);
    }

    [Fact]
    public void ValidateOrThrow_throws_with_all_errors()
    {
        var g = TestRooms.Rectangle() with { Height = 100 };
        var ex = Assert.Throws<DomainValidationException>(() => _validator.ValidateOrThrow(g, TestRooms.Materials));
        Assert.Contains(ex.Errors, e => e.Code == ErrorCodes.HeightOutOfRange);
    }
}
