using Acoustics.Domain.Materials;

namespace Acoustics.Domain.Validation;

/// <summary>Rule M2: 6 absorption values with 0 ≤ α ≤ 0.99, and 0 ≤ s ≤ 1.</summary>
public static class MaterialValidator
{
    public const double MaxAbsorption = 0.99;

    public static IReadOnlyList<ValidationError> Validate(MaterialProps m)
    {
        var errors = new List<ValidationError>();
        if (m.Absorption is null || m.Absorption.Count != Bands.Count)
            errors.Add(new(ErrorCodes.MaterialOutOfRange, $"Material '{m.Name}' must have {Bands.Count} absorption values", m.Id));
        else if (m.Absorption.Any(a => !(a >= 0 && a <= MaxAbsorption)))
            errors.Add(new(ErrorCodes.MaterialOutOfRange, $"Material '{m.Name}' has an absorption value outside 0–{MaxAbsorption}", m.Id));

        if (!(m.Scattering >= 0 && m.Scattering <= 1))
            errors.Add(new(ErrorCodes.MaterialOutOfRange, $"Material '{m.Name}' has a scattering value outside 0–1", m.Id));

        return errors;
    }
}
