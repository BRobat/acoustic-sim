namespace Acoustics.Domain.Materials;

/// <summary>
/// The acoustic properties of a material: random-incidence absorption α per band (6 values) and a
/// scattering coefficient s. This is also the shape of one entry in a version's materials snapshot.
/// </summary>
public sealed record MaterialProps(string Id, string Name, IReadOnlyList<double> Absorption, double Scattering);
