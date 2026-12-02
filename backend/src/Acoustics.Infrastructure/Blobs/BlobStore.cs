namespace Acoustics.Infrastructure.Blobs;

/// <summary>
/// Storage for result arrays (spec §8.2). Keys look like <c>results/{jobId}/{name}.bin</c>.
/// v1 stores files on disk; an Azure implementation can replace it later without other changes.
/// </summary>
public interface IBlobStore
{
    Task WriteAsync(string key, ReadOnlyMemory<byte> data, CancellationToken ct);

    /// <summary>Opens a blob for reading. Throws <see cref="FileNotFoundException"/> if it doesn't exist.</summary>
    Task<Stream> OpenReadAsync(string key, CancellationToken ct);

    Task DeletePrefixAsync(string prefix, CancellationToken ct);

    /// <summary>The direct "sub-folders" of <paramref name="prefix"/>, with their last write time (for cleanup).</summary>
    Task<IReadOnlyList<(string Prefix, DateTimeOffset LastWrite)>> ListPrefixesAsync(string prefix, CancellationToken ct);
}

public sealed class LocalDiskBlobStore(string root) : IBlobStore
{
    private readonly string _root = Path.GetFullPath(root);

    public async Task WriteAsync(string key, ReadOnlyMemory<byte> data, CancellationToken ct)
    {
        var path = PathFor(key);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        // Write to a temp file and rename, so a reader never sees half a file.
        var temp = path + ".tmp";
        await File.WriteAllBytesAsync(temp, data.ToArray(), ct);
        File.Move(temp, path, overwrite: true);
    }

    public Task<Stream> OpenReadAsync(string key, CancellationToken ct) =>
        Task.FromResult<Stream>(new FileStream(PathFor(key), FileMode.Open, FileAccess.Read, FileShare.Read, 64 * 1024, useAsync: true));

    public Task DeletePrefixAsync(string prefix, CancellationToken ct)
    {
        var path = PathFor(prefix);
        if (Directory.Exists(path)) Directory.Delete(path, recursive: true);
        return Task.CompletedTask;
    }

    public Task<IReadOnlyList<(string Prefix, DateTimeOffset LastWrite)>> ListPrefixesAsync(string prefix, CancellationToken ct)
    {
        var path = PathFor(prefix);
        IReadOnlyList<(string, DateTimeOffset)> result = !Directory.Exists(path)
            ? []
            : new DirectoryInfo(path).EnumerateDirectories()
                .Select(d => ($"{prefix.TrimEnd('/')}/{d.Name}/", new DateTimeOffset(d.LastWriteTimeUtc, TimeSpan.Zero)))
                .ToList();
        return Task.FromResult(result);
    }

    /// <summary>Maps a key to a file path and refuses anything that would escape the root (e.g. "../").</summary>
    private string PathFor(string key)
    {
        var full = Path.GetFullPath(Path.Combine(_root, key));
        if (!full.StartsWith(_root + Path.DirectorySeparatorChar, StringComparison.Ordinal))
            throw new ArgumentException($"Invalid blob key '{key}'.", nameof(key));
        return full;
    }
}
