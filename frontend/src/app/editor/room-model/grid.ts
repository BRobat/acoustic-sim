/** Geometric tolerance, matching the backend's 1e-6 (BE §4). */
export const EPS = 1e-6;

/** Removes float noise (rounds to 1e-9) and normalises -0 to 0. */
export function clean(v: number): number {
  const r = Math.round(v * 1e9) / 1e9;
  return r === 0 ? 0 : r;
}

/** Rounds to the nearest multiple of `step`. */
export function snap(v: number, step: number): number {
  return clean(Math.round(v / step) * step);
}

/** True when `v` is a multiple of `step` (within EPS). */
export function onGrid(v: number, step: number): boolean {
  return Math.abs(v - Math.round(v / step) * step) < EPS;
}

export function nearlyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) < EPS;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
