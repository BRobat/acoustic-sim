namespace Acoustics.Domain.Tests.Shared;

/// <summary>Finds the repository's <c>shared/</c> folder (data shared by the frontend and the backend).</summary>
public static class SharedData
{
    public static string Dir(params string[] parts)
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var shared = Path.Combine(dir.FullName, "shared");
            if (Directory.Exists(shared) && File.Exists(Path.Combine(shared, "materials", "library.json")))
                return Path.Combine([shared, .. parts]);
        }
        throw new DirectoryNotFoundException("Could not find the repository's shared/ folder above " + AppContext.BaseDirectory);
    }
}
