import { moveFurnitureGroup, furnitureFits } from './furniture';
import { type P2, pointInPolygon, wallSegment, mod } from './geometry';
import { EPS, clean } from './grid';
import { allWalls } from './loops';
import {
  footprint,
  furnitureExtent,
  ceilingOver,
  footprintsOverlap,
  segmentEntersBox,
} from './panel-layout';
import { RoomDoc, isRejection } from './types';

/** A snap step can span an entire thin object. Check the strip swept by the
 * moving wall and each changing neighbour before accepting a step. */
export function wallHitsFurniture(prev: RoomDoc, next: RoomDoc, m: number) {
  if (!prev.furniture.length) return false;
  for (const i of [mod(m - 1, prev.walls.length), m, mod(m + 1, prev.walls.length)]) {
    const from = wallSegment(prev, i),
      to = wallSegment(next, i);
    for (const f of prev.furniture) {
      if (segmentEntersBox(f, from.a, from.b)) continue; // Allow recovery from imported overlaps.
      if (
        segmentEntersBox(f, to.a, to.b) ||
        segmentEntersBox(f, from.a, to.a) ||
        segmentEntersBox(f, from.b, to.b) ||
        pointInPolygon(f, [from.a, from.b, to.b, to.a])
      )
        return true;
    }
  }
  return false;
}

// Continuous separating-axis test for a translating rectangle against another
// oriented rectangle or a wall segment. A shared face is legal contact.
function impact(a: readonly P2[], b: readonly P2[], dx: number, dz: number) {
  let enter = -Infinity,
    exit = Infinity;
  for (const polygon of [a, b]) {
    for (let i = 0; i < Math.min(2, polygon.length - 1); i++) {
      const p = polygon[i],
        q = polygon[i + 1];
      const length = Math.hypot(q.x - p.x, q.z - p.z);
      if (length < EPS) continue;
      const x = (q.z - p.z) / length,
        z = (p.x - q.x) / length;
      const project = (v: P2) => v.x * x + v.z * z;
      const u = a.map(project),
        v = b.map(project);
      const low = Math.min(...v) - Math.max(...u),
        high = Math.max(...v) - Math.min(...u);
      const speed = dx * x + dz * z;
      if (Math.abs(speed) < EPS) {
        if (low >= -EPS || high <= EPS) return 1;
      } else {
        enter = Math.max(enter, (speed > 0 ? low : high) / speed);
        exit = Math.min(exit, (speed > 0 ? high : low) / speed);
      }
    }
  }
  return enter >= -EPS && enter < exit - EPS && exit > EPS ? Math.max(0, enter) : 1;
}

/** Clamp a pointer move from the most recent preview. Keep the selected boxes together. */
export function dragFurniture(
  doc: RoomDoc,
  ids: readonly string[],
  dx: number,
  dz: number,
  dy = 0,
): RoomDoc {
  if (![dx, dz, dy].every(Number.isFinite)) return doc;
  const set = new Set(ids);
  const moving = doc.furniture.filter((f) => set.has(f.id));
  const others = doc.furniture.filter((f) => !set.has(f.id));
  const walls = allWalls(doc);
  let t = 1;
  for (const f of moving) {
    const bounds = furnitureExtent(doc, f);
    const shape = footprint(f);
    if (dy > 0) t = Math.min(t, (ceilingOver(doc, f) - 2 * EPS - bounds.top) / dy);
    if (dy < 0) t = Math.min(t, -(f.elevation ?? 0) / dy);
    if (!dy)
      for (const { segment } of walls)
        t = Math.min(t, impact(shape, [segment.a, segment.b], dx, dz));
    for (const other of others) {
      const o = furnitureExtent(doc, other);
      if (dy) {
        if (!footprintsOverlap(f, other)) continue;
        if (dy > 0 && o.bottom >= bounds.top - EPS) t = Math.min(t, (o.bottom - bounds.top) / dy);
        if (dy < 0 && o.top <= bounds.bottom + EPS) t = Math.min(t, (o.top - bounds.bottom) / dy);
      } else if (o.top > bounds.bottom + EPS && bounds.top > o.bottom + EPS) {
        t = Math.min(t, impact(shape, footprint(other), dx, dz));
      }
    }
  }
  if (t <= 0 || (!dx && !dz && !dy)) return doc;
  const next = moveFurnitureGroup(doc, ids, clean(dx * t), clean(dz * t), clean(dy * t));
  if (isRejection(next)) return doc;
  for (const f of next.furniture) {
    if (!set.has(f.id)) continue;
    if (!furnitureFits(next, f, set) || furnitureExtent(next, f).top > ceilingOver(next, f) - EPS)
      return doc;
  }
  return next;
}
