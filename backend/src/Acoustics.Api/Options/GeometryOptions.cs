using System.ComponentModel.DataAnnotations;

namespace Acoustics.Api.Options;

/// <summary>Geometry rules that come from configuration (spec §4, rule G7). Always on, independent of Limits.</summary>
public sealed class GeometryOptions
{
    public const string Section = "Geometry";

    [Range(1.0, 1_000_000.0)] public double MaxFloorAreaM2 { get; init; } = 10_000;
}
