using Acoustics.Api.Auth;
using Acoustics.Api.Options;
using Microsoft.Extensions.Options;

namespace Acoustics.Api.Simulations;

public static class SimulationEndpoints
{
    /// <summary>/api/simulations (spec §5.4).</summary>
    public static IEndpointRouteBuilder MapSimulationEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/simulations").RequireAuthorization().WithTags("Simulations");

        g.MapPost("/estimate", async (SimulationRequest body, ISimulationService sims, ICurrentUser me, CancellationToken ct) =>
            TypedResults.Ok(await sims.EstimateAsync(me.Id, body, ct)));

        g.MapGet("/limits", (IOptions<LimitsOptions> options) =>
        {
            var l = options.Value;
            return TypedResults.Ok(new LimitsDto(
                l.Enabled, l.MaxActiveJobsPerUser, l.MaxFdtdCells, l.MaxRayCount, l.MaxIsmOrder,
                l.MaxIrSeconds, l.MaxHeatmapCells, l.MaxJobSeconds));
        });

        g.MapPost("/", async (SimulationRequest body, ISimulationService sims, ICurrentUser me, CancellationToken ct) =>
            TypedResults.Accepted((string?)null, await sims.StartAsync(me.Id, body, ct)));

        g.MapGet("/", async (Guid roomId, int? versionNo, ISimulationService sims, ICurrentUser me, CancellationToken ct) =>
            TypedResults.Ok(await sims.ListAsync(me.Id, roomId, versionNo, ct)));

        g.MapGet("/jobs/{jobId:guid}", async (Guid jobId, ISimulationService sims, ICurrentUser me, CancellationToken ct) =>
            TypedResults.Ok(await sims.GetJobAsync(me.Id, jobId, ct)));

        g.MapPost("/jobs/{jobId:guid}/cancel", async (Guid jobId, ISimulationService sims, ICurrentUser me, CancellationToken ct) =>
        {
            await sims.CancelAsync(me.Id, jobId, ct);
            return TypedResults.Accepted((string?)null);
        });

        g.MapGet("/jobs/{jobId:guid}/result", async (Guid jobId, ISimulationService sims, ICurrentUser me, CancellationToken ct) =>
            TypedResults.Ok(await sims.GetResultAsync(me.Id, jobId, ct)));

        // Results never change, so the browser may cache blobs forever (spec §8.2).
        g.MapGet("/jobs/{jobId:guid}/result/blobs/{name}", async (
            Guid jobId, string name, HttpContext http, ISimulationService sims, ICurrentUser me, CancellationToken ct) =>
        {
            var stream = await sims.OpenBlobAsync(me.Id, jobId, name, ct);
            http.Response.Headers.CacheControl = "private, max-age=31536000, immutable";
            return TypedResults.Stream(stream, "application/octet-stream");
        })
        .WithMetadata(new SkipXsrfTokenAttribute()); // token issuance would add Cache-Control: no-store

        return app;
    }
}
