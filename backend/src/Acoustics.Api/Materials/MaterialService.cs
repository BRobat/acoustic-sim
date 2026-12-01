using Acoustics.Domain.Errors;
using Acoustics.Domain.Materials;
using Acoustics.Domain.Validation;
using Acoustics.Infrastructure.Persistence;
using Acoustics.Infrastructure.Persistence.Entities;
using Microsoft.EntityFrameworkCore;

namespace Acoustics.Api.Materials;

public interface IMaterialService
{
    /// <summary>Built-in materials plus the user's own.</summary>
    Task<IReadOnlyList<MaterialDto>> ListAsync(Guid userId, CancellationToken ct);

    Task<MaterialDto> CreateAsync(Guid userId, MaterialRequest request, CancellationToken ct);
    Task<MaterialDto> UpdateAsync(Guid userId, Guid id, MaterialRequest request, CancellationToken ct);
    Task DeleteAsync(Guid userId, Guid id, CancellationToken ct);

    /// <summary>
    /// Looks up the given material ids (as written in a geometry document) among the materials the user may use.
    /// The result is keyed by the same strings; ids that aren't visible are simply missing (rule M1 reports them).
    /// </summary>
    Task<IReadOnlyDictionary<string, MaterialProps>> GetVisibleAsync(
        Guid userId, IEnumerable<string> materialIds, CancellationToken ct);
}

public sealed class MaterialService(AcousticsDbContext db, TimeProvider clock) : IMaterialService
{
    public async Task<IReadOnlyList<MaterialDto>> ListAsync(Guid userId, CancellationToken ct) =>
        await db.Materials.AsNoTracking()
            .Where(m => m.OwnerId == null || m.OwnerId == userId)
            .OrderBy(m => m.OwnerId != null) // built-in first
            .ThenBy(m => m.Name)
            .Select(m => new MaterialDto(m.Id, m.Name, m.Category, m.Absorption, m.Scattering, m.OwnerId == null))
            .ToListAsync(ct);

    public async Task<MaterialDto> CreateAsync(Guid userId, MaterialRequest request, CancellationToken ct)
    {
        var material = new Material
        {
            Id = Guid.CreateVersion7(),
            OwnerId = userId,
            Name = request.Name.Trim(),
            Category = request.Category.Trim(),
            Absorption = request.Absorption,
            Scattering = request.Scattering,
            CreatedAt = clock.GetUtcNow(),
        };
        Validate(material);

        db.Materials.Add(material);
        await db.SaveChangesAsync(ct);
        return ToDto(material);
    }

    public async Task<MaterialDto> UpdateAsync(Guid userId, Guid id, MaterialRequest request, CancellationToken ct)
    {
        var material = await FindOwnAsync(userId, id, ct);
        material.Name = request.Name.Trim();
        material.Category = request.Category.Trim();
        material.Absorption = request.Absorption;
        material.Scattering = request.Scattering;
        Validate(material);

        await db.SaveChangesAsync(ct); // change tracking turns the edits above into an UPDATE
        return ToDto(material);
    }

    public async Task DeleteAsync(Guid userId, Guid id, CancellationToken ct)
    {
        // Saved room versions keep their own snapshot, so deleting is always safe.
        int deleted = await db.Materials.Where(m => m.Id == id && m.OwnerId == userId).ExecuteDeleteAsync(ct);
        if (deleted == 0) throw new NotFoundException("Material", id);
    }

    public async Task<IReadOnlyDictionary<string, MaterialProps>> GetVisibleAsync(
        Guid userId, IEnumerable<string> materialIds, CancellationToken ct)
    {
        var requested = materialIds
            .Distinct()
            .Select(s => (Text: s, Ok: Guid.TryParse(s, out var g), Id: g))
            .Where(x => x.Ok)
            .ToList();
        var guids = requested.Select(x => x.Id).ToList();

        var found = await db.Materials.AsNoTracking()
            .Where(m => guids.Contains(m.Id) && (m.OwnerId == null || m.OwnerId == userId))
            .ToDictionaryAsync(m => m.Id, ct);

        return requested
            .Where(x => found.ContainsKey(x.Id))
            .ToDictionary(
                x => x.Text,
                x => new MaterialProps(x.Text, found[x.Id].Name, found[x.Id].Absorption, found[x.Id].Scattering));
    }

    private async Task<Material> FindOwnAsync(Guid userId, Guid id, CancellationToken ct) =>
        await db.Materials.FirstOrDefaultAsync(m => m.Id == id && m.OwnerId == userId, ct)
        ?? throw new NotFoundException("Material", id);

    private static void Validate(Material m)
    {
        var errors = MaterialValidator.Validate(new MaterialProps(m.Id.ToString(), m.Name, m.Absorption, m.Scattering));
        if (errors.Count > 0) throw new DomainValidationException(errors, "Material is invalid");
    }

    private static MaterialDto ToDto(Material m) =>
        new(m.Id, m.Name, m.Category, m.Absorption, m.Scattering, m.OwnerId == null);
}
