using System.ComponentModel.DataAnnotations;

namespace Acoustics.Api.Materials;

public sealed record MaterialDto(
    Guid Id, string Name, string Category, IReadOnlyList<double> Absorption, double Scattering, bool BuiltIn);

/// <summary>
/// Body of POST and PUT /api/materials. The attributes check the shape (→ 400); the value ranges
/// (0 ≤ α ≤ 0.99, 0 ≤ s ≤ 1) are a domain rule checked by MaterialValidator (→ 422, code material.out_of_range).
/// </summary>
public sealed record MaterialRequest(
    [Required, StringLength(80, MinimumLength = 1)] string Name,
    [Required, StringLength(40, MinimumLength = 1)] string Category,
    [Required, Length(6, 6)] double[] Absorption,
    double Scattering);
