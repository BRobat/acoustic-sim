using System.Text.Json;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;
using Acoustics.Domain.Simulation;
using Acoustics.Solvers;
using Acoustics.Solvers.Geometric;
using Acoustics.Solvers.Settings;
using Acoustics.Solvers.Metrics;

// Run from the repository root. Generate geometry and results together so they cannot drift.
var json = new JsonSerializerOptions(JsonSerializerDefaults.Web) { WriteIndented = true };
var library = JsonDocument.Parse(File.ReadAllText("shared/materials/library.json")).RootElement;
var materials = library.GetProperty("materials").EnumerateArray().ToDictionary(
    x => x.GetProperty("key").GetString()!,
    x => new MaterialProps(x.GetProperty("key").GetString()!, x.GetProperty("name").GetString()!,
        x.GetProperty("absorption").Deserialize<double[]>()!, x.GetProperty("scattering").GetDouble()));
if (args.Contains("--serve"))
{
    var byId = library.GetProperty("materials").EnumerateArray().ToDictionary(
        x => x.GetProperty("id").GetString()!, x => materials[x.GetProperty("key").GetString()!]);
    byId["reflector"] = new("reflector", "Ideal reflector", new double[6], 0);
    await DemoServer.Run(byId);
    return;
}
const string wall = "plaster-on-masonry", wood = "plywood-panelling";
bool living = args.Contains("--living");
const double length = 5.6, height = 2.8;
double width = living ? 4.4 : 4.8;

Vec3[] speakers = [new(1.35, 1, 0.72), new(4.25, 1, 0.72)];
Vec3[] seats = [new(2.8, 1.15, 3.65), new(3.65, 1.15, 3.65)];
Furniture console = new("console", "Media cabinet", wood, 2.8, 0.36, 1.95, 0.46, 0.52);
Furniture shelf = new("shelf", "Bookcase", wood, 1.95, 1.95, 1.35, 0.36, 1.9);
Furniture[][] layouts = [[], [console, shelf], [console, shelf with { X = 0.25, Z = 2.4, YawDeg = -90 }]];
if (living)
{
    // Treat unrated furnishings as reflective obstructions without assigning absorption ratings.
    materials["reflector"] = new("reflector", "Ideal reflector", new double[6], 0);
    speakers = [new(5.15, 1, 1.41), new(5.15, 1, 2.99)];
    seats = [new(2.02, 1.15, 0.68)];
    Furniture[] pair = [
        new("speaker-left", "Left speaker", wood, 5.15, 1.10, 0.44, 0.42, 1.2, 0),
        new("speaker-right", "Right speaker", wood, 5.15, 3.30, 0.44, 0.42, 1.2, 180)
    ];
    layouts = [pair, [
        new("sofa", "Sofa", "reflector", 0.66, 2.38, 2.68, 1, 0.9, -90),
        new("table", "Coffee table", wood, 2.08, 2.46, 1.35, 0.76, 0.39, -90),
        new("armchair", "Armchair", "reflector", 2.02, 0.68, 0.94, 0.9, 0.88, 131),
        new("bookshelf-full", "Bookshelf", "reflector", 4.98, 0.24, 1.05, 0.36, 2.04),
        .. pair
    ]];
}
var results = new List<object>();

// Check the metric independently with three impulses, split 80 ms after a delayed onset.
var impulses = new float[6 * 200];
impulses[25] = 4;
impulses[104] = 1;
impulses[106] = 1;
var reference = new EchogramMetrics(200, 0.001).Compute(impulses, 0.025, new double[6], [true, false, false, false, false, false]);
if (reference.Bands.C80[0] is not double db || Math.Abs(db - 10 * Math.Log10(5)) > 1e-6)
    throw new Exception("C80 reference mismatch");

foreach (var furniture in layouts)
{
    var channels = new List<object>();
    foreach (var source in speakers)
    {
        var g = new RoomGeometry(4, height, 0.01,
            [new("v1", 0, 0), new("v2", length, 0), new("v3", length, width), new("v4", 0, width)],
            [new("w1", wall), new("w2", wall), new("w3", wall), new("w4", wall)],
            new("floor", "parquet-on-concrete"), new("ceiling", wall), [],
            [new("s", "Speaker", source, SourcePattern.Omni, 0, 0, new(90, SpectrumPreset.Pink, null))],
            seats.Select((p, i) => new Receiver($"r{i}", "Seat", p)).ToArray(),
            new(20, 50, [40, 35, 30, 25, 20, 18]), new(1.2), Furniture: furniture);
        if (living)
            g = g with
            {
                SchemaVersion = 5,
                Walls = [
                    new("w1", wall, [new("window", "window", "glass-ordinary-window", 1.3, 0.45, 3, 2)]),
                    g.Walls[1],
                    new("w3", wall, [new("door", "door", wood, 2.35, 0, 0.9, 2)]),
                    g.Walls[3]
                ]
            };
        var room = RoomModel.Build(g, materials);
        var output = DemoServer.Solve(g, room, default);
        var images = new ImageSources(g, room, g.Sources[0], 0);
        channels.Add(output.Metadata.Receivers.Select((r, i) =>
        {
            var direct = images.ArrivalsAt(seats[i]).Any();
            if (direct != (living || furniture != layouts[1] || source != speakers[0]))
                throw new Exception("Unexpected direct path");
            var bands = r.Bands.C80.Select(v => Math.Round(v ?? throw new Exception("Missing C80"), 2)).ToArray();
            Console.WriteLine($"{results.Count} {source.X} {i} {direct} {bands[3]}");
            return new { direct, bands };
        }).ToArray());
    }
    results.Add(new { furniture, channels });
}
File.WriteAllText(living ? "shared/living-audio.json" : "shared/listening.json", JsonSerializer.Serialize(new { length, width, height, speakers, seats, results }, json) + "\n");
