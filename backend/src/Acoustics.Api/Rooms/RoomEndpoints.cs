using Acoustics.Api.Auth;

namespace Acoustics.Api.Rooms;

public static class RoomEndpoints
{
    /// <summary>/api/rooms (spec §5.3).</summary>
    public static IEndpointRouteBuilder MapRoomEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/rooms").RequireAuthorization().WithTags("Rooms");

        g.MapGet("/", async (IRoomService rooms, ICurrentUser me, CancellationToken ct) =>
            TypedResults.Ok(await rooms.ListAsync(me.Id, ct)));

        g.MapPost("/", async (CreateRoomRequest body, IRoomService rooms, ICurrentUser me, CancellationToken ct) =>
        {
            var created = await rooms.CreateAsync(me.Id, body, ct);
            return TypedResults.Created($"/api/rooms/{created.Id}", created);
        });

        g.MapGet("/{id:guid}", async (Guid id, IRoomService rooms, ICurrentUser me, CancellationToken ct) =>
            TypedResults.Ok(await rooms.GetAsync(me.Id, id, ct)));

        g.MapPatch("/{id:guid}", async (Guid id, RenameRoomRequest body, IRoomService rooms, ICurrentUser me, CancellationToken ct) =>
        {
            await rooms.RenameAsync(me.Id, id, body.Name, ct);
            return TypedResults.NoContent();
        });

        g.MapDelete("/{id:guid}", async (Guid id, IRoomService rooms, ICurrentUser me, CancellationToken ct) =>
        {
            await rooms.DeleteAsync(me.Id, id, ct);
            return TypedResults.NoContent();
        });

        g.MapGet("/{id:guid}/versions", async (Guid id, IRoomService rooms, ICurrentUser me, CancellationToken ct) =>
            TypedResults.Ok(await rooms.ListVersionsAsync(me.Id, id, ct)));

        g.MapPost("/{id:guid}/versions", async (Guid id, SaveVersionRequest body, IRoomService rooms, ICurrentUser me, CancellationToken ct) =>
        {
            var saved = await rooms.SaveVersionAsync(me.Id, id, body, ct);
            return TypedResults.Created($"/api/rooms/{id}/versions/{saved.VersionNo}", saved);
        });

        g.MapGet("/{id:guid}/versions/{versionNo:int}", async (Guid id, int versionNo, IRoomService rooms, ICurrentUser me, CancellationToken ct) =>
            TypedResults.Ok(await rooms.GetVersionAsync(me.Id, id, versionNo, ct)));

        return app;
    }
}
