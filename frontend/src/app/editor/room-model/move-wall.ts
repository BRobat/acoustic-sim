import { wallHitsFurniture } from './drag-contact';
import {
  P2,
  dot,
  lineIntersection,
  mod,
  outwardNormal,
  parallel,
  perpendicular,
  segAxis,
  segLength,
  segmentDistance,
  wallIndex,
  wallSegment,
  wallsAdjacent,
} from './geometry';
import { EPS, clean, snap } from './grid';
import { removeVertex } from './loop';
import { contactStepOk, focusLoop, foreignSegments, hasBackToBack, locateWall, unfocusLoop } from './loops';
import { IdFactory, Rejection, RoomDoc, SliceLinks, Vertex, Wall, defaultIdFactory, reject } from './types';

/** A connector wall inserted for this drag, plus the duplicated vertex it created. */
export interface Connector {
  readonly wallId: string;
  readonly vertexId: string;
}

export interface WallDragStart {
  /** The document with zero-length connectors inserted; `moveWall` always starts from this. */
  readonly doc: RoomDoc;
  readonly connectors: readonly Connector[];
}

export interface WallMoveResult {
  readonly doc: RoomDoc;
  /** The offset actually applied along the outward normal (m), after snapping and clamping. */
  readonly appliedD: number;
}

export interface WallDragEnd {
  readonly doc: RoomDoc;
  readonly sliceLinks: SliceLinks;
  /** The moved wall's id after merging (it changes when it merged into the previous wall). */
  readonly wallId: string;
}

/** Axis along which wall coordinates change when an axis-aligned wall moves along its normal. */
function moveKey(doc: RoomDoc, i: number): 'x' | 'z' | null {
  const axis = segAxis(wallSegment(doc, i));
  if (axis === 'x') return 'z';
  if (axis === 'z') return 'x';
  return null;
}

/** Walls i and j are parallel (for neighbours: collinear, since they share a corner). Any angle. */
function sameLine(doc: RoomDoc, i: number, j: number): boolean {
  return parallel(wallSegment(doc, i), wallSegment(doc, j));
}

/**
 * The v1 fast path applies: the wall is axis-aligned and each neighbour is perpendicular
 * or a zero-length connector, so moving the wall's coordinate keeps everything on the grid.
 */
function isRectilinearMove(doc: RoomDoc, m: number): boolean {
  if (!moveKey(doc, m)) return false;
  const seg = wallSegment(doc, m);
  const n = doc.walls.length;
  return [mod(m - 1, n), mod(m + 1, n)].every((nb) => {
    const s = wallSegment(doc, nb);
    return segLength(s) < EPS || perpendicular(s, seg);
  });
}

/**
 * Step 1 of a wall drag (spec §3.3): for each collinear neighbour, duplicate the shared
 * vertex and insert a zero-length connector wall (new id, moved wall's material).
 * Works on a wall of any loop (spec §3.9).
 */
export function beginWallDrag(
  doc: RoomDoc,
  wallId: string,
  newId: IdFactory = defaultIdFactory,
): WallDragStart | Rejection {
  const ref = locateWall(doc, wallId);
  if (!ref) return reject('Wall not found');
  const r = beginInLoop(focusLoop(doc, ref.loop), wallId, newId);
  return 'doc' in r ? { ...r, doc: unfocusLoop(r.doc, ref.loop) } : r;
}

function beginInLoop(doc: RoomDoc, wallId: string, newId: IdFactory): WallDragStart | Rejection {
  let m = wallIndex(doc, wallId);
  if (m < 0) return reject('Wall not found');
  if (segLength(wallSegment(doc, m)) < EPS) return reject('Zero-length walls cannot be moved');

  const materialId = doc.walls[m].materialId;
  const connectors: Connector[] = [];
  let out = doc;

  // Previous wall collinear: v[m] stays with it, a duplicate v' moves with the wall.
  if (sameLine(out, mod(m - 1, out.walls.length), m)) {
    const v = out.vertices[m];
    const dup: Vertex = { id: newId(), x: v.x, z: v.z };
    const connector: Wall = { id: newId(), materialId };
    const vertices = [...out.vertices];
    const walls = [...out.walls];
    vertices.splice(m + 1, 0, dup);
    walls.splice(m, 0, connector);
    out = { ...out, vertices, walls };
    connectors.push({ wallId: connector.id, vertexId: dup.id });
    m += 1;
  }

  // Next wall collinear: v[m+1] stays with it, a duplicate v'' moves with the wall.
  if (sameLine(out, m, mod(m + 1, out.walls.length))) {
    const v = out.vertices[mod(m + 1, out.vertices.length)];
    const dup: Vertex = { id: newId(), x: v.x, z: v.z };
    const connector: Wall = { id: newId(), materialId };
    const vertices = [...out.vertices];
    const walls = [...out.walls];
    vertices.splice(m + 1, 0, dup);
    walls.splice(m + 1, 0, connector);
    out = { ...out, vertices, walls };
    connectors.push({ wallId: connector.id, vertexId: dup.id });
  }

  return { doc: out, connectors };
}

function withWallAt(doc: RoomDoc, m: number, key: 'x' | 'z', c: number): RoomDoc {
  const n = doc.vertices.length;
  const vertices = [...doc.vertices];
  for (const k of [m, mod(m + 1, n)]) vertices[k] = { ...vertices[k], [key]: c };
  return { ...doc, vertices };
}

function dotDir(doc: RoomDoc, i: number, other: RoomDoc, j: number): number {
  return dot(wallSegment(doc, i), wallSegment(other, j));
}

/**
 * A perpendicular neighbour may shrink to exactly zero when the wall beyond it is
 * collinear with the moved wall and runs the same way: the moved wall is then back
 * in line (e.g. returning to where it was before an earlier drag created a connector).
 */
function collapsible(doc: RoomDoc, m: number, side: -1 | 1): boolean {
  const n = doc.walls.length;
  if (n <= 4) return false;
  const far = mod(m + 2 * side, n);
  return sameLine(doc, far, m) && dotDir(doc, far, doc, m) > 0;
}

/**
 * `angled`: the move re-snaps the wall's ends (spec §3.7). Then a connector can be shorter than
 * its nominal offset and not perpendicular, so the walls two away (beyond a neighbour) only
 * have to not touch; the neighbour's own ≥ snapStep length already keeps them apart.
 */
function stepIsValid(start: RoomDoc, next: RoomDoc, m: number, angled = false): boolean {
  const n = next.walls.length;
  const step = start.snapStep;
  const collapsed = new Set<number>();

  // The moved wall itself (its ends may re-snap when a neighbour is angled): long enough, not flipped.
  if (segLength(wallSegment(next, m)) < step - EPS || dotDir(start, m, next, m) <= 0) return false;

  // Neighbours: stay ≥ snapStep (or collapse to 0), never flip.
  for (const side of [-1, 1] as const) {
    const nb = mod(m + side, n);
    const s1 = wallSegment(next, nb);
    const len1 = segLength(s1);
    if (len1 < EPS && collapsible(start, m, side)) {
      collapsed.add(mod(m + 2 * side, n));
      continue;
    }
    if (len1 < step - EPS) return false;
    if (segLength(wallSegment(start, nb)) > EPS && dotDir(start, nb, next, nb) <= 0) return false;
  }

  // Clearance: the moved wall keeps ≥ snapStep from non-adjacent walls and other loops; its
  // neighbours never touch any.
  const foreign = foreignSegments(next);
  for (const c of [mod(m - 1, n), m, mod(m + 1, n)]) {
    const sc = wallSegment(next, c);
    if (segLength(sc) < EPS) continue;
    const required = c === m ? step - EPS : EPS;
    if (foreign.some((f) => segmentDistance(sc, f) < required)) return false;
    for (let w = 0; w < n; w++) {
      if (w === c || wallsAdjacent(c, w, n)) continue;
      if (c === m && collapsed.has(w)) continue;
      const twoAway = w === mod(m - 2, n) || w === mod(m + 2, n);
      const required = c === m && !(angled && twoAway) ? step - EPS : EPS;
      if (segmentDistance(sc, wallSegment(next, w)) < required) return false;
    }
  }
  return true;
}

/** Accepts a step that failed the normal checks: true when it only puts walls back to back (spec §3.9). */
type ContactCheck = (next: RoomDoc) => boolean;

/**
 * Step 2 of a wall drag: move the wall by `targetD` along its outward normal, starting
 * from the drag-start document every time (so pointer moves never accumulate error).
 * The wall coordinate is snapped to the grid; then the move is clamped by stepping one
 * grid line at a time from the start and keeping the last valid position (spec §3.3.4).
 * The wall may land exactly back to back with another wall when cancelling them gives a valid
 * room (spec §3.9); the drag stops there and `settleRoom` cancels them when it ends.
 */
export function moveWall(start: RoomDoc, wallId: string, targetD: number): WallMoveResult {
  const ref = locateWall(start, wallId);
  if (!ref) return { doc: start, appliedD: 0 };
  const accept: ContactCheck = (next) => contactStepOk(unfocusLoop(next, ref.loop));
  const r = moveInLoop(focusLoop(start, ref.loop), wallId, targetD, accept);
  return r.appliedD === 0 ? { doc: start, appliedD: 0 } : { ...r, doc: unfocusLoop(r.doc, ref.loop) };
}

function moveInLoop(start: RoomDoc, wallId: string, targetD: number, accept: ContactCheck): WallMoveResult {
  const m = wallIndex(start, wallId);
  if (m < 0 || segLength(wallSegment(start, m)) < EPS) return { doc: start, appliedD: 0 };
  if (!isRectilinearMove(start, m)) return moveWallGeneral(start, m, targetD, accept);
  const key = moveKey(start, m)!;

  const step = start.snapStep;
  const sign = outwardNormal(start, m)[key];
  const c0 = wallSegment(start, m).a[key];
  const target = snap(c0 + sign * targetD, step);
  if (Math.abs(target - c0) < EPS) return { doc: start, appliedD: 0 };

  const dir = Math.sign(target - c0);
  const kEnd = Math.round(target / step);
  let k = dir > 0 ? Math.floor(c0 / step + 1e-6) + 1 : Math.ceil(c0 / step - 1e-6) - 1;

  let best = start;
  let bestC = c0;
  for (let guard = 0; dir * (kEnd - k) >= 0 && guard < 100_000; guard++, k += dir) {
    const c = clean(k * step);
    const next = withWallAt(start, m, key, c);
    if (wallHitsFurniture(best,next,m)) break;
    if (!stepIsValid(start, next, m)) {
      if (accept(next)) {
        best = next;
        bestC = c;
      }
      break;
    }
    best = next;
    bestC = c;
  }
  return { doc: best, appliedD: clean(sign * (bestC - c0)) };
}

/**
 * Where wall m's end lands when the wall is offset by `d` along its outward normal (spec §3.7):
 * it slides along an angled neighbour's line, or moves straight along the normal when the
 * neighbour is perpendicular or a zero-length connector. The result is snapped to the grid.
 */
function offsetEnd(doc: RoomDoc, m: number, end: 'a' | 'b', d: number): P2 {
  const n = doc.walls.length;
  const seg = wallSegment(doc, m);
  const nrm = outwardNormal(doc, m);
  const p = seg[end];
  const nb = wallSegment(doc, end === 'a' ? mod(m - 1, n) : mod(m + 1, n));
  let q: P2 = { x: p.x + d * nrm.x, z: p.z + d * nrm.z };
  if (segLength(nb) > EPS && !perpendicular(nb, seg)) {
    const offsetLine = { a: { x: seg.a.x + d * nrm.x, z: seg.a.z + d * nrm.z }, b: { x: seg.b.x + d * nrm.x, z: seg.b.z + d * nrm.z } };
    q = lineIntersection(offsetLine, nb) ?? q;
  }
  return { x: snap(q.x, doc.snapStep), z: snap(q.z, doc.snapStep) };
}

function withWallEnds(doc: RoomDoc, m: number, a: P2, b: P2): RoomDoc {
  const n = doc.vertices.length;
  const vertices = [...doc.vertices];
  vertices[m] = { ...vertices[m], x: a.x, z: a.z };
  const j = mod(m + 1, n);
  vertices[j] = { ...vertices[j], x: b.x, z: b.z };
  return { ...doc, vertices };
}

/**
 * Wall move when the wall or a neighbour is angled: step the offset one snapStep at a time
 * towards the target, re-snapping both ends each step (small angle drift is accepted), and
 * keep the last valid position. Steps that snap to the same corners as the previous one are skipped.
 */
function moveWallGeneral(start: RoomDoc, m: number, targetD: number, accept: ContactCheck): WallMoveResult {
  const step = start.snapStep;
  const kEnd = Math.round(targetD / step);
  if (kEnd === 0) return { doc: start, appliedD: 0 };
  const dir = Math.sign(kEnd);
  const s0 = wallSegment(start, m);
  let best = start;
  let bestD = 0;
  let prev = { a: s0.a, b: s0.b };
  for (let k = dir; dir * (kEnd - k) >= 0 && Math.abs(k) <= 100_000; k += dir) {
    const d = clean(k * step);
    const a = offsetEnd(start, m, 'a', d);
    const b = offsetEnd(start, m, 'b', d);
    if (samePoint(a, prev.a) && samePoint(b, prev.b)) continue;
    prev = { a, b };
    const next = withWallEnds(start, m, a, b);
    if (wallHitsFurniture(best,next,m)) break;
    if (!stepIsValid(start, next, m, true)) {
      if (accept(next)) {
        best = next;
        bestD = d;
      }
      break;
    }
    best = next;
    bestD = d;
  }
  return { doc: best, appliedD: bestD };
}

function samePoint(p: P2, q: P2): boolean {
  return Math.abs(p.x - q.x) < EPS && Math.abs(p.z - q.z) < EPS;
}

function linked(links: SliceLinks, a: string, b: string): boolean {
  return links.some(([p, q]) => (p === a && q === b) || (p === b && q === a));
}

/** Drops the a–b link and renames `removed` to `kept` in all other links. */
function mergeLinks(links: SliceLinks, kept: string, removed: string): SliceLinks {
  return links
    .filter(([p, q]) => !((p === kept && q === removed) || (p === removed && q === kept)))
    .map(([p, q]) => [p === removed ? kept : p, q === removed ? kept : q] as const);
}

function canMerge(doc: RoomDoc, i: number, j: number, links: SliceLinks): boolean {
  if (!sameLine(doc, i, j)) return false;
  return (
    dotDir(doc, i, doc, j) > 0 &&
    doc.walls[i].materialId === doc.walls[j].materialId &&
    // Merging would drop one wall's windows and doors (their offsets are relative to that wall).
    !doc.walls[i].openings?.length &&
    !doc.walls[j].openings?.length &&
    linked(links, doc.walls[i].id, doc.walls[j].id)
  );
}

/**
 * Step 3 of a wall drag (spec §3.3.5): remove neighbours (connectors) that ended at zero length,
 * then merge collinear neighbours that came from the same slice and share a material.
 * A merged wall keeps the id of the earlier wall in loop order (the slice's first half).
 * Walls left back to back are cancelled afterwards by `settleRoom` (the editor does it).
 */
export function endWallDrag(doc: RoomDoc, wallId: string, sliceLinks: SliceLinks): WallDragEnd {
  const ref = locateWall(doc, wallId);
  // Walls back to back: leave everything (zero-length neighbours included) to `settleRoom`, which
  // removes them; removing a zero-length wall here would make the back-to-back walls neighbours.
  if (!ref || hasBackToBack(doc)) return { doc, sliceLinks, wallId };
  const r = endInLoop(focusLoop(doc, ref.loop), wallId, sliceLinks);
  return { ...r, doc: unfocusLoop(r.doc, ref.loop) };
}

function endInLoop(doc: RoomDoc, wallId: string, sliceLinks: SliceLinks): WallDragEnd {
  let out = doc;
  // Remove zero-length neighbours (connectors that ended at length 0). The vertex that moved
  // with the wall is dropped, so the static vertex keeps its id.
  const m0 = wallIndex(out, wallId);
  if (m0 >= 0 && segLength(wallSegment(out, mod(m0 + 1, out.walls.length))) < EPS) {
    out = removeVertex(out, mod(m0 + 1, out.vertices.length), 'incoming');
  }
  const m1 = wallIndex(out, wallId);
  if (m1 >= 0 && segLength(wallSegment(out, mod(m1 - 1, out.walls.length))) < EPS) {
    out = removeVertex(out, m1, 'outgoing');
  }

  let links = sliceLinks;
  let moved = wallId;
  let m = wallIndex(out, moved);
  if (m >= 0) {
    const prev = mod(m - 1, out.walls.length);
    if (out.walls.length > 4 && canMerge(out, prev, m, links)) {
      const keptId = out.walls[prev].id;
      links = mergeLinks(links, keptId, moved);
      out = removeVertex(out, m, 'incoming');
      moved = keptId;
      m = wallIndex(out, moved);
    }
    const next = mod(m + 1, out.walls.length);
    if (out.walls.length > 4 && canMerge(out, m, next, links)) {
      links = mergeLinks(links, moved, out.walls[next].id);
      out = removeVertex(out, next, 'incoming');
    }
  }
  return { doc: out, sliceLinks: links, wallId: moved };
}
