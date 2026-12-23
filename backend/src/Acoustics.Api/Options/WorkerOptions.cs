using Acoustics.Solvers.Wave;
using System.ComponentModel.DataAnnotations;

namespace Acoustics.Api.Options;

/// <summary>Background simulation worker settings (spec §6.3–6.5).</summary>
public sealed class WorkerOptions
{
    public const string Section = "Worker";

    [EnumDataType(typeof(WaveBackend))] public WaveBackend WaveBackend { get; init; } = WaveBackend.Auto;
    public bool Enabled { get; init; } = true;
    [Range(1, 64)] public int Concurrency { get; init; } = 1;
    [Range(50, 60_000)] public int PollIntervalMs { get; init; } = 1000;
    [Range(10, 86_400)] public int StaleAfterSeconds { get; init; } = 120;
}
