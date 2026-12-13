import { wallPolygon } from './panel-layout';
import { EPS } from './grid';
import {
  IdFactory,
  Opening,
  OpeningKind,
  Rejection,
  RoomDoc,
  Vec3,
  Wall,
  defaultIdFactory,
  reject,
} from './types';

/** Smallest window or door side, in metres (same as the backend's MinOpeningSize). */
export const MIN_OPENING_SIZE = 0.1;

/** Default sizes: a typical window (1.2 × 1.5 m, sill 0.9 m) and an interior door (0.9 × 2.0 m). */
export const OPENING_DEFAULTS: Record<
  OpeningKind,
  { width: number; height: number; sill: number }
> = {
  window: { width: 1.2, height: 1.5, sill: 0.9 },
  door: { width: 0.9, height: 2.0, sill: 0 },
};

export function hasOpenings(doc: RoomDoc): boolean {
  return (
    doc.walls.some((w) => (w.openings?.length ?? 0) > 0) ||
    doc.holes.some((h) => h.walls.some((w) => w.openings?.length))
  );
}

/** Every opening with the wall it is in (outer loop only; openings in column walls are invalid). */
export function allOpenings(doc: RoomDoc): { wall: Wall; index: number; opening: Opening }[] {
  return doc.walls.flatMap((wall, index) =>
    (wall.openings ?? []).map((opening) => ({ wall, index, opening })),
  );
}

export function openingArea(o: Opening): number {
  return o.width * o.height;
}

/** Length of outer wall `index` in plan. */
export function outerWallLength(doc: RoomDoc, index: number): number {
  const a = doc.vertices[index];
  const b = doc.vertices[(index + 1) % doc.vertices.length];
  return Math.hypot(b.x - a.x, b.z - a.z);
}

/** The outer wall's polygon in its own plane: u along the wall from its start corner, y up. */
export function wallOutlineUY(doc: RoomDoc, index: number): { u: number; y: number }[] {
  const a = doc.vertices[index];
  const b = doc.vertices[(index + 1) % doc.vertices.length];
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length < EPS) return [];
  const ux = (b.x - a.x) / length;
  const uz = (b.z - a.z) / length;
  return wallPolygon(doc, a, b).map((p: Vec3) => ({
    u: (p.x - a.x) * ux + (p.z - a.z) * uz,
    y: p.y,
  }));
}

/** Why an opening does not fit its wall, or null when it does. */
export function openingProblem(doc: RoomDoc, index: number, o: Opening): string | null {
  const values = [o.offset, o.sill, o.width, o.height];
  if (values.some((v) => !Number.isFinite(v))) return 'its size and position must be numbers';
  if (o.width < MIN_OPENING_SIZE - EPS || o.height < MIN_OPENING_SIZE - EPS)
    return `its sides must be at least ${MIN_OPENING_SIZE} m`;
  if (o.offset < -EPS || o.sill < -EPS) return 'it must start inside the wall';
  if (!o.materialId) return 'it has no material';
  const outline = wallOutlineUY(doc, index);
  const corners = [
    { u: o.offset, y: o.sill },
    { u: o.offset + o.width, y: o.sill },
    { u: o.offset + o.width, y: o.sill + o.height },
    { u: o.offset, y: o.sill + o.height },
  ];
  if (outline.length < 3 || !corners.every((c) => insideUY(c, outline)))
    return 'it does not fit inside the wall';
  return null;
}

/** True when two openings in the same wall overlap (touching edges are fine). */
export function openingsOverlap(p: Opening, q: Opening): boolean {
  return (
    p.offset < q.offset + q.width - EPS &&
    q.offset < p.offset + p.width - EPS &&
    p.sill < q.sill + q.height - EPS &&
    q.sill < p.sill + p.height - EPS
  );
}

/** Point in polygon with a small tolerance, so an opening may touch the wall's edges. */
function insideUY(p: { u: number; y: number }, poly: readonly { u: number; y: number }[]): boolean {
  if (pointInUY(p, poly)) return true;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    if (distanceToSegment(p, poly[j], poly[i]) <= 1e-6) return true;
  }
  return false;
}

function pointInUY(
  p: { u: number; y: number },
  poly: readonly { u: number; y: number }[],
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.u < ((b.u - a.u) * (p.y - a.y)) / (b.y - a.y) + a.u)
      inside = !inside;
  }
  return inside;
}

function distanceToSegment(
  p: { u: number; y: number },
  a: { u: number; y: number },
  b: { u: number; y: number },
): number {
  const du = b.u - a.u;
  const dy = b.y - a.y;
  const len2 = du * du + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.u - a.u) * du + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.u - (a.u + du * t), p.y - (a.y + dy * t));
}

// ── edits (pure: each returns a new document) ──────────────────────────────────────────────────────

/**
 * A new window or door of the default size in outer wall `index`, centred along the wall (a door starts 0.3 m from
 * the corner). Shrunk to fit a short or low wall. Returns null when even a minimal opening does not fit.
 */
export function newOpening(
  doc: RoomDoc,
  index: number,
  kind: OpeningKind,
  materialId: string,
  newId: IdFactory = defaultIdFactory,
): Opening | null {
  const d = OPENING_DEFAULTS[kind];
  const length = outerWallLength(doc, index);
  const outline = wallOutlineUY(doc, index);
  const wallTop = Math.min(...outline.map((p) => p.y).filter((y) => y > EPS));
  const width = Math.min(d.width, length - 0.2);
  const sill = Math.min(d.sill, Math.max(0, wallTop - MIN_OPENING_SIZE - 0.1));
  const height = Math.min(d.height, wallTop - sill - (kind === 'window' ? 0.1 : 0));
  const offset = kind === 'door' ? Math.min(0.3, (length - width) / 2) : (length - width) / 2;
  const o: Opening = {
    id: newId(),
    kind,
    materialId,
    offset: round(offset),
    sill: round(sill),
    width: round(width),
    height: round(height),
  };
  return openingProblem(doc, index, o) ? null : o;
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

export function withWallOpenings(
  doc: RoomDoc,
  wallId: string,
  f: (list: readonly Opening[]) => readonly Opening[],
): RoomDoc {
  return {
    ...doc,
    walls: doc.walls.map((w) => {
      if (w.id !== wallId) return w;
      const openings = f(w.openings ?? []);
      const { openings: _, ...rest } = w;
      return openings.length ? { ...rest, openings } : rest;
    }),
  };
}

/** Adds a default-size window or door to outer wall `wallId`. */
export function addOpening(
  doc: RoomDoc,
  wallId: string,
  kind: OpeningKind,
  materialId: string,
  newId: IdFactory = defaultIdFactory,
): RoomDoc | Rejection {
  const index = doc.walls.findIndex((w) => w.id === wallId);
  if (index < 0) return reject('Windows and doors can only go in the outer walls');
  const o = newOpening(doc, index, kind, materialId, newId);
  if (!o) return reject(`This wall is too small for a ${kind}`);
  if ((doc.walls[index].openings ?? []).some((q) => openingsOverlap(o, q)))
    return reject(
      `There is no free space for a ${kind} in the middle of this wall; move the others first`,
    );
  return withWallOpenings(doc, wallId, (list) => [...list, o]);
}

/** Changes an opening's size, position, kind or material. Rejected if it would not fit or would overlap. */
export function updateOpening(
  doc: RoomDoc,
  wallId: string,
  openingId: string,
  patch: Partial<Omit<Opening, 'id'>>,
): RoomDoc | Rejection {
  const index = doc.walls.findIndex((w) => w.id === wallId);
  const list = index < 0 ? [] : (doc.walls[index].openings ?? []);
  const current = list.find((o) => o.id === openingId);
  if (!current) return reject('Window or door not found');
  const next: Opening = { ...current, ...patch };
  const problem = openingProblem(doc, index, next);
  if (problem) return reject(`That ${next.kind} won't fit: ${problem}`);
  if (list.some((q) => q.id !== openingId && openingsOverlap(next, q)))
    return reject(`That ${next.kind} would overlap another opening`);
  return withWallOpenings(doc, wallId, (l) => l.map((o) => (o.id === openingId ? next : o)));
}

export function removeOpening(doc: RoomDoc, wallId: string, openingId: string): RoomDoc {
  return withWallOpenings(doc, wallId, (l) => l.filter((o) => o.id !== openingId));
}
