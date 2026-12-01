using Acoustics.Domain;
using Acoustics.Domain.Geometry;
using Acoustics.Domain.Physics;

namespace Acoustics.Domain.Tests.Physics;

public sealed class SourcePowerTests
{
    private static double EnergySum(double[] levels) => 10 * Math.Log10(levels.Sum(l => Math.Pow(10, l / 10)));

    [Theory]
    [InlineData(SpectrumPreset.Pink)]
    [InlineData(SpectrumPreset.Flat)]
    [InlineData(SpectrumPreset.Speech)]
    public void Bands_add_up_to_the_overall_level(SpectrumPreset preset)
    {
        var levels = SourcePower.BandLevelsDb(new SourceLevel(90, preset, null));
        Assert.Equal(90, EnergySum(levels), 9);
    }

    [Fact]
    public void Pink_splits_power_equally()
    {
        var levels = SourcePower.BandLevelsDb(new SourceLevel(90, SpectrumPreset.Pink, null));
        Assert.All(levels, l => Assert.Equal(90 - 10 * Math.Log10(6), l, 9));
    }

    [Fact]
    public void Custom_uses_the_given_shape_and_keeps_the_overall_level()
    {
        double[] shape = [10, 0, 0, 0, 0, 0];
        var levels = SourcePower.BandLevelsDb(new SourceLevel(80, SpectrumPreset.Custom, shape));
        Assert.Equal(80, EnergySum(levels), 9);
        Assert.Equal(10, levels[0] - levels[1], 9);
    }

    [Fact]
    public void Power_of_120_dB_is_1_watt()
    {
        var watts = SourcePower.BandPowersWatts(new SourceLevel(120, SpectrumPreset.Pink, null));
        Assert.Equal(1.0, watts.Sum(), 9);
    }
}
