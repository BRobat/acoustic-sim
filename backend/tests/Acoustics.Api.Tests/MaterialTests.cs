using System.Net;
using System.Net.Http.Json;
using Acoustics.Api.Tests.Infrastructure;

namespace Acoustics.Api.Tests;

[Collection(ApiCollection.Name)]
public sealed class MaterialTests(ApiFactory factory)
{
    [Fact]
    public async Task List_contains_every_built_in_material()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var list = (await (await client.GetAsync("/api/materials")).ExpectAsync(HttpStatusCode.OK))!.AsArray();

        Assert.Equal(Acoustics.Infrastructure.Persistence.BuiltInMaterials.All.Count, list.Count(m => m!["builtIn"]!.GetValue<bool>()));
        Assert.All(list, m => Assert.Equal(6, m!["absorption"]!.AsArray().Count));
    }

    [Fact]
    public async Task Create_update_delete_own_material()
    {
        var (client, _) = await factory.CreateUserClientAsync();

        var created = await (await client.PostAsJsonAsync("/api/materials", TestData.Material("Foam")))
            .ExpectAsync(HttpStatusCode.Created);
        var id = created!["id"]!.GetValue<string>();
        Assert.False(created["builtIn"]!.GetValue<bool>());

        var updated = await (await client.PutAsJsonAsync($"/api/materials/{id}", TestData.Material("Thick foam", 0.8)))
            .ExpectAsync(HttpStatusCode.OK);
        Assert.Equal("Thick foam", updated!["name"]!.GetValue<string>());
        Assert.Equal(0.8, updated["absorption"]![0]!.GetValue<double>());

        await (await client.DeleteAsync($"/api/materials/{id}")).ExpectAsync(HttpStatusCode.NoContent);
        var list = (await (await client.GetAsync("/api/materials")).ExpectAsync(HttpStatusCode.OK))!.AsArray();
        Assert.DoesNotContain(list, m => m!["id"]!.GetValue<string>() == id);
    }

    [Fact]
    public async Task Out_of_range_values_return_422_with_error_code()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        var problem = await (await client.PostAsJsonAsync("/api/materials", TestData.Material(alpha: 1.0)))
            .ExpectAsync(HttpStatusCode.UnprocessableEntity);

        Assert.Equal("https://acoustic-sim/errors/validation", problem!["type"]!.GetValue<string>());
        Assert.Contains("material.out_of_range", problem.ErrorCodes());
    }

    [Fact]
    public async Task Missing_name_or_wrong_band_count_return_400()
    {
        var (client, _) = await factory.CreateUserClientAsync();

        var noName = TestData.Material();
        noName["name"] = "";
        await (await client.PostAsJsonAsync("/api/materials", noName)).ExpectAsync(HttpStatusCode.BadRequest);

        var fiveBands = TestData.Material();
        fiveBands["absorption"]!.AsArray().RemoveAt(0);
        await (await client.PostAsJsonAsync("/api/materials", fiveBands)).ExpectAsync(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Built_in_materials_cannot_be_changed()
    {
        var (client, _) = await factory.CreateUserClientAsync();
        await (await client.PutAsJsonAsync($"/api/materials/{TestData.Concrete}", TestData.Material()))
            .ExpectAsync(HttpStatusCode.NotFound);
        await (await client.DeleteAsync($"/api/materials/{TestData.Concrete}")).ExpectAsync(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Other_users_materials_are_invisible()
    {
        var (alice, _) = await factory.CreateUserClientAsync();
        var (bob, _) = await factory.CreateUserClientAsync();

        var created = await (await alice.PostAsJsonAsync("/api/materials", TestData.Material("Alice's"))).ExpectAsync(HttpStatusCode.Created);
        var id = created!["id"]!.GetValue<string>();

        var bobsList = (await (await bob.GetAsync("/api/materials")).ExpectAsync(HttpStatusCode.OK))!.AsArray();
        Assert.DoesNotContain(bobsList, m => m!["id"]!.GetValue<string>() == id);
        await (await bob.PutAsJsonAsync($"/api/materials/{id}", TestData.Material())).ExpectAsync(HttpStatusCode.NotFound);
        await (await bob.DeleteAsync($"/api/materials/{id}")).ExpectAsync(HttpStatusCode.NotFound);
    }
}
