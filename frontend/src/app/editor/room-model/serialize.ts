import { BOX, FURNITURE_MODELS } from './catalogue';
import { hasPanels } from './panel-layout';
import { Furniture, RoomDoc, WallLoop } from './types';

/**
 * The geometry document as the API sends and receives it (BE §3.2). Rooms without columns are
 * written as `schemaVersion: 1` without `holes`, so they still work with a backend that only knows
 * v1; rooms with columns are written as `schemaVersion: 2` (spec §13, v2 proposal); rooms with
 * floor or ceiling panels (cuts or planes) as `schemaVersion: 3`; rooms with furniture as
 * `schemaVersion: 4`. Model identifiers and exterior wall windows require version 5 on write.
 */
export type RoomDocJson = Omit<RoomDoc, 'holes' | 'furniture' | 'schemaVersion'> & {
  readonly schemaVersion: 1 | 2 | 3 | 4 | 5;
  readonly holes?: readonly WallLoop[];
  readonly furniture?: readonly Furniture[];
};

// Older v4 servers discarded modelId while keeping the generated catalogue name.
// Only infer from exact numbered labels, never from dimensions or acoustic material.
function legacyModel(item: Furniture) {
  if (item.modelId != null) return undefined;
  const label = /^(.*) [1-9]\d*$/.exec(item.name)?.[1];
  return FURNITURE_MODELS.find(m => m !== BOX && m.label === label);
}

export function roomFromJson(json: RoomDocJson): RoomDoc {
  const items = json.furniture ?? [];
  const furniture = json.schemaVersion === 4 ? items.map(item => {
    const model = legacyModel(item);
    return model ? { ...item, modelId: model.id } : item;
  }) : items;
  return { ...json, holes: json.holes ?? [], furniture };
}

export function roomToJson(doc: RoomDoc): RoomDocJson {
  const { holes, furniture, ...rest } = doc;
  // A v4-only API must reject the save instead of silently stripping model IDs.
  // An intentional box renamed to a catalogue label must also stay a box on reload.
  if (doc.walls.some(w => w.windows?.length) || furniture.some(f => f.modelId != null || legacyModel(f))) {
    return { ...rest, schemaVersion: 5, holes, furniture };
  }
  if (furniture.length) return { ...rest, schemaVersion: 4, holes, furniture };
  if (hasPanels(doc)) return { ...rest, schemaVersion: 3, holes };
  return holes.length ? { ...rest, schemaVersion: 2, holes } : { ...rest, schemaVersion: 1 };
}
