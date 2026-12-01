using System.ComponentModel.DataAnnotations;

namespace Acoustics.Api.Options;

/// <summary>Where result blobs are stored on disk (spec §8.2).</summary>
public sealed class BlobOptions
{
    public const string Section = "Blob";

    [Required] public string Root { get; init; } = "./data/blobs";
}
