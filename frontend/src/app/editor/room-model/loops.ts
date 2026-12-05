import {
  P2,
  Segment,
  dot,
  loopSegment,
  parallel,
  pointInPolygon,
  projectParam,
  segLength,
  segmentDistance,
  signedArea,
  wallsAdjacent,
} from './geometry';
import { EPS, clean } from './grid';
import { IdFactory, Rejection, RoomDoc, Vertex, Wall, WallLoop, defaultIdFactory, isRejection, reject } from './types';

/**
 * Wall loops (spec §3.9): the outer loop (`doc.vertices` / `doc.walls`, loop 0) and the holes
 * (`doc.holes[k - 1]`, loop k). Most operations are written for "the loop in `doc.vertices`";
 * `focusLoop` swaps any loop into that place (the other loops move to `holes`) so they work on
 * every loop, and `unfocusLoop` puts it back.
 */

/** Minimum number of corners of any loop (spec §3.7). */
export const MIN_CORNERS = 3;

export function allLoops(doc: RoomDoc): WallLoop[] {
  return [{ vertices: doc.vertices, walls: doc.walls }, ...doc.holes];
}

export interface LoopRef {
  /** 0 = outer loop, k = `holes[k - 1]`. */
  readonly loop: number;
  /** Wall or vertex index inside the loop. */
  readonly index: number;
}

export function locateWall(doc: RoomDoc, wallId: string): LoopRef | null {
  const loops = allLoops(doc);
  for (let k = 0; k < loops.length; k++) {
    const index = loops[k].walls.findIndex((w) => w.id === wallId);
    if (index >= 0) return { loop: k, index };
  }
  return null;
}

export function locateVertex(doc: RoomDoc, vertexId: string): LoopRef | null {
  const loops = allLoops(doc);
  for (let k = 0; k < loops.length; k++) {
    const index = loops[k].vertices.findIndex((v) => v.id === vertexId);
    if (index >= 0) return { loop: k, index };
  }
  return null;
}

export function hasWall(doc: RoomDoc, wallId: string): boolean {
  return locateWall(doc, wallId) !== null;
}

export function hasVertex(doc: RoomDoc, vertexId: string): boolean {
  return locateVertex(doc, vertexId) !== null;
}

export interface WallInfo {
  readonly wall: Wall;
  readonly segment: Segment;
  /** Unit normal pointing away from the air. */
  readonly normal: P2;
  readonly length: number;
  readonly ref: LoopRef;
}

/** Every wall of every loop with its geometry, outer loop first. */
export function allWalls(doc: RoomDoc): WallInfo[] {
  const out: WallInfo[] = [];
  allLoops(doc).forEach((l, k) =>
    l.walls.forEach((wall, index) => {
      const segment = loopSegment(l, index);
      const length = segLength(segment);
      const normal =
        length < EPS
          ? { x: 0, z: 0 }
          : { x: (segment.b.z - segment.a.z) / length || 0, z: -(segment.b.x - segment.a.x) / length || 0 };
      out.push({ wall, segment, normal, length, ref: { loop: k, index } });
    }),
  );
  return out;
}

export function wallInfo(doc: RoomDoc, wallId: string): WallInfo | null {
  return allWalls(doc).find((w) => w.wall.id === wallId) ?? null;
}

/** Every vertex of every loop. */
export function allVertices(doc: RoomDoc): Vertex[] {
  return allLoops(doc).flatMap((l) => [...l.vertices]);
}

/** Puts loop `k` into `vertices`/`walls`; every other loop (the outer one first) goes to `holes`. */
export function focusLoop(doc: RoomDoc, k: number): RoomDoc {
  if (k === 0) return doc;
  const h = doc.holes[k - 1];
  return {
    ...doc,
    vertices: h.vertices,
    walls: h.walls,
    holes: [{ vertices: doc.vertices, walls: doc.walls }, ...doc.holes.filter((_, j) => j !== k - 1)],
  };
}

/** Inverse of `focusLoop`. */
export function unfocusLoop(view: RoomDoc, k: number): RoomDoc {
  if (k === 0) return view;
  const [outer, ...others] = view.holes;
  const holes = [...others];
  holes.splice(k - 1, 0, { vertices: view.vertices, walls: view.walls });
  return { ...view, vertices: outer.vertices, walls: outer.walls, holes };
}

/** In a focused view: the walls of every other loop. */
export function foreignSegments(view: RoomDoc): Segment[] {
  return view.holes.flatMap((l) => l.walls.map((_, i) => loopSegment(l, i)));
}

/** Runs `op` on the loop holding `wallId` and maps a document result back. */
export function onLoopOfWall<T>(
  doc: RoomDoc,
  wallId: string,
  op: (view: RoomDoc, ref: LoopRef) => T | Rejection,
): T | Rejection {
  const ref = locateWall(doc, wallId);
  if (!ref) return reject('Wall not found');
  return op(focusLoop(doc, ref.loop), ref);
}

/**
 * One loop on its own: ≥ 3 corners, every wall ≥ snapStep, non-adjacent walls not touching,
 * neighbours not folding back, and area of sign `sign` (+1 outer, −1 hole).
 */
export function loopValid(loop: WallLoop, snapStep: number, sign: 1 | -1): boolean {
  const n = loop.vertices.length;
  if (n < MIN_CORNERS || loop.walls.length !== n) return false;
  for (let i = 0; i < n; i++) {
    if (segLength(loopSegment(loop, i)) < snapStep - EPS) return false;
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const si = loopSegment(loop, i);
      const sj = loopSegment(loop, j);
      if (wallsAdjacent(i, j, n)) {
        if (parallel(si, sj) && dot(si, sj) < 0) return false;
      } else if (segmentDistance(si, sj) < EPS) {
        return false;
      }
    }
  }
  return sign * signedArea(loop.vertices) > EPS;
}

/** No wall of loop `a` touches a wall of loop `b`. */
export function loopsApart(a: WallLoop, b: WallLoop): boolean {
  for (let i = 0; i < a.walls.length; i++) {
    for (let j = 0; j < b.walls.length; j++) {
      if (segmentDistance(loopSegment(a, i), loopSegment(b, j)) < EPS) return false;
    }
  }
  return true;
}

/** The whole outline: every loop valid, loops apart, every hole inside the outer loop and outside the other holes. */
export function roomValid(doc: RoomDoc): boolean {
  const loops = allLoops(doc);
  if (!loops.every((l, k) => loopValid(l, doc.snapStep, k === 0 ? 1 : -1))) return false;
  for (let a = 0; a < loops.length; a++) {
    for (let b = a + 1; b < loops.length; b++) {
      if (!loopsApart(loops[a], loops[b])) return false;
    }
  }
  return doc.holes.every(
    (h, k) =>
      pointInPolygon(h.vertices[0], doc.vertices) &&
      doc.holes.every((o, j) => j === k || !pointInPolygon(h.vertices[0], o.vertices)),
  );
}

// --- Cancelling back-to-back walls (spec §3.9) ---

interface Piece {
  readonly wall: Wall;
  readonly a: P2;
  readonly b: P2;
  /** Ordering key: original loop, wall index, position along the wall. */
  readonly key: readonly [number, number, number];
}

const pointKey = (p: P2) => `${Math.round(p.x * 1e6)},${Math.round(p.z * 1e6)}`;
const samePoint = (p: P2, q: P2) => Math.abs(p.x - q.x) < EPS && Math.abs(p.z - q.z) < EPS;
const cmpKey = (a: readonly number[], b: readonly number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** Parameters (0 < t < 1) on `s` where the back-to-back wall `t` starts or ends, or null when they aren't back to back. */
function contactParams(s: Segment, t: Segment): number[] | null {
  if (!parallel(s, t) || dot(s, t) >= 0) return null;
  const ls = segLength(s);
  // Collinear: t's endpoints lie on s's line.
  const nx = (s.b.z - s.a.z) / ls;
  const nz = -(s.b.x - s.a.x) / ls;
  if (Math.abs((t.a.x - s.a.x) * nx + (t.a.z - s.a.z) * nz) > EPS) return null;
  const t1 = projectParam(t.a, s);
  const t2 = projectParam(t.b, s);
  const lo = Math.max(0, Math.min(t1, t2));
  const hi = Math.min(1, Math.max(t1, t2));
  if ((hi - lo) * ls < EPS) return null;
  return [t1, t2].filter((u) => u * ls > EPS && (1 - u) * ls > EPS);
}

/**
 * Neighbours in the same loop never cancel: a wall folded back onto its neighbour is a zero-width
 * spike, which stays invalid (G5) instead of silently deleting the corner.
 */
function neighbours(doc: RoomDoc, a: WallInfo, b: WallInfo): boolean {
  if (a.ref.loop !== b.ref.loop) return false;
  const n = a.ref.loop === 0 ? doc.walls.length : doc.holes[a.ref.loop - 1].walls.length;
  if (a.ref.index === b.ref.index) return true;
  return n >= 3 && wallsAdjacent(a.ref.index, b.ref.index, n); // a 2-wall loop is squeezed flat
}

function contact(doc: RoomDoc, a: WallInfo, b: WallInfo): number[] | null {
  return neighbours(doc, a, b) ? null : contactParams(a.segment, b.segment);
}

/** True when some non-adjacent walls lie back to back (the next `settleRoom` will cancel them). */
export function hasBackToBack(doc: RoomDoc): boolean {
  const walls = allWalls(doc);
  for (let i = 0; i < walls.length; i++) {
    for (let j = i + 1; j < walls.length; j++) {
      if (contact(doc, walls[i], walls[j])) return true;
    }
  }
  return false;
}

/**
 * Cancels walls lying back to back (spec §3.9): the overlapping parts of both are removed and
 * the loops are rebuilt, so a notch whose sides meet splits off a hole, a hole touching the outer
 * loop joins it, and a loop squeezed flat disappears. Leftover pieces keep their wall's material;
 * the longest piece of a wall keeps its id. Returns `doc` itself when nothing lies back to back,
 * and a rejection when the result would not be a valid room (e.g. loops touching at a point, or
 * the room splitting in two).
 */
export function settleRoom(doc: RoomDoc, newId: IdFactory = defaultIdFactory): RoomDoc | Rejection {
  if (!hasBackToBack(doc)) return doc;
  const walls = allWalls(doc);

  // 1. Split every wall where a back-to-back wall starts or ends.
  const cuts = walls.map(() => [0, 1]);
  for (let i = 0; i < walls.length; i++) {
    for (let j = 0; j < walls.length; j++) {
      if (i === j) continue;
      const params = contact(doc, walls[i], walls[j]);
      if (params) cuts[i].push(...params);
    }
  }
  let pieces: Piece[] = [];
  walls.forEach((w, i) => {
    const ts = [...new Set(cuts[i].map((t) => Math.round(t * 1e9) / 1e9))].sort((x, y) => x - y);
    for (let k = 0; k + 1 < ts.length; k++) {
      const at = (t: number) => ({
        x: clean(w.segment.a.x + t * (w.segment.b.x - w.segment.a.x)),
        z: clean(w.segment.a.z + t * (w.segment.b.z - w.segment.a.z)),
      });
      pieces.push({ wall: w.wall, a: at(ts[k]), b: at(ts[k + 1]), key: [w.ref.loop, w.ref.index, k] });
    }
  });

  // 2. Remove zero-length pieces (walls squeezed to nothing) and exact twins (the overlapping parts).
  pieces = pieces.filter((p) => segLength(p) > EPS);
  const removed = new Set<number>();
  for (let i = 0; i < pieces.length; i++) {
    if (removed.has(i)) continue;
    for (let j = i + 1; j < pieces.length; j++) {
      if (removed.has(j)) continue;
      if (samePoint(pieces[i].a, pieces[j].b) && samePoint(pieces[i].b, pieces[j].a)) {
        removed.add(i);
        removed.add(j);
        break;
      }
    }
  }
  pieces = pieces.filter((_, i) => !removed.has(i));

  // 3. Ids: the longest piece of each wall keeps the id, the others get new ones.
  const byWall = new Map<string, Piece[]>();
  for (const p of pieces) byWall.set(p.wall.id, [...(byWall.get(p.wall.id) ?? []), p]);
  const pieceWall = new Map<Piece, Wall>();
  for (const list of byWall.values()) {
    const longest = list.reduce((best, p) => (segLength(p) > segLength(best) + EPS ? p : best), list[0]);
    for (const p of list) pieceWall.set(p, p === longest ? p.wall : { id: newId(), materialId: p.wall.materialId });
  }

  // 4. Vertex ids: keep an existing vertex's id at its position, otherwise a new one.
  const vertexIds = new Map<string, string>();
  for (const v of allVertices(doc)) if (!vertexIds.has(pointKey(v))) vertexIds.set(pointKey(v), v.id);

  // 5. Trace the loops. A corner with two outgoing walls means loops touching at a point.
  const outgoing = new Map<string, Piece>();
  for (const p of pieces) {
    const k = pointKey(p.a);
    if (outgoing.has(k)) return reject('Walls would touch at a corner');
    outgoing.set(k, p);
  }
  const used = new Set<Piece>();
  const loops: Piece[][] = [];
  for (const start of pieces) {
    if (used.has(start)) continue;
    const loop: Piece[] = [];
    let p: Piece | undefined = start;
    while (p && !used.has(p)) {
      used.add(p);
      loop.push(p);
      p = outgoing.get(pointKey(p.b));
    }
    if (p !== start) return reject('The walls no longer form closed loops');
    loops.push(loop);
  }

  // 6. Classify (one outer loop, the rest holes) and order (by where their walls came from).
  const built = loops.map((loop) => {
    const first = loop.reduce((bi, p, i) => (cmpKey(p.key, loop[bi].key) < 0 ? i : bi), 0);
    const ordered = [...loop.slice(first), ...loop.slice(0, first)];
    const lp: WallLoop = {
      vertices: ordered.map((p) => ({ id: vertexIds.get(pointKey(p.a)) ?? newId(), x: p.a.x, z: p.a.z })),
      walls: ordered.map((p) => pieceWall.get(p)!),
    };
    for (const v of lp.vertices) vertexIds.set(pointKey(v), v.id);
    return { lp, area: signedArea(lp.vertices), key: ordered[0].key };
  });
  const outer = built.filter((b) => b.area > EPS);
  if (outer.length !== 1) return reject(outer.length ? 'The room would split in two' : 'The room would disappear');
  const holes = built.filter((b) => b.area < -EPS).sort((x, y) => cmpKey(x.key, y.key));
  if (outer.length + holes.length !== built.length) return reject('The walls would enclose no area');

  const out: RoomDoc = { ...doc, vertices: outer[0].lp.vertices, walls: outer[0].lp.walls, holes: holes.map((h) => h.lp) };
  return roomValid(out) ? out : reject('The room would become invalid');
}

/** A drag step that is only invalid because walls now lie back to back is fine if cancelling them gives a valid room. */
export function contactStepOk(doc: RoomDoc): boolean {
  if (!hasBackToBack(doc)) return false;
  const r = settleRoom(doc, () => 'probe');
  return r !== doc && !isRejection(r);
}

/** Floor area: the outer loop minus the columns. */
export function floorArea(doc: RoomDoc): number {
  return Math.abs(signedArea(doc.vertices)) - doc.holes.reduce((a, h) => a + Math.abs(signedArea(h.vertices)), 0);
}

/** True when a floor-plan point is in the room: inside the outer loop and outside every column. */
export function pointInRoom(p: P2, doc: RoomDoc): boolean {
  return pointInPolygon(p, doc.vertices) && !doc.holes.some((h) => pointInPolygon(p, h.vertices));
}
