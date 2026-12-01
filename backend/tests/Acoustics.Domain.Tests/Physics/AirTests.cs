using Acoustics.Domain.Physics;

namespace Acoustics.Domain.Tests.Physics;

public sealed class AirTests
{
    [Fact]
    public void Speed_of_sound_and_density_at_20C()
    {
        Assert.Equal(343.2, Air.SpeedOfSound(20), 1);
        Assert.Equal(1.204, Air.Density(20), 3);
        Assert.InRange(Air.CharacteristicImpedance(20), 410, 416);
    }

    /// <summary>
    /// P8: ISO 9613-1 attenuation (dB/km) at exact mid-band frequencies, as tabulated in ISO 9613-2 Table 2.
    /// The table is rounded to 0.1 dB/km, so the tolerance is 1 % plus half of that rounding step.
    /// </summary>
    [Theory]
    [InlineData(10, 70, new[] { 0.4, 1.0, 1.9, 3.7, 9.7, 32.8 })]
    [InlineData(20, 70, new[] { 0.3, 1.1, 2.8, 5.0, 9.0, 22.9 })]
    [InlineData(30, 70, new[] { 0.3, 1.0, 3.1, 7.4, 12.7, 23.1 })]
    [InlineData(15, 20, new[] { 0.6, 1.2, 2.7, 8.2, 28.2, 88.8 })]
    [InlineData(15, 50, new[] { 0.5, 1.2, 2.2, 4.2, 10.8, 36.2 })]
    [InlineData(15, 80, new[] { 0.3, 1.1, 2.4, 4.1, 8.3, 23.7 })]
    public void P8_air_absorption_matches_ISO_table(double temperatureC, double humidityPct, double[] expectedDbPerKm)
    {
        for (int b = 0; b < 6; b++)
        {
            double exactHz = 1000 * Math.Pow(10, 3.0 * (b - 3) / 10); // 125.9, 251.2, 501.2, 1000, 1995, 3981
            double actual = Air.AbsorptionDbPerMetre(exactHz, temperatureC, humidityPct) * 1000;
            double tolerance = 0.01 * expectedDbPerKm[b] + 0.05;
            Assert.InRange(actual, expectedDbPerKm[b] - tolerance, expectedDbPerKm[b] + tolerance);
        }
    }

    [Fact]
    public void Energy_attenuation_is_dB_value_divided_by_4_343()
    {
        double db = Air.AbsorptionDbPerMetre(1000, 20, 50);
        Assert.Equal(db / 4.3429448, Air.EnergyAttenuationPerMetre(1000, 20, 50), 9);
        Assert.Equal(6, Air.EnergyAttenuationPerBand(20, 50).Length);
    }
}
