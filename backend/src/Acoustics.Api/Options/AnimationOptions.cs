using System.ComponentModel.DataAnnotations;

namespace Acoustics.Api.Options;

/// <summary>Animation output settings for both solvers (spec §7.3, §7.4).</summary>
public sealed class AnimationOptions
{
    public const string Section = "Animation";

    [Range(0.01, 100.0)] public double FrameIntervalMs { get; init; } = 0.5;
    [Range(0.0, 10.0)] public double MaxSeconds { get; init; } = 0.2;
    [Range(16, 4096)] public int MaxSliceResolution { get; init; } = 256;
    [Range(0, 100_000)] public int RayPaths { get; init; } = 300;
}
