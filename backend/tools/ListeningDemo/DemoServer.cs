using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using System.Text.Json.Serialization;
using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Materials;
using Acoustics.Domain.Simulation;
using Acoustics.Domain.Validation;
using Acoustics.Solvers;
using Acoustics.Solvers.Geometric;
using Acoustics.Solvers.Settings;

internal static class DemoServer
{
    internal record Cover(string Id, string Material, double Area);
    internal record Comparison(RoomGeometry Room, Cover[] Covers);

    // Keep precomputed references and manual comparisons on identical settings.
    internal static SimulationOutput Solve(RoomGeometry g, RoomModel room, CancellationToken ct)
    {
        var settings = SettingsResolver.Resolve(SimulationPreset.Standard, null, g, room, new(1, 0.02, 64, 0), null).Settings
            with
        { RayCount = 100000, IsmOrder = 2, IrLengthS = 2.5, HeatmapSpacingM = 2 };
        return new GeometricSolver().Run(new SimulationInput(g, room, settings), new Progress<SolverProgress>(), ct);
    }

    internal static Task Run(Dictionary<string, MaterialProps> materials)
    {
        var root = Path.GetFullPath("frontend/dist/acoustic-sim/browser");
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { WebRootPath = root });
        builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 65536);
        builder.Services.ConfigureHttpJsonOptions(o =>
        {
            o.SerializerOptions.Converters.Add(new JsonStringEnumConverter());
            o.SerializerOptions.RespectNullableAnnotations = true;
            o.SerializerOptions.RespectRequiredConstructorParameters = true;
        });
        var app = builder.Build();
        app.UseStaticFiles();
        app.MapGet("/", () => Results.Redirect("/demo"));
        app.MapGet("/demo", () => Results.File(Path.Combine(root, "index.html"), "text/html"));
        app.MapGet("/api/demo/clarity", () => Results.Ok(new { available = true }));
        var gate = new SemaphoreSlim(1);
        app.MapPost("/api/demo/clarity", async (Comparison request, CancellationToken aborted) =>
        {
            if (!await gate.WaitAsync(0, aborted)) return Results.StatusCode(429);
            try
            {
                using var ct = CancellationTokenSource.CreateLinkedTokenSource(aborted);
                ct.CancelAfter(TimeSpan.FromMinutes(2));
                return await Task.Run(() => Calculate(request, materials, ct.Token), ct.Token);
            }
            catch (OperationCanceledException) { return Results.StatusCode(408); }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or KeyNotFoundException or NullReferenceException or IndexOutOfRangeException)
            {
                return Results.BadRequest();
            }
            finally { gate.Release(); }
        });
        return app.RunAsync();
    }

    private static IResult Calculate(Comparison request, Dictionary<string, MaterialProps> library, CancellationToken ct)
    {
        var g = request.Room;
        if (g.Sources.Count is < 1 or > 2 || g.Receivers.Count != 1 || g.Furniture.Count > 20 ||
            g.Holes.Count > 0 || g.Vertices.Count > 24 || g.Walls.Count != g.Vertices.Count ||
            g.Floor.IsSplit() || g.Ceiling.IsSplit() || g.Floor.Plane != null || g.Ceiling.Plane != null ||
            g.Vertices.Any(v => Math.Abs(v.X) > 30 || Math.Abs(v.Z) > 30) ||
            g.Walls.Sum(w => w.OpeningList().Count) > 32 || request.Covers.Length > 40)
            return Results.BadRequest();
        if (new RoomValidator(new(150)).Validate(g, library).Count != 0) return Results.BadRequest();

        var materials = new Dictionary<string, MaterialProps>(library);
        if (request.Covers.Length > 0) g = ApplyCoverage(g, request.Covers, materials);
        var room = RoomModel.Build(g, materials);
        var values = new List<double>();
        foreach (var source in g.Sources)
        {
            ct.ThrowIfCancellationRequested();
            var output = Solve(g with { Sources = [source] }, room, ct);
            if (output.Metadata.Receivers[0].Bands.C80[3] is not double db || !double.IsFinite(db))
                return Results.UnprocessableEntity();
            values.Add(Math.Round(db, 2));
        }
        return Results.Ok(new { values });
    }

    // Treat partial coverage as an area-weighted material, just as RoomModel does for glazing.
    private static RoomGeometry ApplyCoverage(RoomGeometry g, Cover[] covers, Dictionary<string, MaterialProps> materials)
    {
        var remaining = covers.ToDictionary(c => c.Id);
        var areas = RoomShape.Build(g).Surfaces.ToDictionary(s => s.Id, s => s.Area);
        string Mix(string id, string material, double area)
        {
            if (!remaining.Remove(id, out var cover)) return material;
            if (area <= 0 || cover.Area <= 0 || cover.Area > area + 1e-6) throw new ArgumentException();
            var part = Math.Min(1, cover.Area / area);
            var original = materials[material];
            var layer = materials[cover.Material];
            var key = "cover-" + id;
            double Blend(double a, double b) => a * (1 - part) + b * part;
            materials.Add(key, new(key, key, original.Absorption.Zip(layer.Absorption, Blend).ToArray(),
                Blend(original.Scattering, layer.Scattering)));
            return key;
        }
        var result = g with
        {
            Floor = g.Floor with { MaterialId = Mix(g.Floor.Id, g.Floor.MaterialId!, areas[g.Floor.Id]) },
            Walls = g.Walls.Select(w => w with
            {
                MaterialId = Mix(w.Id, w.MaterialId, areas[w.Id] - w.OpeningList().Sum(o => o.Area())),
                Openings = w.OpeningList().Select(o => o with { MaterialId = Mix(o.Id, o.MaterialId, o.Area()) }).ToArray()
            }).ToArray()
        };
        if (remaining.Count != 0) throw new ArgumentException();
        return result;
    }
}
