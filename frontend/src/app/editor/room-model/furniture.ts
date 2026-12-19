/**
 * Editing furniture boxes: add, move, resize, turn, rename, delete, one at a time or as a group, and copy and
 * paste. Positions and sizes are taken as given (snapping is the caller's job); validation reports boxes that end
 * up in a wall, a column, another box or the ceiling. Pure TypeScript.
 */
import { BOX, FurnitureModel } from './catalogue';
import { snap } from './grid';
import { allLoops } from './loops';
import { normalizeAim } from './objects';
import { boxesCollide, floorY, footprint, furnitureExtent, onPlan, segmentEntersBox } from './panel-layout';
import { Furniture, IdFactory, Rejection, RoomDoc, defaultIdFactory, reject } from './types';

/** A new box: a 1 × 0.6 m footprint, 0.75 m tall (about a desk). */
export const DEFAULT_FURNITURE_SIZE = BOX.size;

/** The editable fields of a box. */
export type FurniturePatch = Partial<Omit<Furniture, 'id'>>;

/** `name` with the next free number: "Box" → "Box 4", "Leg 2" → "Leg 3" (a plain "Leg" counts as 1). */
function nextName(existing: readonly Furniture[], name: string): string {
  const stem = name.replace(/ \d+$/, '');
  let max = 0;
  for (const f of existing) {
    if (f.name === stem) max = Math.max(max, 1);
    else if (f.name.startsWith(stem + ' ') && /^\d+$/.test(f.name.slice(stem.length + 1))) {
      max = Math.max(max, Number(f.name.slice(stem.length + 1)));
    }
  }
  return `${stem} ${max + 1}`;
}

/** A box with `elevation` written only when it is above 0 (documents leave out the default). */
function withElevation(f: Furniture, elevation: number): Furniture {
  const { elevation: _, ...rest } = f;
  return elevation > 1e-9 ? { ...rest, elevation } : rest;
}

/**
 * Place the model at its default size. Mounted pieces keep their floor clearance
 * unless the surface under the pointer is higher.
 */
export function addFurniture(
  doc: RoomDoc,
  at: { x: number; z: number },
  materialId: string,
  newId: IdFactory = defaultIdFactory,
  standOn?: number,
  model: FurnitureModel = BOX,
): { doc: RoomDoc; id: string } {
  const flat: Furniture = {
    id: newId(),
    name: nextName(doc.furniture, model.label),
    ...(model.id === 'box' ? {} : { modelId: model.id }),
    materialId,
    x: at.x,
    z: at.z,
    ...model.size,
    yawDeg: 0,
  };
  const support = standOn === undefined ? 0 : standOn - furnitureExtent(doc, flat).base;
  const box = withElevation(flat, Math.max(model.elevation, support));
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
  const elevation = next.elevation ?? 0;
  if (!Number.isFinite(elevation) || elevation < 0) return reject('Elevation must be 0 or more');
  const yawDeg = normalizeAim(next.yawDeg, 0).yawDeg;
  const updated = withElevation({ ...next, yawDeg }, elevation);
  const keys = new Set([...Object.keys(updated), ...Object.keys(box)]) as Set<keyof Furniture>;
  if ([...keys].every((k) => updated[k] === box[k])) return doc;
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

/**
 * Does the box stand clear of every wall, column and other box (touching is fine, so is resting on top)? Boxes in
 * `ignore` don't count (the rest of a group moving together).
 */
export function furnitureFits(doc: RoomDoc, f: Furniture, ignore: ReadonlySet<string> = new Set()): boolean {
  if (!onPlan(doc, f.x, f.z)) return false;
  for (const loop of allLoops(doc)) {
    const n = loop.vertices.length;
    for (let i = 0; i < n; i++) if (segmentEntersBox(f, loop.vertices[i], loop.vertices[(i + 1) % n])) return false;
  }
  return !doc.furniture.some((o) => o.id !== f.id && !ignore.has(o.id) && boxesCollide(doc, f, o));
}

/**
 * Moves a box that runs into a wall, a column or another box to the nearest free spot on the snap
 * grid, within its own diagonal. Returns the document unchanged when it already fits or no spot does.
 */
export function fitFurniture(doc: RoomDoc, id: string): RoomDoc {
  return fitGroup(doc, [id]);
}

/** {@link fitFurniture} for several boxes moved as one, keeping their layout. */
export function fitGroup(doc: RoomDoc, ids: readonly string[]): RoomDoc {
  const set = new Set(ids);
  const group = doc.furniture.filter((f) => set.has(f.id));
  if (!group.length || group.every((f) => furnitureFits(doc, f, set))) return doc;
  const step = doc.snapStep;
  const bounds = groupBounds(group);
  // Up to the group's whole diagonal: far enough to clear a copy pasted right onto its original.
  const n = Math.ceil((Math.hypot(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) + step) / step);
  const offsets: [number, number][] = [];
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) offsets.push([i, j]);
  offsets.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
  // The group moves by whole snap steps from a snapped anchor (its first box), so snapped layouts stay snapped.
  const anchor = group[0];
  for (const [i, j] of offsets) {
    const dx = snap(anchor.x + i * step, step) - anchor.x;
    const dz = snap(anchor.z + j * step, step) - anchor.z;
    const moved = shift(doc, set, dx, dz, 0);
    if (moved.furniture.filter((f) => set.has(f.id)).every((f) => furnitureFits(moved, f, set))) return moved;
  }
  return doc;
}

// ── groups ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The plan bounds of the boxes' footprints. */
function groupBounds(boxes: readonly Furniture[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const pts = boxes.flatMap((f) => footprint(f));
  return {
    minX: Math.min(...pts.map((p) => p.x)),
    maxX: Math.max(...pts.map((p) => p.x)),
    minZ: Math.min(...pts.map((p) => p.z)),
    maxZ: Math.max(...pts.map((p) => p.z)),
  };
}

/** The centre of the boxes' plan bounds, or null when none of `ids` is a box. */
export function groupCentre(doc: RoomDoc, ids: readonly string[]): { x: number; z: number } | null {
  const set = new Set(ids);
  const boxes = doc.furniture.filter((f) => set.has(f.id));
  if (!boxes.length) return null;
  const b = groupBounds(boxes);
  return { x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 };
}

function shift(doc: RoomDoc, set: ReadonlySet<string>, dx: number, dz: number, dy: number): RoomDoc {
  return {
    ...doc,
    furniture: doc.furniture.map((f) =>
      set.has(f.id) ? withElevation({ ...f, x: f.x + dx, z: f.z + dz }, Math.max(0, (f.elevation ?? 0) + dy)) : f,
    ),
  };
}

/**
 * Moves the boxes together by (dx, dz) on the plan and dy up (elevations stop at 0, so a group pushed into the
 * floor lands on it).
 */
export function moveFurnitureGroup(doc: RoomDoc, ids: readonly string[], dx: number, dz: number, dy = 0): RoomDoc | Rejection {
  if (![dx, dz, dy].every(Number.isFinite)) return reject('Invalid move');
  const set = new Set(ids);
  if (!doc.furniture.some((f) => set.has(f.id))) return reject('Box not found');
  if (dx === 0 && dz === 0 && dy === 0) return doc;
  return shift(doc, set, dx, dz, dy);
}

/** Turns the boxes together by `deltaDeg` about the centre of their plan bounds, each box turning with them. */
export function rotateFurnitureGroup(doc: RoomDoc, ids: readonly string[], deltaDeg: number): RoomDoc | Rejection {
  const c = groupCentre(doc, ids);
  if (!c) return reject('Box not found');
  const set = new Set(ids);
  const r = (deltaDeg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return {
    ...doc,
    furniture: doc.furniture.map((f) => {
      if (!set.has(f.id)) return f;
      const x = f.x - c.x;
      const z = f.z - c.z;
      return { ...f, x: c.x + x * cos - z * sin, z: c.z + x * sin + z * cos, yawDeg: normalizeAim(f.yawDeg + deltaDeg, 0).yawDeg };
    }),
  };
}

export function deleteFurnitureGroup(doc: RoomDoc, ids: readonly string[]): RoomDoc | Rejection {
  const set = new Set(ids);
  if (!doc.furniture.some((f) => set.has(f.id))) return reject('Box not found');
  return { ...doc, furniture: doc.furniture.filter((f) => !set.has(f.id)) };
}

export function setFurnitureMaterial(doc: RoomDoc, ids: readonly string[], materialId: string): RoomDoc | Rejection {
  if (!materialId) return reject('No material');
  const set = new Set(ids);
  if (!doc.furniture.some((f) => set.has(f.id))) return reject('Box not found');
  if (doc.furniture.every((f) => !set.has(f.id) || f.materialId === materialId)) return doc;
  return { ...doc, furniture: doc.furniture.map((f) => (set.has(f.id) ? { ...f, materialId } : f)) };
}

// ── clipboard ──────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Copied boxes: each with its plan position relative to the group's centre and `lift`, the height of its bottom
 * above the group's lowest bottom. Independent of the room it came from.
 */
export interface FurnitureClip {
  readonly boxes: readonly { readonly box: Furniture; readonly lift: number }[];
  /** Where the group's centre was, for pasting without a pointer position. */
  readonly centre: { readonly x: number; readonly z: number };
  /** The group's plan size (for offsetting a paste next to the original). */
  readonly size: { readonly x: number; readonly z: number };
}

/** Copies the boxes `ids` (in document order), or null when none of them is a box. */
export function copyFurniture(doc: RoomDoc, ids: readonly string[]): FurnitureClip | null {
  const set = new Set(ids);
  const boxes = doc.furniture.filter((f) => set.has(f.id));
  if (!boxes.length) return null;
  const b = groupBounds(boxes);
  const centre = { x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 };
  const bottoms = boxes.map((f) => furnitureExtent(doc, f).bottom);
  const lowest = Math.min(...bottoms);
  return {
    boxes: boxes.map((f, i) => ({ box: { ...f, x: f.x - centre.x, z: f.z - centre.z }, lift: bottoms[i] - lowest })),
    centre,
    size: { x: b.maxX - b.minX, z: b.maxZ - b.minZ },
  };
}

/**
 * Pastes a clip with its centre at `at`, as new boxes with new ids and names. The group's lowest bottom rests on
 * `standOn` (e.g. the top of the box under the pointer) or on the floor at `at`; boxes higher up in the clip keep
 * their height above it. The group is then nudged as one off walls and other boxes.
 */
export function pasteFurniture(
  doc: RoomDoc,
  clip: FurnitureClip,
  at: { x: number; z: number },
  standOn?: number,
  newId: IdFactory = defaultIdFactory,
): { doc: RoomDoc; ids: string[] } {
  const ground = standOn ?? floorY(doc, at.x, at.z);
  let next = doc;
  const ids: string[] = [];
  for (const { box, lift } of clip.boxes) {
    const x = Math.round((at.x + box.x) * 1e9) / 1e9; // no float noise on snapped layouts (1.6500000000000001)
    const z = Math.round((at.z + box.z) * 1e9) / 1e9;
    const placed: Furniture = { ...box, id: newId(), name: nextName(next.furniture, box.name), x, z };
    const pasted = withElevation(placed, Math.max(0, ground + lift - furnitureExtent(next, placed).base));
    next = { ...next, furniture: [...next.furniture, pasted] };
    ids.push(pasted.id);
  }
  return { doc: fitGroup(next, ids), ids };
}
