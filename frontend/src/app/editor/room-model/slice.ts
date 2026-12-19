import { P2, Segment, gridStepsOnSegment, pointAt, projectParam, segAxis, segLength, wallIndex, wallSegment } from './geometry';
import { EPS, clean, snap } from './grid';
import { insertVertexAfter } from './loop';
import { focusLoop, locateWall, unfocusLoop } from './loops';
import { IdFactory, Rejection, RoomDoc, defaultIdFactory, reject } from './types';

export interface SliceResult {
  readonly doc: RoomDoc;
  /** Id of the second half (the first half keeps the original id). */
  readonly newWallId: string;
  /** The pair of walls that came from this slice (for merge-on-drag-end). */
  readonly link: readonly [string, string];
}

/**
 * Midpoint split point of an axis-aligned wall (v1 rule, works for off-grid ends too):
 * the midpoint rounded towards the wall's start, at least one snapStep from both ends.
 */
function axisMidpoint(s: Segment, step: number): P2 | null {
  const axis = segAxis(s);
  if (axis !== 'x' && axis !== 'z') return null;
  const a = s.a[axis];
  const b = s.b[axis];
  if (Math.abs(b - a) < 2 * step - EPS) return null;
  const mid = (a + b) / 2;
  const k = b > a ? Math.floor(mid / step + 1e-6) : Math.ceil(mid / step - 1e-6);
  const c = clean(k * step);
  if (Math.abs(c - a) < step - EPS || Math.abs(b - c) < step - EPS) return null;
  // axis 'x' means the wall runs along x (constant z), so the split coordinate is x.
  return axis === 'x' ? { x: c, z: s.a.z } : { x: s.a.x, z: c };
}

/** Midpoint split point of an angled wall: the interior grid point on it nearest the midpoint, towards the start. */
function latticeMidpoint(s: Segment, step: number): P2 | null {
  const g = gridStepsOnSegment(s, step);
  if (g < 2) return null;
  return gridPoint(s, Math.floor(g / 2), g);
}

function gridPoint(s: Segment, j: number, g: number): P2 {
  const p = pointAt(s, j / g);
  return { x: clean(p.x), z: clean(p.z) };
}

function midpointFor(doc: RoomDoc, i: number): P2 | null {
  const s = wallSegment(doc, i);
  const axis = segAxis(s);
  if (axis === 'none') return null;
  return axis === 'diagonal' ? latticeMidpoint(s, doc.snapStep) : axisMidpoint(s, doc.snapStep);
}

/** The loop holding `wallId`, swapped into `vertices`/`walls` (see `focusLoop`), or null. */
function viewOf(doc: RoomDoc, wallId: string): { view: RoomDoc; loop: number } | null {
  const ref = locateWall(doc, wallId);
  return ref ? { view: focusLoop(doc, ref.loop), loop: ref.loop } : null;
}

export function canSlice(doc: RoomDoc, wallId: string): boolean {
  const v = viewOf(doc, wallId);
  return !!v && midpointFor(v.view, wallIndex(v.view, wallId)) !== null;
}

function splitAt(doc: RoomDoc, loop: number, i: number, p: P2, newId: IdFactory): SliceResult | Rejection {
  const wallId = doc.walls[i].id;
  const vertex = { id: newId(), x: p.x, z: p.z };
  const wall = { id: newId(), materialId: doc.walls[i].materialId };
  let next = insertVertexAfter(doc, i, vertex, wall);
  const windows = doc.walls[i].windows;
  if (windows?.length) {
    const left = segLength(wallSegment(next, i));
    const right = segLength(wallSegment(next, i + 1));
    const shifted = windows.map(w => ({ ...w, offset: w.offset + (left + right) / 2 }));
    if (shifted.some(w => Math.abs(w.offset - left) < w.width / 2 + .05 - 1e-6))
      return reject('Split at least 0.05 m away from the window.');
    const walls = [...next.walls];
    walls[i] = { ...walls[i], windows: shifted.filter(w => w.offset < left).map(w => ({ ...w, offset: w.offset - left / 2 })) };
    walls[i + 1] = { ...wall, windows: shifted.filter(w => w.offset > left).map(w => ({ ...w, offset: w.offset - left - right / 2 })) };
    next = { ...next, walls };
  }
  return {
    doc: unfocusLoop(next, loop),
    newWallId: wall.id,
    link: [wallId, wall.id],
  };
}

/**
 * Splits a wall at its midpoint, rounded down to the snap grid (spec §3.4, §3.7):
 * the split point moves towards the wall's start, so a 0.5 m wall with 0.1 m snap
 * becomes 0.2 + 0.3. An angled wall splits at the grid point on it nearest the midpoint.
 * Both halves keep the material; the first keeps the id.
 */
export function sliceWall(
  doc: RoomDoc,
  wallId: string,
  newId: IdFactory = defaultIdFactory,
): SliceResult | Rejection {
  const v = viewOf(doc, wallId);
  if (!v) return reject('Wall not found');
  const i = wallIndex(v.view, wallId);
  const p = midpointFor(v.view, i);
  if (!p) {
    return segAxis(wallSegment(v.view, i)) === 'diagonal'
      ? reject('This wall has no grid point to split at')
      : reject(`Wall is too short to slice (needs at least ${clean(2 * doc.snapStep)} m)`);
  }
  return splitAt(v.view, v.loop, i, p, newId);
}

/**
 * The grid point on wall i nearest to `p`, at least one grid step from both ends,
 * or null when the wall has no interior grid point.
 */
export function splitPointNear(doc: RoomDoc, wallId: string, p: P2): P2 | null {
  const v = viewOf(doc, wallId);
  if (!v) return null;
  const s = wallSegment(v.view, wallIndex(v.view, wallId));
  const t = projectParam(p, s);
  const axis = segAxis(s);
  if (axis === 'x' || axis === 'z') {
    const step = doc.snapStep;
    const a = s.a[axis];
    const b = s.b[axis];
    const lo = Math.min(a, b) + step;
    const hi = Math.max(a, b) - step;
    let c = snap(a + t * (b - a), step);
    if (c < lo - EPS) c = snap(Math.ceil((lo - EPS) / step) * step, step);
    if (c > hi + EPS) c = snap(Math.floor((hi + EPS) / step) * step, step);
    if (c < lo - EPS || c > hi + EPS) return null;
    return axis === 'x' ? { x: c, z: s.a.z } : { x: s.a.x, z: c };
  }
  const g = gridStepsOnSegment(s, doc.snapStep);
  if (g < 2) return null;
  const j = Math.min(g - 1, Math.max(1, Math.round(t * g)));
  return gridPoint(s, j, g);
}

/** Splits a wall at the grid point nearest `p` (spec §3.7 "Split here"). Same result shape as a slice. */
export function splitWallAt(
  doc: RoomDoc,
  wallId: string,
  p: P2,
  newId: IdFactory = defaultIdFactory,
): SliceResult | Rejection {
  const v = viewOf(doc, wallId);
  if (!v) return reject('Wall not found');
  const q = splitPointNear(doc, wallId, p);
  if (!q) return reject('This wall has no grid point to split at');
  return splitAt(v.view, v.loop, wallIndex(v.view, wallId), q, newId);
}
