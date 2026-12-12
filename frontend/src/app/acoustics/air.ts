import { BAND_CENTERS_HZ } from './bands';

/** Air conditions for atmospheric absorption. */
export interface AirConditions {
  temperatureC: number;
  humidityPct: number;
}

/** Typical indoor air: 20 °C, 50 % RH. */
export const DEFAULT_AIR: AirConditions = { temperatureC: 20, humidityPct: 50 };

/**
 * Atmospheric absorption α_air(f) in dB/m, ISO 9613-1 at standard pressure (101.325 kPa).
 * A direct port of the backend's `Air.AbsorptionDbPerMetre`.
 */
export function airAbsorptionDbPerMetre(
  frequencyHz: number,
  temperatureC: number,
  humidityPct: number,
): number {
  const T0 = 293.15;
  const T01 = 273.16;
  const T = temperatureC + 273.15;
  const tr = T / T0;

  const C = -6.8346 * Math.pow(T01 / T, 1.261) + 4.6151;
  const h = humidityPct * Math.pow(10, C); // molar concentration of water vapour, %

  const frO = 24 + (4.04e4 * h * (0.02 + h)) / (0.391 + h);
  const frN = Math.pow(tr, -0.5) * (9 + 280 * h * Math.exp(-4.17 * (Math.pow(tr, -1 / 3) - 1)));

  const f2 = frequencyHz * frequencyHz;
  return (
    8.686 *
    f2 *
    (1.84e-11 * Math.sqrt(tr) +
      Math.pow(tr, -2.5) *
        ((0.01275 * Math.exp(-2239.1 / T)) / (frO + f2 / frO) +
          (0.1068 * Math.exp(-3352.0 / T)) / (frN + f2 / frN)))
  );
}

/** Energy attenuation coefficient m = α_air / (10·lg e), in 1/m, so that E(d) = E₀·e^(−m·d). */
export function airEnergyAttenuationPerMetre(
  frequencyHz: number,
  temperatureC: number,
  humidityPct: number,
): number {
  return airAbsorptionDbPerMetre(frequencyHz, temperatureC, humidityPct) / (10 / Math.LN10);
}

/** m per octave band (nominal centre frequencies). */
export function airAttenuationPerBand(air: AirConditions = DEFAULT_AIR): number[] {
  return BAND_CENTERS_HZ.map((f) =>
    airEnergyAttenuationPerMetre(f, air.temperatureC, air.humidityPct),
  );
}
