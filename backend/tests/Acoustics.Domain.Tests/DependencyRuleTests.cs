using System.Reflection;

namespace Acoustics.Domain.Tests;

/// <summary>Spec §2.2: Domain is the shared vocabulary and references nothing else in the solution.</summary>
public sealed class DependencyRuleTests
{
    [Fact]
    public void Domain_references_no_other_Acoustics_project()
    {
        var domain = Assembly.Load("Acoustics.Domain");

        var acousticsRefs = domain.GetReferencedAssemblies()
            .Select(a => a.Name!)
            .Where(n => n.StartsWith("Acoustics.", StringComparison.Ordinal));

        Assert.Empty(acousticsRefs);
    }
}
