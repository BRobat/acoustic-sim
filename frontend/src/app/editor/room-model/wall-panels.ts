import { footprint, furnitureExtent, type ShapeSurface } from './panel-layout';
import type { RoomDoc } from './types';

export const PANEL = { width: 0.6, height: 1.2, depth: 0.05, gap: 0.08 };

/** Wall-local centres for one group of two or three panels on the widest clear span.
 * Only flat rectangular walls are eligible. Reserve full-height space for openings. */
export function wallPanels(doc: RoomDoc, surface: ShapeSurface) {
  const wall = doc.walls.find((w) => w.id === surface.id);
  const pts = surface.polygon;
  if (!wall || pts.length !== 4) return [];
  const [a, b, c, d] = pts;
  if (Math.abs(a.y - b.y) > 1e-5 || Math.abs(c.y - d.y) > 1e-5 || c.y - a.y < 1.6) return [];
  const { width, height, depth, gap } = PANEL;
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length < 2 * width + gap + 0.4) return [];
  const y = Math.min(1.65, c.y - a.y - height / 2 - 0.2);
  const dx = (b.x - a.x) / length,
    dz = (b.z - a.z) / length;
  const blocked = (wall.openings ?? []).map((o) => [o.offset, o.offset + o.width]);
  for (const f of doc.furniture) {
    const { bottom, top } = furnitureExtent(doc, f);
    if (top < a.y + y - height / 2 - 0.08 || bottom > a.y + y + height / 2 + 0.08) continue;
    const points = footprint(f);
    if (points.every((p) => Math.abs((p.x - a.x) * dz - (p.z - a.z) * dx) > depth + 0.12)) continue;
    const along = points.map((p) => (p.x - a.x) * dx + (p.z - a.z) * dz);
    blocked.push([Math.min(...along), Math.max(...along)]);
  }
  let start = 0,
    span = 0,
    centre = 0;
  blocked.sort((p, q) => p[0] - q[0]);
  for (const [lo, hi] of [...blocked, [length, length]]) {
    const end = Math.min(length, lo);
    if (end - start > span) {
      span = end - start;
      centre = (start + end) / 2;
    }
    start = Math.max(start, hi);
  }
  const count = Math.min(3, Math.floor((span - 0.4 + gap) / (width + gap)));
  if (count < 2) return [];
  return Array.from({ length: count }, (_, i) => ({
    x: centre + (i - (count - 1) / 2) * (width + gap),
    y,
  }));
}
