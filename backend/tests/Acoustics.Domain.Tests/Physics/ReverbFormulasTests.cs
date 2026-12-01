using Acoustics.Domain.Geometry;
using Acoustics.Domain.Physics;

namespace Acoustics.Domain.Tests.Physics;

public sealed class ReverbFormulasTests
{
    private static readonly double[] NoAir = new double[6];

    [Fact]
    public void Sabine_and_Eyring_for_a_uniform_shoebox()
    {
        // 6 × 4 × 3 m with α = 0.2 everywhere: V = 72, S = 108, A = 21.6 m².
        var uniform = TestRooms.Materials.ToDictionary(kv => kv.Key, kv => kv.Value with
        {
            Absorption = [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
        });
        var room = RoomModel.Build(TestRooms.Rectangle(), uniform);

        Assert.Equal(0.161 * 72 / 21.6, ReverbFormulas.Sabine(room, NoAir)[0], 9);
        Assert.Equal(0.161 * 72 / (-108 * Math.Log(0.8)), ReverbFormulas.Eyring(room, NoAir)[0], 9);
        Assert.True(ReverbFormulas.Eyring(room, NoAir)[0] < ReverbFormulas.Sabine(room, NoAir)[0]);
    }

    [Fact]
    public void Air_absorption_shortens_reverberation()
    {
        var room = RoomModel.Build(TestRooms.Rectangle(), TestRooms.Materials);
        var withAir = ReverbFormulas.Sabine(room, Air.EnergyAttenuationPerBand(20, 50));
        var without = ReverbFormulas.Sabine(room, NoAir);
        Assert.True(withAir[5] < without[5]);
    }

    [Fact]
    public void Schroeder_frequency_uses_mid_band_average()
    {
        double[] t = [0, 0, 1.0, 2.0, 0, 0];
        Assert.Equal(2000 * Math.Sqrt(1.5 / 100), ReverbFormulas.SchroederFrequency(t, 100), 9);
    }
}
