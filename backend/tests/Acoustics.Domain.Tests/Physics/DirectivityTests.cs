using Acoustics.Domain;
using Acoustics.Domain.Physics;

namespace Acoustics.Domain.Tests.Physics;

public sealed class DirectivityTests
{
    [Fact]
    public void Axis_follows_yaw_from_plus_x_towards_plus_z_and_pitch_up()
    {
        AssertClose(new Vec3(1, 0, 0), Directivity.Axis(0, 0));
        AssertClose(new Vec3(0, 0, 1), Directivity.Axis(90, 0));
        AssertClose(new Vec3(0, 1, 0), Directivity.Axis(0, 90));
    }

    [Fact]
    public void Cardioid_is_3_on_axis_0_75_at_90_degrees_and_0_behind()
    {
        var axis = Directivity.Axis(0, 0);
        Assert.Equal(3, Directivity.Factor(SourcePattern.Cardioid, axis, new Vec3(1, 0, 0)), 12);
        Assert.Equal(0.75, Directivity.Factor(SourcePattern.Cardioid, axis, new Vec3(0, 0, 1)), 12); // −6 dB vs axis
        Assert.Equal(0, Directivity.Factor(SourcePattern.Cardioid, axis, new Vec3(-1, 0, 0)), 12);
    }

    [Fact]
    public void Cardioid_averages_to_1_over_the_sphere_so_power_is_unchanged()
    {
        // Fibonacci sphere: evenly spread directions.
        const int n = 20_000;
        var axis = Directivity.Axis(30, 20);
        double golden = Math.PI * (3 - Math.Sqrt(5)), sum = 0;
        for (int i = 0; i < n; i++)
        {
            double y = 1 - 2 * (i + 0.5) / n, r = Math.Sqrt(1 - y * y), phi = golden * i;
            sum += Directivity.Factor(SourcePattern.Cardioid, axis, new Vec3(r * Math.Cos(phi), y, r * Math.Sin(phi)));
        }
        Assert.Equal(1, sum / n, 3);
    }

    [Fact]
    public void Omni_is_1_everywhere() =>
        Assert.Equal(1, Directivity.Factor(SourcePattern.Omni, new Vec3(1, 0, 0), new Vec3(-1, 0, 0)));

    private static void AssertClose(Vec3 expected, Vec3 actual)
    {
        Assert.Equal(expected.X, actual.X, 12);
        Assert.Equal(expected.Y, actual.Y, 12);
        Assert.Equal(expected.Z, actual.Z, 12);
    }
}
