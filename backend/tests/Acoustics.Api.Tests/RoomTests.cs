using Acoustics.Infrastructure.Persistence;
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

    // ── Columns (schema version 2) ──

    [Fact]
    public async Task A_room_with_a_column_round_trips_as_version_2()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var geometry = TestData.ColumnGeometry();
        var id = await CreateRoomAsync(client, geometry: geometry);

        var saved = (await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK))!["geometry"]!;

        Assert.Equal(2, saved["schemaVersion"]!.GetValue<int>());
        Assert.True(JsonNode.DeepEquals(TestData.ColumnGeometry()["holes"], saved["holes"]));
    }

    [Fact]
    public async Task A_room_with_floor_and_ceiling_panels_round_trips_as_version_3()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var foam = (await (await client.PostAsJsonAsync("/api/materials", TestData.Material())).ExpectAsync(HttpStatusCode.Created))!["id"]!.GetValue<string>();
        var id = await CreateRoomAsync(client, geometry: TestData.PanelGeometry(panelMaterial: foam));

        var saved = (await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK))!["geometry"]!;

        Assert.Equal(3, saved["schemaVersion"]!.GetValue<int>());
        var expected = TestData.PanelGeometry(panelMaterial: foam);
        Assert.True(JsonNode.DeepEquals(expected["floor"], saved["floor"]), saved["floor"]!.ToJsonString());
        Assert.True(JsonNode.DeepEquals(expected["ceiling"], saved["ceiling"]), saved["ceiling"]!.ToJsonString());

        var version = (await (await client.GetAsync($"/api/rooms/{id}/versions/1")).ExpectAsync(HttpStatusCode.OK))!;
        Assert.Contains(version["materialsSnapshot"]!.AsArray(), m => m!["id"]!.GetValue<string>() == foam);
    }

    // ── Furniture (schema version 4) ──

    [Fact]
    public async Task A_room_with_windows_and_doors_round_trips_as_version_5()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var id = await CreateRoomAsync(client, geometry: TestData.OpeningGeometry());

        var saved = (await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK))!["geometry"]!;

        Assert.Equal(5, saved["schemaVersion"]!.GetValue<int>());
        Assert.True(JsonNode.DeepEquals(TestData.OpeningGeometry()["walls"], saved["walls"]), saved["walls"]!.ToJsonString());
        Assert.Null(saved["walls"]![1]!["openings"]); // walls without openings have no key

        var version = (await (await client.GetAsync($"/api/rooms/{id}/versions/1")).ExpectAsync(HttpStatusCode.OK))!;
        Assert.Contains(version["materialsSnapshot"]!.AsArray(), m => m!["id"]!.GetValue<string>() == BuiltInMaterials.Glass.ToString());
    }

    [Fact]
    public async Task A_window_that_does_not_fit_is_rejected()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var g = TestData.OpeningGeometry();
        g["walls"]![0]!["openings"]![0]!["offset"] = 5.5;
        var response = await client.PostAsJsonAsync("/api/rooms", new { name = "Bad window", geometry = g });
        var problem = await response.ExpectAsync(HttpStatusCode.UnprocessableEntity);
        Assert.Contains("geometry.invalid_opening", problem!.ToJsonString());
    }

    [Fact]
    public async Task Typed_furniture_and_its_measurement_round_trip_as_v6()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var g = TestData.FurnitureGeometry();
        g["schemaVersion"] = 6;
        var box = g["furniture"]![0]!;
        box["furnishingType"] = "sofa";
        box["rating"] = new JsonObject { ["source"] = "fixture", ["absorptionArea"] = new JsonArray(1, 2, 3, 4, 5, 6) };
        var id = await CreateRoomAsync(client, geometry: g);
        var room = await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK);
        var saved = room!["geometry"]!;
        Assert.Equal(6, saved["schemaVersion"]!.GetValue<int>());
        Assert.True(JsonNode.DeepEquals(g["furniture"], saved["furniture"]));
    }

    [Fact]
    public async Task A_room_with_furniture_round_trips_as_version_4()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var foam = (await (await client.PostAsJsonAsync("/api/materials", TestData.Material())).ExpectAsync(HttpStatusCode.Created))!["id"]!.GetValue<string>();
        var id = await CreateRoomAsync(client, geometry: TestData.FurnitureGeometry(boxMaterial: foam));

        var saved = (await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK))!["geometry"]!;

        Assert.Equal(4, saved["schemaVersion"]!.GetValue<int>());
        var expected = TestData.FurnitureGeometry(boxMaterial: foam);
        Assert.True(JsonNode.DeepEquals(expected["furniture"], saved["furniture"]), saved["furniture"]!.ToJsonString());

        var version = (await (await client.GetAsync($"/api/rooms/{id}/versions/1")).ExpectAsync(HttpStatusCode.OK))!;
        Assert.Contains(version["materialsSnapshot"]!.AsArray(), m => m!["id"]!.GetValue<string>() == foam);
    }

    [Fact]
    public async Task A_box_through_a_wall_returns_422()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var body = new JsonObject { ["name"] = "Bad", ["geometry"] = TestData.FurnitureGeometry(x: 5.8) };

        var problem = await (await client.PostAsJsonAsync("/api/rooms", body)).ExpectAsync(HttpStatusCode.UnprocessableEntity);

        Assert.Contains(problem!["errors"]!.AsArray(), e => e!["code"]!.GetValue<string>() == "geometry.furniture_outside");
    }

    [Fact]
    public async Task A_panel_ceiling_too_low_returns_422_headroom()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var geometry = TestData.PanelGeometry();
        geometry["floor"]!["right"]!["plane"]!["y"] = 3.2; // the ceiling is ~3.53 m at x = 3: 0.33 m of headroom
        var body = new JsonObject { ["name"] = "Bad", ["geometry"] = geometry };

        var problem = await (await client.PostAsJsonAsync("/api/rooms", body)).ExpectAsync(HttpStatusCode.UnprocessableEntity);

        Assert.Contains(problem!["errors"]!.AsArray(), e => e!["code"]!.GetValue<string>() == "geometry.headroom");
    }

    [Fact]
    public async Task A_version_1_room_still_saves_and_reads_back_with_empty_holes()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var id = await CreateRoomAsync(client); // no "holes" key at all

        var saved = (await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK))!["geometry"]!;

        Assert.Equal(1, saved["schemaVersion"]!.GetValue<int>());
        Assert.Empty(saved["holes"]!.AsArray());
    }

    [Fact]
    public async Task A_counter_clockwise_column_is_saved_clockwise_with_the_same_wall_ids()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var id = await CreateRoomAsync(client, geometry: TestData.ColumnGeometry(counterClockwise: true));

        var hole = (await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK))!["geometry"]!["holes"]![0]!;
        var v = hole["vertices"]!.AsArray().Select(p => (p!["x"]!.GetValue<double>(), p["z"]!.GetValue<double>())).ToArray();
        double area = v.Select((p, i) => p.Item1 * v[(i + 1) % 4].Item2 - v[(i + 1) % 4].Item1 * p.Item2).Sum() / 2;
        Assert.Equal(-1, area, 9);
        // c-w-1 ran (2,2)→(3,2); reversed it runs (3,2)→(2,2).
        int k = hole["walls"]!.AsArray().Select(w => w!["id"]!.GetValue<string>()).ToList().IndexOf("c-w-1");
        Assert.Equal((3.0, 2.0), v[k]);
        Assert.Equal((2.0, 2.0), v[(k + 1) % 4]);
    }

    [Fact]
    public async Task A_column_outside_the_room_returns_422_hole_outside()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var body = new JsonObject { ["name"] = "Bad", ["geometry"] = TestData.ColumnGeometry(columnX: 7) };

        var problem = await (await client.PostAsJsonAsync("/api/rooms", body)).ExpectAsync(HttpStatusCode.UnprocessableEntity);

        var error = Assert.Single(problem!["errors"]!.AsArray());
        Assert.Equal("geometry.hole_outside", error!["code"]!.GetValue<string>());
        Assert.Equal(["c-w-1", "c-w-2", "c-w-3", "c-w-4"], error["ids"]!.AsArray().Select(i => i!.GetValue<string>()));
    }

    [Fact]
    public async Task Column_wall_materials_are_in_the_version_snapshot()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var foam = (await (await client.PostAsJsonAsync("/api/materials", TestData.Material())).ExpectAsync(HttpStatusCode.Created))!["id"]!.GetValue<string>();
        var id = await CreateRoomAsync(client, geometry: TestData.ColumnGeometry(columnMaterial: foam));

        var version = await (await client.GetAsync($"/api/rooms/{id}/versions/1")).ExpectAsync(HttpStatusCode.OK);

        Assert.Contains(version!["materialsSnapshot"]!.AsArray(), m => m!["id"]!.GetValue<string>() == foam);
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

    // ── Room type (metadata, not versioned) ──

    [Fact]
    public async Task Room_type_is_null_until_chosen_and_patched_without_a_new_version()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var id = await CreateRoomAsync(client);
        var room = await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK);
        Assert.Null(room!["roomType"]?.GetValue<string>());

        await (await client.PatchAsJsonAsync($"/api/rooms/{id}", new { roomType = "bedroom" })).ExpectAsync(HttpStatusCode.NoContent);
        room = await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK);
        Assert.Equal("bedroom", room!["roomType"]!.GetValue<string>());
        Assert.Equal("Studio", room["name"]!.GetValue<string>()); // left out → unchanged
        Assert.Equal(1, room["latestVersionNo"]!.GetValue<int>());

        // Renaming alone keeps the room type.
        await (await client.PatchAsJsonAsync($"/api/rooms/{id}", new { name = "Bedroom 2" })).ExpectAsync(HttpStatusCode.NoContent);
        var list = await (await client.GetAsync("/api/rooms")).ExpectAsync(HttpStatusCode.OK);
        var summary = list!.AsArray().Single(r => r!["id"]!.GetValue<string>() == id)!;
        Assert.Equal("bedroom", summary["roomType"]!.GetValue<string>());
        Assert.Equal("Bedroom 2", summary["name"]!.GetValue<string>());
    }

    [Fact]
    public async Task Room_type_can_be_set_on_create_and_unknown_types_are_rejected()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var body = new JsonObject { ["name"] = "Café", ["geometry"] = TestData.Geometry(), ["roomType"] = "cafe" };
        var created = await (await client.PostAsJsonAsync("/api/rooms", body)).ExpectAsync(HttpStatusCode.Created);
        var id = created!["id"]!.GetValue<string>();
        var room = await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK);
        Assert.Equal("cafe", room!["roomType"]!.GetValue<string>());

        var bad = new JsonObject { ["name"] = "X", ["geometry"] = TestData.Geometry(), ["roomType"] = "garage" };
        var problem = await (await client.PostAsJsonAsync("/api/rooms", bad)).ExpectAsync(HttpStatusCode.UnprocessableEntity);
        Assert.Equal("room.unknown_type", problem!["errors"]![0]!["code"]!.GetValue<string>());

        problem = await (await client.PatchAsJsonAsync($"/api/rooms/{id}", new { roomType = "garage" })).ExpectAsync(HttpStatusCode.UnprocessableEntity);
        Assert.Equal("room.unknown_type", problem!["errors"]![0]!["code"]!.GetValue<string>());
        await (await client.PatchAsJsonAsync($"/api/rooms/{id}", new { })).ExpectAsync(HttpStatusCode.BadRequest);
        room = await (await client.GetAsync($"/api/rooms/{id}")).ExpectAsync(HttpStatusCode.OK);
        Assert.Equal("cafe", room!["roomType"]!.GetValue<string>());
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
        await (await bob.PatchAsJsonAsync($"/api/rooms/{id}", new { roomType = "cafe" })).ExpectAsync(HttpStatusCode.NotFound);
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
