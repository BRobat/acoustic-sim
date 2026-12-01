using System.Reflection;

namespace Acoustics.Solvers.Tests;

/// <summary>Spec §2.2: Solvers depend only on Domain, never on web, DB or Infrastructure code.</summary>
public sealed class DependencyRuleTests
{
    private static readonly string[] Forbidden =
        ["Acoustics.Infrastructure", "Acoustics.Api", "Microsoft.AspNetCore", "Microsoft.EntityFrameworkCore", "Npgsql"];

    [Fact]
    public void Solvers_reference_only_Domain_and_framework_assemblies()
    {
        var solvers = Assembly.Load("Acoustics.Solvers");

        var bad = solvers.GetReferencedAssemblies()
            .Select(a => a.Name!)
            .Where(n => Forbidden.Any(f => n.StartsWith(f, StringComparison.Ordinal)));

        Assert.Empty(bad);
    }
}
