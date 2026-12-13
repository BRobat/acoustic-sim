import { airAbsorptionDbPerMetre, airAttenuationPerBand } from './air';

describe('air absorption (ISO 9613-1)', () => {
  // Expected values from an independent evaluation of ISO 9613-1 eqs. (3)–(5) at 20 °C, 50 % RH, 101.325 kPa,
  // nominal band centres, in dB/km. They agree with the commonly quoted ≈4.7 dB/km at 1 kHz.
  const expectedDbPerKm = [0.44, 1.31, 2.728, 4.665, 9.887, 29.666];

  it('matches an independent evaluation at 20 °C / 50 % RH', () => {
    [125, 250, 500, 1000, 2000, 4000].forEach((f, b) => {
      expect(airAbsorptionDbPerMetre(f, 20, 50) * 1000).toBeCloseTo(expectedDbPerKm[b], 2);
    });
  });

  it('converts dB/m to an energy coefficient m (1/m)', () => {
    const m = airAttenuationPerBand({ temperatureC: 20, humidityPct: 50 });
    // m = α_dB / (10·lg e) = α_dB / 4.3429
    expect(m[3]).toBeCloseTo(4.665e-3 / 4.3429, 6);
    expect(m.every((x, i) => i === 0 || x > m[i - 1])).toBe(true);
  });

  it('drier air absorbs more at 4 kHz', () => {
    expect(airAbsorptionDbPerMetre(4000, 20, 20)).toBeGreaterThan(
      airAbsorptionDbPerMetre(4000, 20, 50),
    );
  });
});
