using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Acoustics.Api.Tests.Infrastructure;

namespace Acoustics.Api.Tests;

[Collection(ApiCollection.Name)]
public sealed class RoomTests(ApiFactory factory)
{
    private static async Task<string> CreateRoomAsync(HttpClient client, string name = "Studio", JsonObject? geometry = null)
    {
        var body = new JsonObject { ["name"] = name, ["geometry"] = geometry ?? TestData.Geometry() };
        var created = await (await client.PostAsJsonAsync("/api/rooms", body)).ExpectAsync(HttpStatusCode.Created);
        Assert.Equal(1, created!["versionNo"]!.GetValue<int>());
        return created["id"]!.GetValue<string>();
    }

    [Fact]
    public async Task Create_then_get_returns_the_same_geometry()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var id = await CreateRoomAsync(client);

        var room = await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK);

        Assert.Equal("Studio", room!["name"]!.GetValue<string>());
        Assert.Equal(1, room["latestVersionNo"]!.GetValue<int>());
        var geometry = room["geometry"]!;
        Assert.Equal(4, geometry["walls"]!.AsArray().Count);
        Assert.Equal("Cardioid", geometry["sources"]![0]!["pattern"]!.GetValue<string>());
        Assert.Null(geometry["sources"]![0]!["position"]!["length"]); // no computed properties leak into the JSON
        Assert.True(JsonNode.DeepEquals(TestData.Geometry()["vertices"], geometry["vertices"]));
    }

    [Fact]
    public async Task List_shows_only_my_rooms()
    {
        var (alice, _) = await factory.CreateUserClientAsync();
        var (bob, _) = await factory.CreateUserClientAsync();
        var id = await CreateRoomAsync(alice, "Alice's room");

        var mine = (await (await alice.GetAsync("/api/rooms")).ExpectAsync(HttpStatusCode.OK))!.AsArray();
        var bobs = (await (await bob.GetAsync("/api/rooms")).ExpectAsync(HttpStatusCode.OK))!.AsArray();

        Assert.Single(mine, r => r!["id"]!.GetValue<string>() == id);
        Assert.Empty(bobs);
    }

    [Fact]
    public async Task Invalid_geometry_returns_422_with_codes_and_ids()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var geometry = TestData.Geometry(width: 6.05); // v-2, v-3 off the 0.1 m grid
        geometry["height"] = 100;

        var body = new JsonObject { ["name"] = "Bad", ["geometry"] = geometry };
        var problem = await (await client.PostAsJsonAsync("/api/rooms", body)).ExpectAsync(HttpStatusCode.UnprocessableEntity);

        Assert.Equal("Room geometry is invalid", problem!["title"]!.GetValue<string>());
        Assert.Contains("geometry.off_grid", problem.ErrorCodes());
        Assert.Contains("geometry.height_out_of_range", problem.ErrorCodes());
        var offGrid = problem["errors"]!.AsArray().First(e => e!["code"]!.GetValue<string>() == "geometry.off_grid");
        Assert.Equal("v-2", offGrid!["ids"]![0]!.GetValue<string>());
        Assert.NotNull(offGrid["message"]);
    }

    [Fact]
    public async Task Malformed_geometry_returns_400()
    {
        var (client, _) = await factory.CreateUserClientAsync();

        var missingField = TestData.Geometry();
        missingField.Remove("walls");
        var r1 = await client.PostAsJsonAsync("/api/rooms", new JsonObject { ["name"] = "x", ["geometry"] = missingField });
        await r1.ExpectAsync(HttpStatusCode.BadRequest);

        var badEnum = TestData.Geometry();
        badEnum["sources"]![0]!["pattern"] = "Figure8";
        var r2 = await client.PostAsJsonAsync("/api/rooms", new JsonObject { ["name"] = "x", ["geometry"] = badEnum });
        await r2.ExpectAsync(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Clockwise_loop_is_reversed_automatically()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var geometry = TestData.Geometry();
        var vertices = geometry["vertices"]!.AsArray().Select(v => v!.DeepClone()).Reverse().ToArray();
        geometry["vertices"] = new JsonArray(vertices);

        var id = await CreateRoomAsync(client, geometry: geometry);

        var stored = (await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK))!["geometry"]!;
        var ids = stored["vertices"]!.AsArray().Select(v => v!["id"]!.GetValue<string>());
        Assert.Equal(["v-1", "v-2", "v-3", "v-4"], ids);
    }

    [Fact]
    public async Task Another_users_material_is_not_found()
    {
        var (alice, _) = await factory.CreateUserClientAsync();
        var (bob, _) = await factory.CreateUserClientAsync();
        var alicesMaterial = (await (await alice.PostAsJsonAsync("/api/materials", TestData.Material()))
            .ExpectAsync(HttpStatusCode.Created))!["id"]!.GetValue<string>();

        var body = new JsonObject { ["name"] = "x", ["geometry"] = TestData.Geometry(wallMaterial: alicesMaterial) };
        var problem = await (await bob.PostAsJsonAsync("/api/rooms", body)).ExpectAsync(HttpStatusCode.UnprocessableEntity);

        Assert.Equal(["material.not_found"], problem.ErrorCodes());
    }

    [Fact]
    public async Task Saving_versions_and_stale_base_returns_409()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var id = await CreateRoomAsync(client);

        var save = new JsonObject { ["geometry"] = TestData.Geometry(width: 7), ["basedOnVersionNo"] = 1 };
        var saved = await (await client.PostAsJsonAsync($"/api/rooms/{id}/versions", save)).ExpectAsync(HttpStatusCode.Created);
        Assert.Equal(2, saved!["versionNo"]!.GetValue<int>());

        // Someone else saved meanwhile: basedOnVersionNo 1 is no longer the latest.
        var stale = new JsonObject { ["geometry"] = TestData.Geometry(width: 8), ["basedOnVersionNo"] = 1 };
        await (await client.PostAsJsonAsync($"/api/rooms/{id}/versions", stale)).ExpectAsync(HttpStatusCode.Conflict);

        var versions = (await (await client.GetAsync($"/api/rooms/{id}/versions")).ExpectAsync(HttpStatusCode.OK))!.AsArray();
        Assert.Equal([1, 2], versions.Select(v => v!["versionNo"]!.GetValue<int>()));
        Assert.All(versions, v => Assert.False(v!["hasResults"]!.GetValue<bool>()));
    }

    [Fact]
    public async Task Version_keeps_its_materials_snapshot_after_the_material_changes()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var materialId = (await (await client.PostAsJsonAsync("/api/materials", TestData.Material("Foam", 0.5)))
            .ExpectAsync(HttpStatusCode.Created))!["id"]!.GetValue<string>();
        var roomId = await CreateRoomAsync(client, geometry: TestData.Geometry(wallMaterial: materialId));

        await (await client.PutAsJsonAsync($"/api/materials/{materialId}", TestData.Material("Foam", 0.9)))
            .ExpectAsync(HttpStatusCode.OK);

        var version = await (await client.GetAsync($"/api/rooms/{roomId}/versions/1")).ExpectAsync(HttpStatusCode.OK);
        var snapshot = version!["materialsSnapshot"]!.AsArray();
        Assert.Equal(3, snapshot.Count); // walls, floor, ceiling materials
        var foam = snapshot.Single(m => m!["id"]!.GetValue<string>() == materialId);
        Assert.Equal(0.5, foam!["absorption"]![0]!.GetValue<double>());
    }

    [Fact]
    public async Task Rename_and_delete()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var id = await CreateRoomAsync(client);

        await (await client.PatchAsJsonAsync($"/api/rooms/{id}", new { name = "Renamed" })).ExpectAsync(HttpStatusCode.NoContent);
        var room = await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK);
        Assert.Equal("Renamed", room!["name"]!.GetValue<string>());

        await (await client.DeleteAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.NoContent);
        await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.NotFound);
        await (await client.GetAsync($"/api/rooms/{id}/versions/1")).ExpectAsync(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Other_users_cannot_read_or_change_my_room()
    {
        var (alice, _) = await factory.CreateUserClientAsync();
        var (bob, _) = await factory.CreateUserClientAsync();
        var id = await CreateRoomAsync(alice);

        await (await bob.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.NotFound);
        await (await bob.GetAsync($"/api/rooms/{id}/versions")).ExpectAsync(HttpStatusCode.NotFound);
        await (await bob.GetAsync($"/api/rooms/{id}/versions/1")).ExpectAsync(HttpStatusCode.NotFound);
        await (await bob.PatchAsJsonAsync($"/api/rooms/{id}", new { name = "Mine now" })).ExpectAsync(HttpStatusCode.NotFound);
        var save = new JsonObject { ["geometry"] = TestData.Geometry(), ["basedOnVersionNo"] = 1 };
        await (await bob.PostAsJsonAsync($"/api/rooms/{id}/versions", save)).ExpectAsync(HttpStatusCode.NotFound);
        await (await bob.DeleteAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.NotFound);

        await (await alice.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Heatmap_spacing_is_optional_in_the_geometry()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var geometry = TestData.Geometry();
        geometry["heatmap"]!.AsObject().Remove("spacingM");

        await (await client.PostAsJsonAsync("/api/rooms", new { name = "No spacing", geometry })).ExpectAsync(HttpStatusCode.Created);
    }
}
