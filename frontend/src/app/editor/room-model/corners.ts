import { P2, loopSegment, mod, parallel, segLength, segmentDistance, signedArea, wallSegment, wallsAdjacent } from './geometry';
import { EPS, snap } from './grid';
import { removeVertex } from './loop';
import {
  MIN_CORNERS,
  contactStepOk,
  focusLoop,
  foreignSegments,
  locateVertex,
  locateWall,
  loopValid,
  unfocusLoop,
} from './loops';
import { Rejection, RoomDoc, SliceLinks, isRejection, reject } from './types';

/**
 * True when the focused loop (`doc.vertices`) is a valid simple loop with the area sign `sign`
 * (+1 outer, −1 hole) and touches no wall of another loop.
 */
export function outlineValid(doc: RoomDoc, sign: 1 | -1 = 1): boolean {
  if (!loopValid(doc, doc.snapStep, sign)) return false;
  const foreign = foreignSegments(doc);
  for (let i = 0; i < doc.walls.length; i++) {
    const s = wallSegment(doc, i);
    if (foreign.some((f) => segmentDistance(s, f) < EPS)) return false;
  }
  return true;
}

const loopSign = (view: RoomDoc): 1 | -1 => (signedArea(view.vertices) >= 0 ? 1 : -1);

export function vertexIndex(doc: RoomDoc, vertexId: string): number {
  return doc.vertices.findIndex((v) => v.id === vertexId);
}

/**
 * Moves a corner (of any loop) to `target`, snapped to the grid (spec §3.7). Rejected when the
 * result is invalid or either wall at the corner would come closer than snapStep to another wall,
 * except that it may land exactly back to back with another wall when cancelling them gives a
 * valid room (spec §3.9; the caller runs `settleRoom` when the drag ends).
 * During a drag the caller keeps the last accepted document.
 */
export function moveCorner(doc: RoomDoc, vertexId: string, target: P2): RoomDoc | Rejection {
  const ref = locateVertex(doc, vertexId);
  if (!ref) return reject('Corner not found');
  const view = focusLoop(doc, ref.loop);
  const j = ref.index;
  const v = view.vertices[j];
  const x = snap(target.x, doc.snapStep);
  const z = snap(target.z, doc.snapStep);
  if (Math.abs(x - v.x) < EPS && Math.abs(z - v.z) < EPS) return doc;

  const vertices = [...view.vertices];
  vertices[j] = { ...v, x, z };
  const nextView = { ...view, vertices };
  const next = unfocusLoop(nextView, ref.loop);
  const reason = cornerMoveProblem(nextView, j, loopSign(view));
  if (!reason) return next;
  return contactStepOk(next) ? next : reject(reason);
}

function cornerMoveProblem(next: RoomDoc, j: number, sign: 1 | -1): string | null {
  if (!outlineValid(next, sign)) return 'The room would become invalid';
  const n = next.walls.length;
  const foreign = foreignSegments(next);
  for (const c of [mod(j - 1, n), j]) {
    const sc = wallSegment(next, c);
    const tooClose = (s: { a: P2; b: P2 }) => segmentDistance(sc, s) < next.snapStep - EPS;
    for (let w = 0; w < n; w++) {
      if (w === c || wallsAdjacent(c, w, n)) continue;
      if (tooClose(wallSegment(next, w))) return `Walls must stay at least ${next.snapStep} m apart`;
    }
    if (foreign.some(tooClose)) return `Walls must stay at least ${next.snapStep} m apart`;
  }
  return null;
}

export interface DeleteCornerResult {
  readonly doc: RoomDoc;
  /** The wall that now spans both old walls (its id and material survived). */
  readonly keptWallId: string;
  readonly removedWallId: string;
}

export function canDeleteCorner(doc: RoomDoc, vertexId: string): boolean {
  return !isRejection(deleteCorner(doc, vertexId));
}

/**
 * Deletes a corner (of any loop), joining its two walls (spec §3.7). The longer wall keeps its id
 * and material; on a tie the incoming wall (the one before the corner in loop order) wins.
 */
export function deleteCorner(doc: RoomDoc, vertexId: string): DeleteCornerResult | Rejection {
  const ref = locateVertex(doc, vertexId);
  if (!ref) return reject('Corner not found');
  const view = focusLoop(doc, ref.loop);
  const j = ref.index;
  const n = view.vertices.length;
  if (n <= MIN_CORNERS) return reject(`A loop of walls needs at least ${MIN_CORNERS} corners`);
  const incoming = mod(j - 1, n);
  const first = view.walls[incoming].windows ?? [];
  const second = view.walls[j].windows ?? [];
  if ((first.length || second.length) && !parallel(loopSegment(view, incoming), loopSegment(view, j)))
    return reject('Remove windows before merging walls at an angle.');
  const inLen = segLength(loopSegment(view, incoming));
  const outLen = segLength(loopSegment(view, j));
  const keep = outLen > inLen + EPS ? 'outgoing' : 'incoming';
  let next = removeVertex(view, j, keep);
  if (!outlineValid(next, loopSign(view))) return reject('Deleting this corner would make the room invalid');
  const kept = keep === 'outgoing' ? view.walls[j] : view.walls[incoming];
  const removed = keep === 'outgoing' ? view.walls[incoming] : view.walls[j];
  if (first.length || second.length) {
    const windows = [
      ...first.map(w => ({ ...w, offset: w.offset - outLen / 2 })),
      ...second.map(w => ({ ...w, offset: w.offset + inLen / 2 })),
    ];
    next = { ...next, walls: next.walls.map(w => w.id === kept.id ? { ...w, windows } : w) };
  }
  return { doc: unfocusLoop(next, ref.loop), keptWallId: kept.id, removedWallId: removed.id };
}

export type MergeSide = 'previous' | 'next';

/**
 * Merges a wall with its previous or next neighbour (spec §3.9): the corner between them is removed.
 * Collinear walls simply become one; otherwise the two ends are joined by a straight wall. The longer
 * wall wins (id and material; tie: the earlier wall in loop order).
 */
export function mergeWall(doc: RoomDoc, wallId: string, side: MergeSide): DeleteCornerResult | Rejection {
  const ref = locateWall(doc, wallId);
  if (!ref) return reject('Wall not found');
  const view = focusLoop(doc, ref.loop);
  const j = side === 'previous' ? ref.index : mod(ref.index + 1, view.vertices.length);
  return deleteCorner(doc, view.vertices[j].id);
}

export function canMergeWall(doc: RoomDoc, wallId: string, side: MergeSide): boolean {
  return !isRejection(mergeWall(doc, wallId, side));
}

/** Drops every slice link that mentions `wallId` (after the wall disappeared). */
export function dropLinks(links: SliceLinks, wallId: string): SliceLinks {
  return links.filter(([a, b]) => a !== wallId && b !== wallId);
}
