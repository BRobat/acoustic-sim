using System.Text.Json;
using Acoustics.Domain.Tests.Shared;
using Acoustics.Infrastructure.Persistence;

namespace Acoustics.Api.Tests;

/// <summary>The seeded built-in materials must match <c>shared/materials/library.json</c> exactly (no database needed).</summary>
public sealed class BuiltInMaterialsLibraryTests
{
    private sealed record Entry(Guid Id, string Name, string Category, double[] Absorption, double Scattering);
    private sealed record Library(Entry[] Materials);

    [Fact]
    public void Seed_matches_the_shared_library()
    {
        var json = File.ReadAllText(SharedData.Dir("materials", "library.json"));
        var library = JsonSerializer.Deserialize<Library>(json, new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;

        Assert.Equal(library.Materials.Select(m => m.Id).Order(), BuiltInMaterials.All.Select(m => m.Id).Order());
        foreach (var entry in library.Materials)
        {
            var seeded = BuiltInMaterials.All.Single(m => m.Id == entry.Id);
            Assert.Equal(entry.Name, seeded.Name);
            Assert.Equal(entry.Category, seeded.Category);
            Assert.Equal(entry.Absorption, seeded.Absorption);
            Assert.Equal(entry.Scattering, seeded.Scattering);
        }
    }
}
