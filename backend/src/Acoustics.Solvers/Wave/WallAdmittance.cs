namespace Acoustics.Solvers.Wave;

/// <summary>Absorption coefficient α → normalised wall admittance ξ = ρc/Z (real, frequency-independent in v1).</summary>
internal static class WallAdmittance
{
    /// <summary>
    /// Treats α as the random-incidence value, which is what material tables list: finds the ξ whose absorption, averaged
    /// over all directions (Paris' formula), is α. A wall with real ξ can reach at most α ≈ 0.95; higher values are capped.
    /// </summary>
    public static double FromRandomIncidence(double alpha)
    {
        const double best = 0.64; // ξ with the highest random-incidence absorption
        if (alpha >= RandomIncidenceAbsorption(best)) return best;
        double low = 0, high = best;
        for (int i = 0; i < 60; i++)
        {
            double mid = (low + high) / 2;
            if (RandomIncidenceAbsorption(mid) < alpha) low = mid; else high = mid;
        }
        return (low + high) / 2;
    }

    /// <summary>∫ α(θ)·sin 2θ dθ with α(θ) = 4ξcosθ/(ξ + cosθ)², solved analytically.</summary>
    public static double RandomIncidenceAbsorption(double xi) =>
        xi <= 0 ? 0 : 8 * xi * (1 + xi / (1 + xi) - 2 * xi * Math.Log((1 + xi) / xi));
}
