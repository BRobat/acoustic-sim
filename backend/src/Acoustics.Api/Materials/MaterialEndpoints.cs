using Acoustics.Api.Auth;

namespace Acoustics.Api.Materials;

public static class MaterialEndpoints
{
    /// <summary>/api/materials (spec §5.2).</summary>
    public static IEndpointRouteBuilder MapMaterialEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/materials").RequireAuthorization().WithTags("Materials");

        g.MapGet("/", async (IMaterialService materials, ICurrentUser me, CancellationToken ct) =>
            TypedResults.Ok(await materials.ListAsync(me.Id, ct)));

        g.MapPost("/", async (MaterialRequest body, IMaterialService materials, ICurrentUser me, CancellationToken ct) =>
        {
            var created = await materials.CreateAsync(me.Id, body, ct);
            return TypedResults.Created($"/api/materials/{created.Id}", created);
        });

        g.MapPut("/{id:guid}", async (Guid id, MaterialRequest body, IMaterialService materials, ICurrentUser me, CancellationToken ct) =>
            TypedResults.Ok(await materials.UpdateAsync(me.Id, id, body, ct)));

        g.MapDelete("/{id:guid}", async (Guid id, IMaterialService materials, ICurrentUser me, CancellationToken ct) =>
        {
            await materials.DeleteAsync(me.Id, id, ct);
            return TypedResults.NoContent();
        });

        return app;
    }
}
