import { hasPanels } from './panel-layout';
import { RoomDoc, WallLoop } from './types';

/**
 * The geometry document as the API sends and receives it (BE §3.2). Rooms without columns are
 * written as `schemaVersion: 1` without `holes`, so they still work with a backend that only knows
 * v1; rooms with columns are written as `schemaVersion: 2` (spec §13, v2 proposal); rooms with
 * floor or ceiling panels (cuts or planes) as `schemaVersion: 3`.
 */
export type RoomDocJson = Omit<RoomDoc, 'holes' | 'schemaVersion'> & {
  readonly schemaVersion: 1 | 2 | 3;
  readonly holes?: readonly WallLoop[];
};

export function roomFromJson(json: RoomDocJson): RoomDoc {
  return { ...json, holes: json.holes ?? [] };
}

export function roomToJson(doc: RoomDoc): RoomDocJson {
  const { holes, ...rest } = doc;
  if (hasPanels(doc)) return { ...rest, schemaVersion: 3, holes };
  return holes.length ? { ...rest, schemaVersion: 2, holes } : { ...rest, schemaVersion: 1 };
}
