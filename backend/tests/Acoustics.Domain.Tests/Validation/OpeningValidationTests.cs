using System.Text.Json;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Physics;
using Acoustics.Domain.Validation;
using static Acoustics.Domain.Tests.TestRooms;

namespace Acoustics.Domain.Tests.Validation;

/// <summary>Windows and doors in walls (schema v5): validation, JSON shape and absorption.</summary>
public sealed class OpeningValidationTests
{
    private readonly RoomValidator _validator = new(new RoomValidationOptions(MaxFloorAreaM2: 1000));

    private IReadOnlyList<ValidationError> Validate(RoomGeometry g) => _validator.Validate(g, TestRooms.Materials);

    /// <summary>The 6 × 4 × 3 m rectangle (w-1 runs (0,0) → (6,0)) with openings in wall w-1, schema v5.</summary>
    private static RoomGeometry WithOpenings(params Opening[] openings)
    {
        var g = Rectangle();
        return g with { SchemaVersion = 5, Walls = [g.Walls[0] with { Openings = openings }, .. g.Walls.Skip(1)] };
    }

    private static Opening Window(string id = "o-1", double offset = 1, double sill = 0.9, double width = 1.2, double height = 1.5) =>
        new(id, Opening.Window, "mat-glass", offset, sill, width, height);

    [Fact]
    public void Openings_inside_the_wall_are_valid_even_touching_its_edges()
    {
        Assert.Empty(Validate(WithOpenings(Window())));
        Assert.Empty(Validate(WithOpenings(new Opening("d", Opening.Door, "mat-glass", 0, 0, 6, 3))));
    }

    [Fact]
    public void Openings_need_schema_version_5() =>
        Assert.Single(Validate(WithOpenings(Window()) with { SchemaVersion = 4 }), e => e.Code == ErrorCodes.UnsupportedSchemaVersion);

    [Theory]
    [InlineData(5.5, 0.9, 1.2, 1.5)] // past the wall's end
    [InlineData(1, 2, 1.2, 1.5)]     // through the ceiling
    [InlineData(-0.1, 0.9, 1.2, 1.5)]
    [InlineData(1, 0.9, 0.05, 1.5)]
    public void Openings_that_do_not_fit_are_rejected(double offset, double sill, double width, double height)
    {
        var e = Assert.Single(Validate(WithOpenings(Window(offset: offset, sill: sill, width: width, height: height))));
        Assert.Equal(ErrorCodes.InvalidOpening, e.Code);
        Assert.Equal(["o-1", "w-1"], e.Ids);
    }

    [Fact]
    public void Unknown_kind_and_overlaps_are_rejected()
    {
        Assert.Contains(Validate(WithOpenings(Window() with { Kind = "Window" })), e => e.Code == ErrorCodes.InvalidOpening);
        Assert.Contains(Validate(WithOpenings(Window(), Window("o-2", offset: 1.5))), e => e.Code == ErrorCodes.OpeningOverlap);
        Assert.Empty(Validate(WithOpenings(Window(), Window("o-2", offset: 2.2)))); // touching is fine
    }

    [Fact]
    public void Opening_materials_must_exist_and_ids_be_unique()
    {
        Assert.Contains(Validate(WithOpenings(Window() with { MaterialId = "nope" })), e => e.Code == ErrorCodes.MaterialNotFound && e.Ids.Contains("o-1"));
        Assert.Contains(Validate(WithOpenings(Window("w-2"))), e => e.Code == ErrorCodes.DuplicateId);
    }

    [Fact]
    public void Column_walls_cannot_have_openings()
    {
        var g = Rectangle().WithColumn(Square(2, 1.5, 1));
        g = g with
        {
            SchemaVersion = 5,
            Holes = [g.Holes[0] with { Walls = [g.Holes[0].Walls[0] with { Openings = [Window(width: 0.5)] }, .. g.Holes[0].Walls.Skip(1)] }],
        };
        Assert.Contains(Validate(g), e => e.Code == ErrorCodes.InvalidOpening);
    }

    [Fact]
    public void A_wall_without_openings_has_no_openings_key_in_json()
    {
        var json = JsonSerializer.Serialize(Rectangle(), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.DoesNotContain("openings", json);
        var withOne = JsonSerializer.Serialize(WithOpenings(Window()), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Contains("\"openings\":[{\"id\":\"o-1\",\"kind\":\"window\"", withOne);
        Assert.DoesNotContain("\"area\"", withOne);
    }

    [Fact]
    public void A_window_replaces_wall_area_in_the_absorption()
    {
        // 2 × 2 m window (glass 0.18 at 500 Hz) in a concrete wall (0.02): A grows by 4 × (0.18 − 0.02) = 0.64 m².
        var plain = RoomModel.Build(Rectangle(), TestRooms.Materials);
        var withWindow = RoomModel.Build(WithOpenings(Window(width: 2, height: 2)), TestRooms.Materials);
        Assert.Equal(plain.TotalSurfaceArea, withWindow.TotalSurfaceArea, 9);
        Assert.Equal(0.64, withWindow.AbsorptionArea[2] - plain.AbsorptionArea[2], 9);
        var noAir = new double[Bands.Count];
        Assert.True(ReverbFormulas.Sabine(withWindow, noAir)[2] < ReverbFormulas.Sabine(plain, noAir)[2]);
    }
}
