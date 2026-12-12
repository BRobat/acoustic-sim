import { BAND_COUNT, BandValues, assertBandValues } from './bands';

/**
 * Statistical (diffuse-field) reverberation estimate. Pure functions, no Angular, no geometry: the caller
 * passes the room volume, the absorbing surfaces with their areas, and any absorbing objects.
 *
 * Assumptions (shown to users as the model's limits): a diffuse sound field, a room that is not long, flat or
 * coupled to another space, and frequencies above the room's Schroeder frequency.
 */

/** A flat surface: area in m² and random-incidence absorption coefficient α per band (0…1). */
export interface AbsorbingSurface {
  readonly id: string;
  readonly area: number;
  readonly absorption: BandValues;
}

/**
 * An absorbing object described by its equivalent absorption area per object (m² per band), as measured with
 * ISO 354 for single objects (a sofa, a chair, a person). `count` identical objects.
 */
export interface AbsorbingObject {
  readonly id: string;
  readonly count: number;
  readonly absorptionArea: BandValues;
}

export interface ReverbInput {
  /** Air volume in m³. */
  readonly volume: number;
  readonly surfaces: readonly AbsorbingSurface[];
  readonly objects?: readonly AbsorbingObject[];
  /** Air energy attenuation m per band, in 1/m (see `airAttenuationPerBand`). Omit for no air absorption. */
  readonly airAttenuationPerMetre?: BandValues;
}

/** How much one surface or object contributes, in m² per band. */
export interface Contribution {
  readonly id: string;
  readonly kind: 'surface' | 'object';
  readonly absorptionArea: number[];
}

export interface ReverbResult {
  readonly volume: number;
  /** S, the total area of the surfaces (objects are not surfaces). */
  readonly totalSurfaceArea: number;
  /** Σ Sᵢαᵢ of the surfaces, per band. */
  readonly surfaceAbsorptionArea: number[];
  /** Σ of the objects' absorption areas, per band. */
  readonly objectAbsorptionArea: number[];
  /** Surfaces plus objects, without air: the equivalent absorption area A per band. */
  readonly absorptionArea: number[];
  /** 4·m·V per band. */
  readonly airAbsorptionArea: number[];
  /** ᾱ = Σ Sᵢαᵢ / S of the surfaces, per band. */
  readonly meanAbsorption: number[];
  /** Sabine: T = 0.161·V / (A + 4mV), in s. */
  readonly sabine: number[];
  /** Eyring: T = 0.161·V / (−S·ln(1 − ᾱ) + A_objects + 4mV), in s. */
  readonly eyring: number[];
  readonly contributions: Contribution[];
}

/** 24·ln(10)/c rounded as in ISO 3382 and EN 12354-6 (c ≈ 343 m/s). */
export const SABINE_CONSTANT = 0.161;

export function estimateReverb(input: ReverbInput): ReverbResult {
  validateInput(input);
  const { volume, surfaces } = input;
  const objects = input.objects ?? [];
  const air = input.airAttenuationPerMetre ?? new Array<number>(BAND_COUNT).fill(0);

  const contributions: Contribution[] = [
    ...surfaces.map((s) => ({
      id: s.id,
      kind: 'surface' as const,
      absorptionArea: s.absorption.map((a) => a * s.area),
    })),
    ...objects.map((o) => ({
      id: o.id,
      kind: 'object' as const,
      absorptionArea: o.absorptionArea.map((a) => a * o.count),
    })),
  ];

  const totalSurfaceArea = surfaces.reduce((sum, s) => sum + s.area, 0);
  const sumBy = (kind: Contribution['kind']) =>
    band((b) =>
      contributions.filter((c) => c.kind === kind).reduce((sum, c) => sum + c.absorptionArea[b], 0),
    );
  const surfaceAbsorptionArea = sumBy('surface');
  const objectAbsorptionArea = sumBy('object');
  const absorptionArea = band((b) => surfaceAbsorptionArea[b] + objectAbsorptionArea[b]);
  const airAbsorptionArea = band((b) => 4 * air[b] * volume);
  const meanAbsorption = band((b) => surfaceAbsorptionArea[b] / totalSurfaceArea);

  const sabine = band(
    (b) => (SABINE_CONSTANT * volume) / (absorptionArea[b] + airAbsorptionArea[b]),
  );
  const eyring = band(
    (b) =>
      (SABINE_CONSTANT * volume) /
      (-totalSurfaceArea * Math.log(1 - meanAbsorption[b]) +
        objectAbsorptionArea[b] +
        airAbsorptionArea[b]),
  );

  return {
    volume,
    totalSurfaceArea,
    surfaceAbsorptionArea,
    objectAbsorptionArea,
    absorptionArea,
    airAbsorptionArea,
    meanAbsorption,
    sabine,
    eyring,
    contributions,
  };
}

/** Schroeder frequency f_s = 2000·√(T_mid / V): below it, room modes dominate and the estimate is unreliable. */
export function schroederFrequency(reverbTimes: BandValues, volume: number): number {
  return 2000 * Math.sqrt((reverbTimes[2] + reverbTimes[3]) / 2 / volume);
}

function band(f: (b: number) => number): number[] {
  return Array.from({ length: BAND_COUNT }, (_, b) => f(b));
}

/** Rejects input the formulas cannot handle. Plausibility (odd but possible input) is a separate warnings step. */
function validateInput(input: ReverbInput): void {
  if (!(input.volume > 0) || !Number.isFinite(input.volume))
    throw new RangeError('volume must be a positive number');
  if (input.surfaces.length === 0) throw new RangeError('at least one surface is needed');
  for (const s of input.surfaces) {
    if (!(s.area >= 0) || !Number.isFinite(s.area))
      throw new RangeError(`surface ${s.id}: area must be ≥ 0`);
    assertBandValues(s.absorption, `surface ${s.id}`);
    if (s.absorption.some((a) => a < 0 || a >= 1))
      throw new RangeError(`surface ${s.id}: absorption coefficients must be in [0, 1)`);
  }
  if (!(input.surfaces.reduce((sum, s) => sum + s.area, 0) > 0))
    throw new RangeError('total surface area must be > 0');
  for (const o of input.objects ?? []) {
    if (!(o.count >= 0) || !Number.isFinite(o.count))
      throw new RangeError(`object ${o.id}: count must be ≥ 0`);
    assertBandValues(o.absorptionArea, `object ${o.id}`);
    if (o.absorptionArea.some((a) => a < 0))
      throw new RangeError(`object ${o.id}: absorption area must be ≥ 0`);
  }
  if (input.airAttenuationPerMetre) {
    assertBandValues(input.airAttenuationPerMetre, 'air attenuation');
    if (input.airAttenuationPerMetre.some((m) => m < 0))
      throw new RangeError('air attenuation must be ≥ 0');
  }
}
