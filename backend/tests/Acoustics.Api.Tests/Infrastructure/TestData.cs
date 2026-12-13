using System.Text.Json.Nodes;
using Acoustics.Infrastructure.Persistence;

namespace Acoustics.Api.Tests.Infrastructure;

/// <summary>Request bodies written as raw JSON, exactly as the frontend would send them.</summary>
public static class TestData
{
    public static readonly string Concrete = BuiltInMaterials.ConcretePainted.ToString();
    public static readonly string Carpet = BuiltInMaterials.CarpetOnConcrete.ToString();
    public static readonly string Tile = BuiltInMaterials.AcousticTile.ToString();

    /// <summary>The spec §3.2 example room (6 × 4 × 3 m) using built-in materials.</summary>
    public static JsonObject Geometry(double width = 6, string? wallMaterial = null, string sourceName = "Speaker L")
    {
        var wall = wallMaterial ?? Concrete;
        return new JsonObject
        {
            ["schemaVersion"] = 1,
            ["height"] = 3.0,
            ["snapStep"] = 0.1,
            ["vertices"] = new JsonArray(
                Vertex("v-1", 0, 0), Vertex("v-2", width, 0), Vertex("v-3", width, 4), Vertex("v-4", 0, 4)),
            ["walls"] = new JsonArray(Wall("w-1", wall), Wall("w-2", wall), Wall("w-3", wall), Wall("w-4", wall)),
            ["floor"] = new JsonObject { ["id"] = "floor", ["materialId"] = Carpet },
            ["ceiling"] = new JsonObject { ["id"] = "ceiling", ["materialId"] = Tile },
            ["panels"] = new JsonArray(),
            ["sources"] = new JsonArray(new JsonObject
            {
                ["id"] = "s-1", ["name"] = sourceName,
                ["position"] = new JsonObject { ["x"] = 1.0, ["y"] = 1.5, ["z"] = 1.0 },
                ["pattern"] = "Cardioid", ["yawDeg"] = 45, ["pitchDeg"] = 0,
                ["level"] = new JsonObject { ["overallDb"] = 90, ["spectrum"] = "Pink", ["bandsDb"] = null },
            }),
            ["receivers"] = new JsonArray(new JsonObject
            {
                ["id"] = "r-1", ["name"] = "Seat A",
                ["position"] = new JsonObject { ["x"] = 4.0, ["y"] = 1.2, ["z"] = 2.5 },
            }),
            ["environment"] = new JsonObject
            {
                ["temperatureC"] = 20, ["humidityPct"] = 50,
                ["backgroundNoiseDb"] = new JsonArray(40, 35, 30, 25, 20, 18),
            },
            ["heatmap"] = new JsonObject { ["heightM"] = 1.2, ["spacingM"] = 0.25 },
        };
    }

    /// <summary>The §3.2 room with its corner (6,4) cut off at 45°: w-3 runs from (6,2) to (4,4).</summary>
    public static JsonObject AngledGeometry(string sourceName = "Speaker L")
    {
        var g = Geometry(sourceName: sourceName);
        g["vertices"] = new JsonArray(Vertex("v-1", 0, 0), Vertex("v-2", 6, 0), Vertex("v-3", 6, 2), Vertex("v-4", 4, 4), Vertex("v-5", 0, 4));
        g["walls"] = new JsonArray(Wall("w-1", Concrete), Wall("w-2", Concrete), Wall("w-3", Concrete), Wall("w-4", Concrete), Wall("w-5", Concrete));
        return g;
    }

    /// <summary>
    /// The §3.2 room with a 1 × 1 m column from (2, 2) to (3, 3): schema version 2. The column's corners are listed
    /// clockwise unless <paramref name="counterClockwise"/> is set (then the backend should reverse them).
    /// </summary>
    public static JsonObject ColumnGeometry(bool counterClockwise = false, double columnX = 2, string? columnMaterial = null)
    {
        var g = Geometry();
        g["schemaVersion"] = 2;
        double x = columnX;
        var corners = counterClockwise
            ? new[] { (x, 2.0), (x + 1, 2.0), (x + 1, 3.0), (x, 3.0) }
            : new[] { (x, 2.0), (x, 3.0), (x + 1, 3.0), (x + 1, 2.0) };
        g["holes"] = new JsonArray(new JsonObject
        {
            ["vertices"] = new JsonArray(corners.Select((c, i) => (JsonNode)Vertex($"c-v-{i + 1}", c.Item1, c.Item2)).ToArray()),
            ["walls"] = new JsonArray(corners.Select((_, i) => (JsonNode)Wall($"c-w-{i + 1}", columnMaterial ?? Concrete)).ToArray()),
        });
        return g;
    }

    /// <summary>
    /// The §3.2 room with schema version 3 panels: the floor's right half (x &gt; 3) raised 0.3 m in foam (or
    /// <paramref name="panelMaterial"/>), and the ceiling tilted 10° upwards from a hinge along x = 0.
    /// </summary>
    public static JsonObject PanelGeometry(string? panelMaterial = null)
    {
        var g = Geometry();
        g["schemaVersion"] = 3;
        g["floor"] = new JsonObject
        {
            ["id"] = "fs",
            ["cut"] = new JsonObject { ["ax"] = 3.0, ["az"] = 0.0, ["bx"] = 3.0, ["bz"] = 4.0 },
            ["left"] = new JsonObject { ["id"] = "floor", ["materialId"] = Carpet },
            ["right"] = new JsonObject
            {
                ["id"] = "stage", ["materialId"] = panelMaterial ?? Carpet,
                ["plane"] = new JsonObject { ["y"] = 0.3, ["tiltDeg"] = 0.0 },
            },
        };
        g["ceiling"] = new JsonObject
        {
            ["id"] = "ceiling", ["materialId"] = Tile,
            ["plane"] = new JsonObject
            {
                ["y"] = 3.0, ["tiltDeg"] = 10.0,
                ["hinge"] = new JsonObject { ["ax"] = 0.0, ["az"] = 4.0, ["bx"] = 0.0, ["bz"] = 0.0 },
            },
        };
        return g;
    }

    /// <summary>
    /// The §3.2 room with one schema version 4 box: 1.2 × 0.6 m, 0.75 m tall, centred at (3, 3), turned 15°, in
    /// carpet (or <paramref name="boxMaterial"/>). <paramref name="x"/> moves it.
    /// </summary>
    public static JsonObject FurnitureGeometry(string? boxMaterial = null, double x = 3)
    {
        var g = Geometry();
        g["schemaVersion"] = 4;
        g["furniture"] = new JsonArray(new JsonObject
        {
            ["id"] = "box-1", ["name"] = "Sofa", ["materialId"] = boxMaterial ?? Carpet,
            ["x"] = x, ["z"] = 3.0, ["width"] = 1.2, ["depth"] = 0.6, ["height"] = 0.75, ["yawDeg"] = 15.0,
        }, new JsonObject
        {
            // A shelf floating over it (no "elevation" on the first box: 0 is left out).
            ["id"] = "box-2", ["name"] = "Shelf", ["materialId"] = boxMaterial ?? Carpet,
            ["x"] = x, ["z"] = 3.0, ["width"] = 1.0, ["depth"] = 0.3, ["height"] = 0.05, ["yawDeg"] = 15.0, ["elevation"] = 1.2,
        });
        return g;
    }

    /// <summary>The 6 × 4 m room with a window in wall 1 and a door in wall 3 (schema v5).</summary>
    public static JsonObject OpeningGeometry()
    {
        var g = Geometry();
        g["schemaVersion"] = 5;
        var walls = g["walls"]!.AsArray();
        walls[0]!["openings"] = new JsonArray(new JsonObject
        {
            ["id"] = "win-1", ["kind"] = "window", ["materialId"] = BuiltInMaterials.Glass.ToString(),
            ["offset"] = 1.0, ["sill"] = 0.9, ["width"] = 1.2, ["height"] = 1.5,
        });
        walls[2]!["openings"] = new JsonArray(new JsonObject
        {
            ["id"] = "door-1", ["kind"] = "door", ["materialId"] = BuiltInMaterials.WoodPanel.ToString(),
            ["offset"] = 0.3, ["sill"] = 0.0, ["width"] = 0.9, ["height"] = 2.0,
        });
        return g;
    }

    public static JsonObject Material(string name = "My foam", double alpha = 0.5, double scattering = 0.2) => new()
    {
        ["name"] = name,
        ["category"] = "Absorber",
        ["absorption"] = new JsonArray(alpha, alpha, alpha, alpha, alpha, alpha),
        ["scattering"] = scattering,
    };

    private static JsonObject Vertex(string id, double x, double z) => new() { ["id"] = id, ["x"] = x, ["z"] = z };
    private static JsonObject Wall(string id, string material) => new() { ["id"] = id, ["materialId"] = material };
}
