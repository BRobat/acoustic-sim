/**
 * Editing furniture boxes: add, move, resize, turn, rename, delete. Positions and sizes are taken as given
 * (snapping is the caller's job); validation reports boxes that end up in a wall, a column, another box
 * or the ceiling. Pure TypeScript.
 */
import { snap } from './grid';
import { allLoops } from './loops';
import { normalizeAim } from './objects';
import { footprintsOverlap, onPlan, segmentEntersBox } from './panel-layout';
import { Furniture, IdFactory, Rejection, RoomDoc, defaultIdFactory, reject } from './types';

/** A new box: a 1 × 0.6 m footprint, 0.75 m tall (about a desk). */
export const DEFAULT_FURNITURE_SIZE = { width: 1, depth: 0.6, height: 0.75 } as const;

/** The editable fields of a box. */
export type FurniturePatch = Partial<Omit<Furniture, 'id'>>;

function nextBoxName(existing: readonly Furniture[]): string {
  let max = 0;
  for (const f of existing) {
    const m = /^Box (\d+)$/.exec(f.name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `Box ${max + 1}`;
}

export function addFurniture(
  doc: RoomDoc,
  at: { x: number; z: number },
  materialId: string,
  newId: IdFactory = defaultIdFactory,
): { doc: RoomDoc; id: string } {
  const box: Furniture = {
    id: newId(),
    name: nextBoxName(doc.furniture),
    materialId,
    x: at.x,
    z: at.z,
    ...DEFAULT_FURNITURE_SIZE,
    yawDeg: 0,
  };
  return { doc: { ...doc, furniture: [...doc.furniture, box] }, id: box.id };
}

export function findFurniture(doc: RoomDoc, id: string): Furniture | undefined {
  return doc.furniture.find((f) => f.id === id);
}

/** Changes any fields of a box. Yaw is normalised to (-180, 180]; sizes must be positive and finite. */
export function updateFurniture(doc: RoomDoc, id: string, patch: FurniturePatch): RoomDoc | Rejection {
  const box = findFurniture(doc, id);
  if (!box) return reject('Box not found');
  const next: Furniture = { ...box, ...patch };
  for (const v of [next.width, next.depth, next.height]) if (!(v > 0) || !Number.isFinite(v)) return reject('Sizes must be positive');
  if (![next.x, next.z, next.yawDeg].every(Number.isFinite)) return reject('Invalid position');
  const yawDeg = normalizeAim(next.yawDeg, 0).yawDeg;
  const updated = { ...next, yawDeg };
  if ((Object.keys(updated) as (keyof Furniture)[]).every((k) => updated[k] === box[k])) return doc;
  return { ...doc, furniture: doc.furniture.map((f) => (f.id === id ? updated : f)) };
}

export function moveFurniture(doc: RoomDoc, id: string, at: { x: number; z: number }): RoomDoc | Rejection {
  return updateFurniture(doc, id, { x: at.x, z: at.z });
}

/** Turns a box by `deltaDeg` around its centre. */
export function rotateFurniture(doc: RoomDoc, id: string, deltaDeg: number): RoomDoc | Rejection {
  const box = findFurniture(doc, id);
  if (!box) return reject('Box not found');
  return updateFurniture(doc, id, { yawDeg: box.yawDeg + deltaDeg });
}

export function deleteFurniture(doc: RoomDoc, id: string): RoomDoc | Rejection {
  if (!findFurniture(doc, id)) return reject('Box not found');
  return { ...doc, furniture: doc.furniture.filter((f) => f.id !== id) };
}


/** Does the box stand clear of every wall, column and other box (touching is fine)? */
export function furnitureFits(doc: RoomDoc, f: Furniture): boolean {
  if (!onPlan(doc, f.x, f.z)) return false;
  for (const loop of allLoops(doc)) {
    const n = loop.vertices.length;
    for (let i = 0; i < n; i++) if (segmentEntersBox(f, loop.vertices[i], loop.vertices[(i + 1) % n])) return false;
  }
  return !doc.furniture.some((o) => o.id !== f.id && footprintsOverlap(f, o));
}

/**
 * Moves a box that runs into a wall, a column or another box to the nearest free spot on the snap
 * grid, within about its own size. Returns the document unchanged when it already fits or no spot does.
 */
export function fitFurniture(doc: RoomDoc, id: string): RoomDoc {
  const box = findFurniture(doc, id);
  if (!box || furnitureFits(doc, box)) return doc;
  const step = doc.snapStep;
  const n = Math.ceil((Math.hypot(box.width, box.depth) / 2 + step) / step);
  const offsets: [number, number][] = [];
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) offsets.push([i, j]);
  offsets.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
  for (const [i, j] of offsets) {
    const moved = { ...box, x: snap(box.x + i * step, step), z: snap(box.z + j * step, step) };
    if (furnitureFits(doc, moved)) return { ...doc, furniture: doc.furniture.map((f) => (f.id === id ? moved : f)) };
  }
  return doc;
}
