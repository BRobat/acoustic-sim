namespace Acoustics.Domain.Physics;

/// <summary>Source directivity (spec §7.1).</summary>
public static class Directivity
{
    /// <summary>Source axis from yaw (around +Y, from +X towards +Z) and pitch (up from the XZ plane), in degrees.</summary>
    public static Vec3 Axis(double yawDeg, double pitchDeg)
    {
        double yaw = yawDeg * Math.PI / 180, pitch = pitchDeg * Math.PI / 180;
        return new Vec3(Math.Cos(pitch) * Math.Cos(yaw), Math.Sin(pitch), Math.Cos(pitch) * Math.Sin(yaw));
    }

    /// <summary>
    /// Directivity factor Q in the given emission direction. Omni: 1. Cardioid: 3·((1 + cos θ)/2)²,
    /// which averages to 1 over the sphere, so total radiated power is unchanged.
    /// </summary>
    public static double Factor(SourcePattern pattern, Vec3 axis, Vec3 direction)
    {
        if (pattern == SourcePattern.Omni) return 1;

        double cos = Math.Clamp(axis.Normalized().Dot(direction.Normalized()), -1, 1);
        double p = (1 + cos) / 2;
        return 3 * p * p;
    }
}
