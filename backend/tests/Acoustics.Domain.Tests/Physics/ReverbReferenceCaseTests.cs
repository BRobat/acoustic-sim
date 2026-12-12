using System.Text.Json;
using Acoustics.Domain.Physics;
using Acoustics.Domain.Tests.Shared;

namespace Acoustics.Domain.Tests.Physics;

/// <summary>
/// Runs the hand-checked cases in <c>shared/reference-cases/rt60</c>, the same files the frontend's
/// <c>reverb.spec.ts</c> runs, so the two implementations cannot drift apart.
/// </summary>
public sealed class ReverbReferenceCaseTests
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

    public sealed record SurfaceIn(string Id, double Area, double[] Absorption);
    public sealed record ObjectIn(string Id, double Count, double[] AbsorptionArea);
    public sealed record Input(double Volume, SurfaceIn[] Surfaces, ObjectIn[]? Objects, double[]? AirAttenuationPerMetre);
    public sealed record Expected(double[] AbsorptionArea, double[] Sabine, double[] Eyring);
    public sealed record Case(string Name, Input Input, Expected Expected, double ToleranceSeconds);

    public static TheoryData<string> CaseFiles()
    {
        var data = new TheoryData<string>();
        foreach (var f in Directory.GetFiles(SharedData.Dir("reference-cases", "rt60"), "*.json").Order())
            data.Add(Path.GetFileName(f));
        return data;
    }

    [Fact]
    public void There_are_reference_cases() => Assert.True(CaseFiles().Count >= 4);

    [Theory]
    [MemberData(nameof(CaseFiles))]
    public void Matches_the_hand_calculation(string file)
    {
        var c = JsonSerializer.Deserialize<Case>(File.ReadAllText(SharedData.Dir("reference-cases", "rt60", file)), Json)!;
        var input = c.Input;

        double s = input.Surfaces.Sum(x => x.Area);
        var surfaceA = Enumerable.Range(0, Bands.Count).Select(b => input.Surfaces.Sum(x => x.Area * x.Absorption[b])).ToArray();
        var objectA = Enumerable.Range(0, Bands.Count).Select(b => (input.Objects ?? []).Sum(o => o.Count * o.AbsorptionArea[b])).ToArray();
        var air = input.AirAttenuationPerMetre ?? new double[Bands.Count];

        var sabine = ReverbFormulas.Sabine(input.Volume, surfaceA, air, objectA);
        var eyring = ReverbFormulas.Eyring(input.Volume, s, surfaceA, air, objectA);

        for (int b = 0; b < Bands.Count; b++)
        {
            Assert.Equal(c.Expected.AbsorptionArea[b], surfaceA[b] + objectA[b], 9);
            Assert.InRange(Math.Abs(sabine[b] - c.Expected.Sabine[b]), 0, c.ToleranceSeconds);
            Assert.InRange(Math.Abs(eyring[b] - c.Expected.Eyring[b]), 0, c.ToleranceSeconds);
        }
    }
}
