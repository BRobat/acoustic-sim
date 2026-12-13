import { BandValues, MID_BANDS } from './bands';

/**
 * Plausibility warnings: input that is possible but probably wrong, or a room where the estimate is less reliable.
 * They never block the calculation (hard errors are the validator's job). Each warning is a code plus parameters,
 * so the text can be translated (see `messages.en.ts`).
 */
export type WarningSeverity = 'warning' | 'info';

export interface InputWarning {
  readonly code: WarningCode;
  readonly severity: WarningSeverity;
  readonly params: Readonly<Record<string, number | string>>;
  /** Elements the warning is about (surface or material ids), for highlighting. */
  readonly ids: readonly string[];
}

export type WarningCode =
  | 'dims.height_low'
  | 'dims.height_high'
  | 'dims.floor_small'
  | 'dims.floor_large'
  | 'shape.long_room'
  | 'shape.not_convex'
  | 'absorption.mean_very_low'
  | 'absorption.mean_very_high'
  | 'absorption.extreme_material'
  | 'openings.none'
  | 'model.low_frequency';

/** The facts about a room the checks need; geometry-free so the core stays independent of the editor. */
export interface RoomFacts {
  readonly floorArea: number;
  readonly volume: number;
  readonly minHeight: number;
  readonly maxHeight: number;
  /** Sides of the smallest rectangle around the floor plan, longest first. */
  readonly planLength: number;
  readonly planWidth: number;
  /** False for L-shapes, rooms with columns and other shapes that may behave like coupled spaces. */
  readonly convex: boolean;
  readonly openingCount: number;
  /** Surfaces with their area and absorption coefficients. */
  readonly surfaces: readonly { id: string; area: number; absorption: BandValues }[];
  /** Mean absorption ᾱ per band and the Schroeder frequency, from the estimate. */
  readonly meanAbsorption: BandValues;
  readonly schroederHz: number;
}

/** Thresholds, chosen for residential rooms and small offices or cafés. */
export const WARNING_LIMITS = {
  minHeight: 2.2,
  maxHeight: 4.5,
  minFloorArea: 4,
  maxFloorArea: 150,
  maxAspect: 3,
  minMeanAbsorption: 0.02,
  maxMeanAbsorption: 0.5,
  extremeAlpha: 0.95,
  lowestBandHz: 125,
} as const;

export function inputWarnings(f: RoomFacts): InputWarning[] {
  const L = WARNING_LIMITS;
  const out: InputWarning[] = [];
  const add = (
    code: WarningCode,
    severity: WarningSeverity,
    params: Record<string, number | string> = {},
    ids: string[] = [],
  ) => out.push({ code, severity, params, ids });

  if (f.minHeight < L.minHeight)
    add('dims.height_low', 'warning', { height: round(f.minHeight), limit: L.minHeight });
  if (f.maxHeight > L.maxHeight)
    add('dims.height_high', 'warning', { height: round(f.maxHeight), limit: L.maxHeight });
  if (f.floorArea < L.minFloorArea)
    add('dims.floor_small', 'warning', { area: round(f.floorArea), limit: L.minFloorArea });
  if (f.floorArea > L.maxFloorArea)
    add('dims.floor_large', 'warning', { area: round(f.floorArea), limit: L.maxFloorArea });

  const aspect = f.planWidth > 0 ? f.planLength / f.planWidth : Infinity;
  if (aspect > L.maxAspect)
    add('shape.long_room', 'warning', { ratio: round(aspect, 1), limit: L.maxAspect });
  if (!f.convex) add('shape.not_convex', 'warning');

  const meanMid = (f.meanAbsorption[MID_BANDS[0]] + f.meanAbsorption[MID_BANDS[1]]) / 2;
  if (meanMid < L.minMeanAbsorption)
    add('absorption.mean_very_low', 'warning', {
      alpha: round(meanMid, 3),
      limit: L.minMeanAbsorption,
    });
  if (meanMid > L.maxMeanAbsorption)
    add('absorption.mean_very_high', 'warning', {
      alpha: round(meanMid, 2),
      limit: L.maxMeanAbsorption,
    });

  const extreme = f.surfaces.filter(
    (s) => s.area > 0 && s.absorption.filter((a) => a >= L.extremeAlpha).length >= 3,
  );
  if (extreme.length)
    add(
      'absorption.extreme_material',
      'warning',
      { limit: L.extremeAlpha, count: extreme.length },
      extreme.map((s) => s.id),
    );

  if (f.openingCount === 0) add('openings.none', 'info');
  if (f.schroederHz > L.lowestBandHz)
    add('model.low_frequency', 'info', { hz: Math.round(f.schroederHz) });
  return out;
}

function round(v: number, digits = 2): number {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
}

/** Sides of the smallest-area rectangle around a convex or concave polygon (tests each edge direction). */
export function planRectangle(points: readonly { x: number; z: number }[]): {
  length: number;
  width: number;
} {
  let best = { area: Infinity, length: 0, width: 0 };
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 1e-9) continue;
    const ux = (b.x - a.x) / len;
    const uz = (b.z - a.z) / len;
    let minU = Infinity,
      maxU = -Infinity,
      minV = Infinity,
      maxV = -Infinity;
    for (const p of points) {
      const u = p.x * ux + p.z * uz;
      const v = -p.x * uz + p.z * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const w = maxU - minU;
    const h = maxV - minV;
    if (w * h < best.area - 1e-9)
      best = { area: w * h, length: Math.max(w, h), width: Math.min(w, h) };
  }
  return { length: best.length, width: best.width };
}

/** True when every turn of the loop goes the same way (collinear corners allowed). */
export function isConvex(points: readonly { x: number; z: number }[]): boolean {
  let sign = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const c = points[(i + 2) % points.length];
    const cross = (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);
    if (Math.abs(cross) < 1e-9) continue;
    const s = Math.sign(cross);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}
