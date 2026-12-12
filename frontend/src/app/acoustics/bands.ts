/** The six octave bands used everywhere (same as the backend's `Bands`). Index b = 0…5. */
export const BAND_CENTERS_HZ = [125, 250, 500, 1000, 2000, 4000] as const;

export const BAND_COUNT = BAND_CENTERS_HZ.length;

/** One value per octave band, 125 Hz first. */
export type BandValues = readonly number[];

/** Index of the 500 Hz and 1 kHz bands, used for mid-frequency averages. */
export const MID_BANDS = [2, 3] as const;

export function bandsOf(value: number): number[] {
  return BAND_CENTERS_HZ.map(() => value);
}

/** Mean of the 500 Hz and 1 kHz values (T_mid, as in ISO 3382-2 and DIN 18041). */
export function midValue(values: BandValues): number {
  return (values[MID_BANDS[0]] + values[MID_BANDS[1]]) / 2;
}

export function assertBandValues(values: BandValues, what: string): void {
  if (values.length !== BAND_COUNT)
    throw new RangeError(`${what}: expected ${BAND_COUNT} band values, got ${values.length}`);
  for (const v of values)
    if (!Number.isFinite(v)) throw new RangeError(`${what}: band values must be finite numbers`);
}
