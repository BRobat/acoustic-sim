import { hasOpenings } from './openings';
import { hasPanels } from './panel-layout';
import { Furniture, RoomDoc, WallLoop } from './types';

/**
 * The geometry document as the API sends and receives it (BE §3.2). Rooms without columns are
 * written as `schemaVersion: 1` without `holes`, so they still work with a backend that only knows
 * v1; rooms with columns are written as `schemaVersion: 2` (spec §13, v2 proposal); rooms with
 * floor or ceiling panels (cuts or planes) as `schemaVersion: 3`; rooms with furniture as
 * `schemaVersion: 4`; rooms with windows or doors as `schemaVersion: 5`. `furniture` is only written when there is
 * some (or in v5). A furnishing type or rating requires v6.
 */
export type RoomDocJson = Omit<RoomDoc, 'holes' | 'furniture' | 'schemaVersion'> & {
  readonly schemaVersion: 1 | 2 | 3 | 4 | 5 | 6;
  readonly holes?: readonly WallLoop[];
  readonly furniture?: readonly Furniture[];
};

export function roomFromJson(json: RoomDocJson): RoomDoc {
  return { ...json, holes: json.holes ?? [], furniture: json.furniture ?? [] };
}

export function roomToJson(doc: RoomDoc): RoomDocJson {
  const { holes, furniture, ...rest } = doc;
  if (furniture.some((f) => f.furnishingType || f.rating))
    return { ...rest, schemaVersion: 6, holes, furniture };
  if (hasOpenings(doc)) return { ...rest, schemaVersion: 5, holes, furniture };
  if (furniture.length) return { ...rest, schemaVersion: 4, holes, furniture };
  if (hasPanels(doc)) return { ...rest, schemaVersion: 3, holes };
  return holes.length ? { ...rest, schemaVersion: 2, holes } : { ...rest, schemaVersion: 1 };
}
