import { BandValues } from './bands';
import { AbsorbingSurface } from './reverb';

/** A window, door or other area set into a parent surface, with its own absorption. */
export interface Opening {
  readonly id: string;
  readonly area: number;
  readonly absorption: BandValues;
}

/**
 * Splits a surface into its net area plus its openings, e.g. a 13 m² wall with a 4 m² window becomes a 9 m² wall and
 * a 4 m² window. Throws if the openings are larger than the surface.
 */
export function withOpenings(
  parent: AbsorbingSurface,
  openings: readonly Opening[],
): AbsorbingSurface[] {
  const openArea = openings.reduce((sum, o) => sum + o.area, 0);
  if (openings.some((o) => !(o.area >= 0)))
    throw new RangeError(`openings in ${parent.id} must have area ≥ 0`);
  if (openArea > parent.area + 1e-9)
    throw new RangeError(
      `openings in ${parent.id} (${openArea.toFixed(2)} m²) exceed its area (${parent.area.toFixed(2)} m²)`,
    );
  return [{ ...parent, area: Math.max(0, parent.area - openArea) }, ...openings];
}
