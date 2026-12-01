namespace Acoustics.Domain.Physics;

/// <summary>Properties of air (spec §7.1). Temperatures in °C, humidity in % RH, standard pressure.</summary>
public static class Air
{
    /// <summary>c = 331.3·√(1 + T/273.15), in m/s.</summary>
    public static double SpeedOfSound(double temperatureC) =>
        331.3 * Math.Sqrt(1 + temperatureC / 273.15);

    /// <summary>ρ = 101325 / (287.05·(T + 273.15)), in kg/m³ (dry air approximation).</summary>
    public static double Density(double temperatureC) =>
        101325 / (287.05 * (temperatureC + 273.15));

    /// <summary>Characteristic impedance ρc, in rayl (Pa·s/m).</summary>
    public static double CharacteristicImpedance(double temperatureC) =>
        Density(temperatureC) * SpeedOfSound(temperatureC);

    /// <summary>Atmospheric absorption α_air(f) in dB/m, ISO 9613-1 at standard pressure.</summary>
    public static double AbsorptionDbPerMetre(double frequencyHz, double temperatureC, double humidityPct)
    {
        const double T0 = 293.15, T01 = 273.16;
        double T = temperatureC + 273.15;
        double tr = T / T0;

        double C = -6.8346 * Math.Pow(T01 / T, 1.261) + 4.6151;
        double h = humidityPct * Math.Pow(10, C); // molar concentration of water vapour, %

        double frO = 24 + 4.04e4 * h * (0.02 + h) / (0.391 + h);
        double frN = Math.Pow(tr, -0.5) * (9 + 280 * h * Math.Exp(-4.170 * (Math.Pow(tr, -1.0 / 3) - 1)));

        double f2 = frequencyHz * frequencyHz;
        return 8.686 * f2 * (
            1.84e-11 * Math.Sqrt(tr)
            + Math.Pow(tr, -2.5) * (
                0.01275 * Math.Exp(-2239.1 / T) / (frO + f2 / frO)
                + 0.1068 * Math.Exp(-3352.0 / T) / (frN + f2 / frN)));
    }

    /// <summary>Energy attenuation coefficient m = α_air / 4.343, in 1/m, so that E(d) = E₀·e^(−m·d).</summary>
    public static double EnergyAttenuationPerMetre(double frequencyHz, double temperatureC, double humidityPct) =>
        AbsorptionDbPerMetre(frequencyHz, temperatureC, humidityPct) / (10 / Math.Log(10));

    /// <summary><see cref="EnergyAttenuationPerMetre"/> for each of the 6 bands.</summary>
    public static double[] EnergyAttenuationPerBand(double temperatureC, double humidityPct) =>
        Bands.CentersHz.Select(f => EnergyAttenuationPerMetre(f, temperatureC, humidityPct)).ToArray();
}
