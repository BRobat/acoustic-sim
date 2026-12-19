/**
 * Floor and ceiling panels as 3D geometry: heights at a point, panel regions, risers between panels,
 * walls that follow the floor and ceiling, areas and volume. A port of the backend's `RoomShape`
 * (Acoustics.Domain/Geometry/RoomShape.cs); the two must agree. Pure TypeScript.
 */
import { P2, pointInPolygon, pointSegmentDistance } from './geometry';
import { allLoops } from './loops';
import { CutLine, Furniture, WallWindow, PanelLeaf, PanelNode, Plane, RoomDoc, Vec3, isSplit } from './types';

const PROBE = 1e-6; // how far off a line we look to see which panel is there
const TINY = 1e-9;

export type ShapeKind = 'wall' | 'floor' | 'ceiling' | 'furniture';

/** A boundary surface: a flat polygon (with holes for panels cut by columns), its normal towards the air, and its area. */
export interface ShapeSurface {
  readonly id: string;
  readonly kind: ShapeKind;
  readonly materialId: string;
  readonly polygon: readonly Vec3[];
  readonly holes: readonly (readonly Vec3[])[];
  readonly normal: Vec3;
  readonly area: number;
  /** For risers: the panel it belongs to (its id is `owner~other~k`). */
  readonly riserOf?: string;
  /** For furniture faces: the box it belongs to (its id is `box:s0`…`box:s3` or `box:top`). */
  readonly boxOf?: string;
}

export interface RoomShape {
  readonly surfaces: readonly ShapeSurface[];
  readonly floorArea: number;
  readonly volume: number;
  readonly minY: number;
  readonly maxY: number;
}

// ── lines and planes ─────────────────────────────────────────────────────────────────────────────

export function cutLength(c: CutLine): number {
  return Math.hypot(c.bx - c.ax, c.bz - c.az);
}

/** Unscaled side test: > 0 left of a → b, < 0 right, 0 on the line. */
export function cutSide(c: CutLine, x: number, z: number): number {
  return (c.bx - c.ax) * (z - c.az) - (c.bz - c.az) * (x - c.ax);
}

/** Signed distance from (x, z) to the line, positive on the left. */
export function cutDistance(c: CutLine, x: number, z: number): number {
  return cutSide(c, x, z) / cutLength(c);
}

export function planeSlope(p: Plane): number {
  return !p.hinge || p.tiltDeg === 0 ? 0 : Math.tan((p.tiltDeg * Math.PI) / 180);
}

export function planeAt(p: Plane, x: number, z: number): number {
  const s = planeSlope(p);
  return s === 0 || !p.hinge ? p.y : p.y + s * cutDistance(p.hinge, x, z);
}

/** ∂y/∂x and ∂y/∂z. */
export function planeGradient(p: Plane): { gx: number; gz: number } {
  const s = planeSlope(p);
  if (s === 0 || !p.hinge) return { gx: 0, gz: 0 };
  const len = cutLength(p.hinge);
  return { gx: (-s * (p.hinge.bz - p.hinge.az)) / len, gz: (s * (p.hinge.bx - p.hinge.ax)) / len };
}

// ── trees ────────────────────────────────────────────────────────────────────────────────────────

/** The panels (leaves), left before right. */
export function leaves(n: PanelNode): PanelLeaf[] {
  return isSplit(n) ? [...leaves(n.left), ...leaves(n.right)] : [n];
}

/** Every node, parents first. */
export function nodes(n: PanelNode): PanelNode[] {
  return isSplit(n) ? [n, ...nodes(n.left), ...nodes(n.right)] : [n];
}

export function cuts(n: PanelNode): CutLine[] {
  return nodes(n).flatMap((x) => (isSplit(x) ? [x.cut] : []));
}

/** The leaf holding (x, z); points on a cut go left. */
export function leafAt(n: PanelNode, x: number, z: number): PanelLeaf {
  let node = n;
  while (isSplit(node)) node = cutSide(node.cut, x, z) >= 0 ? node.left : node.right;
  return node;
}

export function hasPanels(doc: RoomDoc): boolean {
  return isSplit(doc.floor) || isSplit(doc.ceiling) || !!doc.floor.plane || !!doc.ceiling.plane;
}

export function panelY(leaf: PanelLeaf, defaultY: number, x: number, z: number): number {
  return leaf.plane ? planeAt(leaf.plane, x, z) : defaultY;
}

export function floorY(doc: RoomDoc, x: number, z: number): number {
  return panelY(leafAt(doc.floor, x, z), 0, x, z);
}

export function ceilingY(doc: RoomDoc, x: number, z: number): number {
  return panelY(leafAt(doc.ceiling, x, z), doc.height, x, z);
}

/** Is (x, z) on the plan: inside the outer loop and outside every column? */
export function onPlan(doc: RoomDoc, x: number, z: number): boolean {
  const p = { x, z };
  return pointInPolygon(p, doc.vertices) && !doc.holes.some((h) => pointInPolygon(p, h.vertices));
}

/** In the air: inside the plan, strictly between the floor and the ceiling, and not inside a box. */
export function containsPoint(doc: RoomDoc, p: Vec3): boolean {
  return onPlan(doc, p.x, p.z) && p.y > floorY(doc, p.x, p.z) && p.y < ceilingY(doc, p.x, p.z) && !boxContaining(doc, p);
}

/** Which tree (floor or ceiling) holds a node id, or null. */
export function panelTreeOf(doc: RoomDoc, id: string): 'floor' | 'ceiling' | null {
  if (nodes(doc.floor).some((n) => n.id === id)) return 'floor';
  if (nodes(doc.ceiling).some((n) => n.id === id)) return 'ceiling';
  return null;
}

// ── regions ──────────────────────────────────────────────────────────────────────────────────────

export type Ring = P2[];

/** Sutherland–Hodgman clip of one ring to one side of a line. Keeps the ring's orientation. */
export function clipRing(ring: readonly P2[], c: CutLine, keepLeft: boolean): Ring {
  const out: Ring = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % n];
    let sp = cutSide(c, p.x, p.z);
    let sq = cutSide(c, q.x, q.z);
    if (!keepLeft) {
      sp = -sp;
      sq = -sq;
    }
    const pin = sp >= 0;
    const qin = sq >= 0;
    if (pin) out.push(p);
    if (pin !== qin) {
      const t = sp / (sp - sq);
      out.push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t });
    }
  }
  return out;
}

export function ringArea(r: readonly P2[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    s += a.x * b.z - b.x * a.z;
  }
  return s / 2;
}

/** The plan rings (outer loop, then columns). */
export function planRings(doc: RoomDoc): Ring[] {
  return allLoops(doc).map((l) => l.vertices.map((v) => ({ x: v.x, z: v.z })));
}

/** Each leaf with its plan rings (outer first, then columns), clipped by the cuts on its path. */
export function regions(node: PanelNode, rings: readonly Ring[]): { leaf: PanelLeaf; rings: Ring[] }[] {
  if (!isSplit(node)) return [{ leaf: node, rings: [...rings] }];
  const left = rings.map((r) => clipRing(r, node.cut, true)).filter((r) => r.length >= 3);
  const right = rings.map((r) => clipRing(r, node.cut, false)).filter((r) => r.length >= 3);
  return [...regions(node.left, left), ...regions(node.right, right)];
}

/** Plan area of a region (outer ring positive, holes negative). */
export function regionArea(rings: readonly Ring[]): number {
  if (!rings.length) return 0;
  const sign = ringArea(rings[0]) >= 0 ? 1 : -1;
  return Math.max(0, rings.reduce((s, r) => s + ringArea(r) * sign, 0));
}

/** The region of one leaf, or null when the id is not a leaf of either tree. */
export function leafRegion(doc: RoomDoc, leafId: string): { leaf: PanelLeaf; rings: Ring[]; ceiling: boolean } | null {
  for (const [root, ceiling] of [
    [doc.floor, false],
    [doc.ceiling, true],
  ] as const) {
    const r = regions(root, planRings(doc)).find((x) => x.leaf.id === leafId);
    if (r) return { ...r, ceiling };
  }
  return null;
}

// ── 3D helpers ───────────────────────────────────────────────────────────────────────────────────

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const dot3 = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const len3 = (a: Vec3): number => Math.sqrt(dot3(a, a));

export function polygonArea3(p: readonly Vec3[]): number {
  let s: Vec3 = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < p.length; i++) s = add(s, cross3(p[i], p[(i + 1) % p.length]));
  return len3(s) / 2;
}

/** Removes repeated points and points in the middle of a straight run. */
export function simplify3(points: readonly Vec3[], eps = 1e-9): Vec3[] {
  const list: Vec3[] = [];
  for (const p of points) if (!list.length || len3(sub(p, list[list.length - 1])) > eps) list.push(p);
  while (list.length > 1 && len3(sub(list[0], list[list.length - 1])) <= eps) list.pop();
  let changed = true;
  while (changed && list.length > 3) {
    changed = false;
    for (let i = 0; i < list.length && list.length > 3; i++) {
      const prev = list[(i - 1 + list.length) % list.length];
      const next = list[(i + 1) % list.length];
      const d1 = sub(list[i], prev);
      const d2 = sub(next, list[i]);
      if (len3(cross3(d1, d2)) <= eps * Math.max(1, len3(d1) * len3(d2)) && dot3(d1, d2) > 0) {
        list.splice(i, 1);
        changed = true;
        i--;
      }
    }
  }
  return list;
}

function axes(n: Vec3): [keyof Vec3, keyof Vec3] {
  const ax = Math.abs(n.x);
  const ay = Math.abs(n.y);
  const az = Math.abs(n.z);
  if (ay >= ax && ay >= az) return ['x', 'z'];
  if (ax >= az) return ['z', 'y'];
  return ['x', 'y'];
}

function segDistance3(a: Vec3, b: Vec3, p: Vec3): number {
  const ab = sub(b, a);
  const l2 = dot3(ab, ab);
  const t = l2 > 0 ? Math.min(1, Math.max(0, dot3(sub(p, a), ab) / l2)) : 0;
  return len3(sub(add(a, scale(ab, t)), p));
}

function edgesDistance(s: { polygon: readonly Vec3[]; holes: readonly (readonly Vec3[])[] }, p: Vec3): number {
  let best = Infinity;
  for (const ring of [s.polygon, ...s.holes]) {
    for (let i = 0; i < ring.length; i++) best = Math.min(best, segDistance3(ring[i], ring[(i + 1) % ring.length], p));
  }
  return best;
}

/** Point (on the plane) inside the polygon, outside its holes; even–odd in the dominant-axis projection. */
export function polygonContains3(
  s: { polygon: readonly Vec3[]; holes: readonly (readonly Vec3[])[]; normal: Vec3 },
  p: Vec3,
): boolean {
  const [u, v] = axes(s.normal);
  let inside = false;
  for (const ring of [s.polygon, ...s.holes]) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = ring[i][u];
      const az = ring[i][v];
      const bx = ring[j][u];
      const bz = ring[j][v];
      if (az > p[v] !== bz > p[v] && p[u] < ax + ((p[v] - az) * (bx - ax)) / (bz - az)) inside = !inside;
    }
  }
  return inside;
}

/** Distance from any point to a surface (as a flat area). */
export function surfaceDistance(s: ShapeSurface, p: Vec3): number {
  const h = dot3(sub(p, s.polygon[0]), s.normal);
  const onPlane = sub(p, scale(s.normal, h));
  return polygonContains3(s, onPlane) ? Math.abs(h) : edgesDistance(s, p);
}

// ── the shape ────────────────────────────────────────────────────────────────────────────────────

function crossParam(ax: number, az: number, bx: number, bz: number, c: CutLine): number | null {
  const sa = cutSide(c, ax, az);
  const sb = cutSide(c, bx, bz);
  if (Math.abs(sa - sb) < TINY) return null;
  return sa / (sa - sb);
}

function lineCross(c: CutLine, other: CutLine): number | null {
  const s0 = cutSide(other, c.ax, c.az);
  const s1 = cutSide(other, c.bx, c.bz);
  if (Math.abs(s0 - s1) < TINY) return null;
  return s0 / (s0 - s1);
}

function param(c: CutLine, x: number, z: number): number {
  const dx = c.bx - c.ax;
  const dz = c.bz - c.az;
  return ((x - c.ax) * dx + (z - c.az) * dz) / (dx * dx + dz * dz);
}

/**
 * A wall a → b as a vertical polygon: bottom edge along the floor, top edge back along the ceiling, or
 * flat at `top` when given (a box side).
 */
export function wallPolygon(
  doc: RoomDoc,
  a: P2,
  b: P2,
  allCuts: readonly CutLine[] = [...cuts(doc.floor), ...cuts(doc.ceiling)],
  topY?: number,
): Vec3[] {
  const { bottom, top } = wallProfile(doc, a, b, allCuts, topY);
  return simplify3([...bottom, ...top.reverse()]);
}

function wallProfile(doc: RoomDoc, a: P2, b: P2, allCuts: readonly CutLine[], topY?: number) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = Math.hypot(dx, dz);
  if (length < TINY) return { bottom: [], top: [] };
  const nx = -dz / length;
  const nz = dx / length;
  const ts = [0, 1];
  for (const c of allCuts) {
    const t = crossParam(a.x, a.z, b.x, b.z, c);
    if (t !== null && t > TINY && t < 1 - TINY) ts.push(t);
  }
  ts.sort((p, q) => p - q);
  const bottom: Vec3[] = [];
  const top: Vec3[] = [];
  for (let i = 0; i + 1 < ts.length; i++) {
    const t0 = ts[i];
    const t1 = ts[i + 1];
    if (t1 - t0 < TINY) continue;
    const tm = (t0 + t1) / 2;
    const mx = a.x + dx * tm + nx * PROBE;
    const mz = a.z + dz * tm + nz * PROBE;
    const floor = leafAt(doc.floor, mx, mz);
    const ceiling = leafAt(doc.ceiling, mx, mz);
    for (const t of [t0, t1]) {
      const x = a.x + dx * t;
      const z = a.z + dz * t;
      bottom.push({ x, y: panelY(floor, 0, x, z), z });
      top.push({ x, y: topY ?? panelY(ceiling, doc.height, x, z), z });
    }
  }
  return { bottom, top };
}

export const WINDOW_GAP = .05;

/** Cut windows into the wall only when the entire opening fits, including across panel steps. */
export function windowLayout(doc: RoomDoc, a: P2, b: P2, windows: readonly WallWindow[]) {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const at = (u: number) => ({
    x: a.x + (b.x - a.x) * (.5 + u / length),
    z: a.z + (b.z - a.z) * (.5 + u / length),
  });
  const spans: { window: WallWindow; polygon: Vec3[] }[] = [];
  const errors: { id: string; message: string }[] = [];
  for (const w of windows) {
    const fail = (message: string) => errors.push({ id: w.id, message });
    if (![w.width, w.height, w.offset, w.sill].every(Number.isFinite) || w.width < .2 || w.height < .2 ||
        !Number.isInteger(w.panes) || w.panes < 1 || w.panes > 6 || w.sill < WINDOW_GAP) {
      fail('Use at least 0.2 m width and height, 0.05 m sill and 1–6 panes.');
      continue;
    }
    if (Math.abs(w.offset) + w.width / 2 > length / 2 - WINDOW_GAP + 1e-6) {
      fail('Leave 0.05 m between the window and each wall end.');
      continue;
    }
    const left = at(w.offset - w.width / 2);
    const right = at(w.offset + w.width / 2);
    const profile = wallProfile(doc, left, right, [...cuts(doc.floor), ...cuts(doc.ceiling)]);
    const y = Math.max(...profile.bottom.map(p => p.y)) + w.sill;
    const high = y + w.height;
    if (high > Math.min(...profile.top.map(p => p.y)) - WINDOW_GAP + 1e-6) {
      fail('Leave 0.05 m above the window below the ceiling.');
      continue;
    }
    if (spans.some(s => Math.abs(s.window.offset - w.offset) < (s.window.width + w.width) / 2 + WINDOW_GAP - 1e-6 &&
        Math.min(high, s.polygon[2].y) > Math.max(y, s.polygon[0].y) - WINDOW_GAP + 1e-6)) {
      fail('Leave 0.05 m between windows.');
      continue;
    }
    spans.push({ window: w, polygon: [{ ...left, y }, { ...right, y }, { ...right, y: high }, { ...left, y: high }] });
  }
  return { spans, errors };
}

function panelSurface(leaf: PanelLeaf, rings: Ring[], defaultY: number, ceiling: boolean): { surface: ShapeSurface | null; integral: number } {
  if (!rings.length) return { surface: null, integral: 0 };
  const sign = ringArea(rings[0]) >= 0 ? 1 : -1;
  let area = 0;
  let integral = 0;
  for (const r of rings) {
    const raw = ringArea(r);
    const a = raw * sign;
    if (Math.abs(a) < TINY) continue;
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < r.length; i++) {
      const p = r[i];
      const q = r[(i + 1) % r.length];
      const k = p.x * q.z - q.x * p.z;
      cx += (p.x + q.x) * k;
      cz += (p.z + q.z) * k;
    }
    area += a;
    integral += a * panelY(leaf, defaultY, cx / (6 * raw), cz / (6 * raw));
  }
  if (area < TINY) return { surface: null, integral: 0 };
  const { gx, gz } = leaf.plane ? planeGradient(leaf.plane) : { gx: 0, gz: 0 };
  const n = Math.sqrt(1 + gx * gx + gz * gz);
  const up = { x: -gx / n, y: 1 / n, z: -gz / n };
  const lift = (r: Ring): Vec3[] => r.map((p) => ({ x: p.x, y: panelY(leaf, defaultY, p.x, p.z), z: p.z }));
  return {
    surface: {
      id: leaf.id,
      kind: ceiling ? 'ceiling' : 'floor',
      materialId: leaf.materialId,
      polygon: lift(rings[0]),
      holes: rings.slice(1).filter((r) => Math.abs(ringArea(r)) >= TINY).map(lift),
      normal: ceiling ? scale(up, -1) : up,
      area: area * n,
    },
    integral,
  };
}

/** The cut split at every crossing with a wall and with every other cut. */
function intervals(doc: RoomDoc, c: CutLine, allCuts: readonly CutLine[]): [number, number][] {
  const ts: number[] = [];
  for (const loop of allLoops(doc)) {
    const n = loop.vertices.length;
    for (let i = 0; i < n; i++) {
      const a = loop.vertices[i];
      const b = loop.vertices[(i + 1) % n];
      const sa = cutSide(c, a.x, a.z);
      const sb = cutSide(c, b.x, b.z);
      if (Math.abs(sa) < TINY && Math.abs(sb) < TINY) {
        ts.push(param(c, a.x, a.z), param(c, b.x, b.z));
        continue;
      }
      if ((sa > 0 && sb > 0) || (sa < 0 && sb < 0)) continue;
      const t = sa / (sa - sb);
      ts.push(param(c, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t));
    }
  }
  for (const other of allCuts) {
    if (other === c) continue;
    const t = lineCross(c, other);
    if (t !== null) ts.push(t);
  }
  ts.sort((p, q) => p - q);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < ts.length; i++) if (ts[i + 1] - ts[i] > TINY) out.push([ts[i], ts[i + 1]]);
  return out;
}

/** A visible piece of a cut: where it divides its two sides inside the room, at the top of a floor step or the bottom of a ceiling step. */
export interface SeamSegment {
  readonly splitId: string;
  readonly a: Vec3;
  readonly b: Vec3;
}

/** The seams of a panel tree, for drawing and dragging them. */
export function seamSegments(doc: RoomDoc, root: PanelNode, ceiling: boolean): SeamSegment[] {
  const defaultY = ceiling ? doc.height : 0;
  const treeCuts = cuts(root);
  const out: SeamSegment[] = [];
  for (const split of nodes(root)) {
    if (!isSplit(split)) continue;
    const c = split.cut;
    const len = cutLength(c);
    if (len < TINY) continue;
    const dx = c.bx - c.ax;
    const dz = c.bz - c.az;
    const nx = -dz / len;
    const nz = dx / len;
    const leftLeaves = new Set(leaves(split.left));
    const rightLeaves = new Set(leaves(split.right));
    for (const [t0, t1] of intervals(doc, c, treeCuts)) {
      const mx = c.ax + dx * ((t0 + t1) / 2);
      const mz = c.az + dz * ((t0 + t1) / 2);
      if (!onPlan(doc, mx + nx * PROBE, mz + nz * PROBE) || !onPlan(doc, mx - nx * PROBE, mz - nz * PROBE)) continue;
      const l = leafAt(root, mx + nx * PROBE, mz + nz * PROBE);
      const r = leafAt(root, mx - nx * PROBE, mz - nz * PROBE);
      if (!leftLeaves.has(l) || !rightLeaves.has(r)) continue;
      const at = (t: number): Vec3 => {
        const x = c.ax + dx * t;
        const z = c.az + dz * t;
        const yl = panelY(l, defaultY, x, z);
        const yr = panelY(r, defaultY, x, z);
        return { x, y: ceiling ? Math.min(yl, yr) : Math.max(yl, yr), z };
      };
      out.push({ splitId: split.id, a: at(t0), b: at(t1) });
    }
  }
  return out;
}

/** Vertical faces along cuts where the two sides' planes differ (see the backend for the rules). */
export function risers(doc: RoomDoc, root: PanelNode, ceiling: boolean): ShapeSurface[] {
  const defaultY = ceiling ? doc.height : 0;
  const treeCuts = cuts(root);
  const out: ShapeSurface[] = [];
  const used = new Map<string, number>();
  for (const split of nodes(root)) {
    if (!isSplit(split)) continue;
    const c = split.cut;
    const len = cutLength(c);
    if (len < TINY) continue;
    const dx = c.bx - c.ax;
    const dz = c.bz - c.az;
    const nx = -dz / len;
    const nz = dx / len;
    const leftLeaves = new Set(leaves(split.left));
    const rightLeaves = new Set(leaves(split.right));

    const pieces: { t0: number; t1: number; l: PanelLeaf; r: PanelLeaf }[] = [];
    for (const [t0, t1] of intervals(doc, c, treeCuts)) {
      const tm = (t0 + t1) / 2;
      const mx = c.ax + dx * tm;
      const mz = c.az + dz * tm;
      const lx = mx + nx * PROBE;
      const lz = mz + nz * PROBE;
      const rx = mx - nx * PROBE;
      const rz = mz - nz * PROBE;
      if (!onPlan(doc, lx, lz) || !onPlan(doc, rx, rz)) continue;
      const l = leafAt(root, lx, lz);
      const r = leafAt(root, rx, rz);
      if (!leftLeaves.has(l) || !rightLeaves.has(r)) continue;
      pieces.push({ t0, t1, l, r });
    }

    const parts: { t0: number; t1: number; owner: PanelLeaf; other: PanelLeaf; facesLeft: boolean }[] = [];
    for (const { t0, t1, l, r } of pieces) {
      const d = (t: number) => {
        const x = c.ax + dx * t;
        const z = c.az + dz * t;
        return panelY(l, defaultY, x, z) - panelY(r, defaultY, x, z);
      };
      const d0 = d(t0);
      const d1 = d(t1);
      const at = [t0];
      if (d0 * d1 < 0) at.push(t0 + ((t1 - t0) * d0) / (d0 - d1));
      at.push(t1);
      for (let k = 0; k + 1 < at.length; k++) {
        const a = at[k];
        const b = at[k + 1];
        const dm = d((a + b) / 2);
        if (Math.abs(dm) < TINY) continue;
        const leftHigher = dm > 0;
        const leftOwns = ceiling ? !leftHigher : leftHigher;
        const owner = leftOwns ? l : r;
        const other = leftOwns ? r : l;
        const facesLeft = ceiling ? leftHigher : !leftHigher;
        const last = parts[parts.length - 1];
        if (last && last.owner === owner && last.other === other && Math.abs(last.t1 - a) < TINY) last.t1 = b;
        else parts.push({ t0: a, t1: b, owner, other, facesLeft });
      }
    }

    for (const { t0, t1, owner, other, facesLeft } of parts) {
      const points: Vec3[] = [];
      for (const [t, low] of [
        [t0, true],
        [t1, true],
        [t1, false],
        [t0, false],
      ] as const) {
        const x = c.ax + dx * t;
        const z = c.az + dz * t;
        const y1 = panelY(owner, defaultY, x, z);
        const y2 = panelY(other, defaultY, x, z);
        points.push({ x, y: low ? Math.min(y1, y2) : Math.max(y1, y2), z });
      }
      const polygon = simplify3(points);
      if (polygon.length < 3) continue;
      const area = polygonArea3(polygon);
      if (area < TINY) continue;
      const key = `${owner.id}~${other.id}`;
      const k = (used.get(key) ?? 0) + 1;
      used.set(key, k);
      out.push({
        id: `${key}~${k}`,
        kind: ceiling ? 'ceiling' : 'floor',
        materialId: owner.materialId,
        polygon,
        holes: [],
        normal: facesLeft ? { x: nx, y: 0, z: nz } : { x: -nx, y: 0, z: -nz },
        area,
        riserOf: owner.id,
      });
    }
  }
  return out;
}

/** Every boundary surface (walls, panels, risers, furniture) with the room's areas and volume, like the backend's RoomShape. */
export function roomShape(doc: RoomDoc): RoomShape {
  const allCuts = [...cuts(doc.floor), ...cuts(doc.ceiling)];
  const surfaces: ShapeSurface[] = [];
  for (const loop of allLoops(doc)) {
    const n = loop.vertices.length;
    for (let i = 0; i < n; i++) {
      const a = loop.vertices[i];
      const b = loop.vertices[(i + 1) % n];
      const polygon = wallPolygon(doc, a, b, allCuts);
      if (polygon.length < 3) continue;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const { spans } = windowLayout(doc, a, b, loop.walls[i].windows ?? []);
      const normal = { x: -(b.z - a.z) / len, y: 0, z: (b.x - a.x) / len };
      surfaces.push({
        id: loop.walls[i].id,
        kind: 'wall',
        materialId: loop.walls[i].materialId,
        polygon,
        holes: spans.map(s => s.polygon),
        normal,
        area: polygonArea3(polygon) - spans.reduce((sum, s) => sum + s.window.width * s.window.height, 0),
      });
      for (const { window: w, polygon } of spans) {
        surfaces.push({ id: w.id, kind: 'wall', materialId: w.materialId, polygon, holes: [], normal, area: w.width * w.height });
      }
    }
  }
  const rings = planRings(doc);
  let volume = 0;
  for (const [root, ceiling] of [
    [doc.floor, false],
    [doc.ceiling, true],
  ] as const) {
    for (const r of regions(root, rings)) {
      const { surface, integral } = panelSurface(r.leaf, r.rings, ceiling ? doc.height : 0, ceiling);
      volume += ceiling ? integral : -integral;
      if (surface) surfaces.push(surface);
    }
  }
  surfaces.push(...risers(doc, doc.floor, false), ...risers(doc, doc.ceiling, true));
  const floorCuts = cuts(doc.floor);
  for (const f of doc.furniture) {
    const box = boxSurfaces(doc, f, floorCuts);
    surfaces.push(...box.surfaces);
    volume -= box.volume;
  }
  hideContacts(doc, surfaces);
  const ys = (kind: ShapeKind) => surfaces.filter((s) => s.kind === kind).flatMap((s) => s.polygon.map((p) => p.y));
  const floorYs = ys('floor');
  const ceilingYs = ys('ceiling');
  return {
    surfaces,
    floorArea: Math.max(0, rings.reduce((s, r, i) => s + (i === 0 ? Math.abs(ringArea(r)) : -Math.abs(ringArea(r))), 0)),
    volume,
    minY: floorYs.length ? Math.min(...floorYs) : 0,
    maxY: ceilingYs.length ? Math.max(...ceilingYs) : doc.height,
  };
}

/** Distance from a point to the nearest boundary surface. */
export function clearance(shape: RoomShape, p: Vec3): number {
  return shape.surfaces.reduce((best, s) => Math.min(best, surfaceDistance(s, p)), Infinity);
}

/**
 * Points where headroom (ceiling − floor) is extreme: plan corners, cut × wall and cut × cut crossings,
 * each with the highest floor and lowest ceiling of the panels touching it.
 */
export function criticalPoints(doc: RoomDoc): { x: number; z: number; floor: number; ceiling: number }[] {
  const allCuts = [...cuts(doc.floor), ...cuts(doc.ceiling)];
  const points: P2[] = allLoops(doc).flatMap((l) => l.vertices.map((v) => ({ x: v.x, z: v.z })));
  for (const c of allCuts) {
    for (const loop of allLoops(doc)) {
      const n = loop.vertices.length;
      for (let i = 0; i < n; i++) {
        const a = loop.vertices[i];
        const b = loop.vertices[(i + 1) % n];
        const t = crossParam(a.x, a.z, b.x, b.z, c);
        if (t !== null && t >= -TINY && t <= 1 + TINY) points.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      }
    }
    for (const other of allCuts) {
      if (other === c) continue;
      const t = lineCross(c, other);
      if (t !== null) points.push({ x: c.ax + (c.bx - c.ax) * t, z: c.az + (c.bz - c.az) * t });
    }
  }
  const r = 1e-5;
  const out: { x: number; z: number; floor: number; ceiling: number }[] = [];
  for (const p of points) {
    let floor = -Infinity;
    let ceiling = Infinity;
    for (let k = 0; k < 8; k++) {
      const px = p.x + r * Math.cos((k * Math.PI) / 4 + 0.1);
      const pz = p.z + r * Math.sin((k * Math.PI) / 4 + 0.1);
      if (!onPlan(doc, px, pz)) continue;
      floor = Math.max(floor, floorY(doc, px, pz));
      ceiling = Math.min(ceiling, ceilingY(doc, px, pz));
    }
    if (floor > -Infinity) out.push({ x: p.x, z: p.z, floor, ceiling });
  }
  return out;
}

/** The largest headroom anywhere (the room height for a flat room). */
export function maxHeadroom(doc: RoomDoc): number {
  if (!hasPanels(doc)) return doc.height;
  return criticalPoints(doc).reduce((m, p) => Math.max(m, p.ceiling - p.floor), 0);
}

/** True when a cell grid can only follow the room as a staircase (angled wall, tilted panel, diagonal cut, turned box). */
export function panelsStaircased(doc: RoomDoc): boolean {
  return (
    doc.furniture.some(isAngled) ||
    [...leaves(doc.floor), ...leaves(doc.ceiling)].some((l) => !!l.plane && planeSlope(l.plane) !== 0) ||
    [...cuts(doc.floor), ...cuts(doc.ceiling)].some((c) => Math.abs(c.ax - c.bx) > TINY && Math.abs(c.az - c.bz) > TINY)
  );
}

/** Distance in plan from a point to the nearest wall of any loop (re-exported for convenience). */
export function planDistanceToWalls(doc: RoomDoc, p: P2): number {
  let best = Infinity;
  for (const loop of allLoops(doc)) {
    const n = loop.vertices.length;
    for (let i = 0; i < n; i++) best = Math.min(best, pointSegmentDistance(p, { a: loop.vertices[i], b: loop.vertices[(i + 1) % n] }));
  }
  return best;
}

// ── furniture ────────────────────────────────────────────────────────────────────────────────────

/** The box's own x axis in the plan: (cos yaw, sin yaw). */
export function boxAxis(f: Furniture): P2 {
  const r = (f.yawDeg * Math.PI) / 180;
  return { x: Math.cos(r), z: Math.sin(r) };
}

/** The four footprint corners, clockwise like a column (air on the left of every edge). */
export function footprint(f: Furniture): Ring {
  const u = boxAxis(f);
  const v = { x: -u.z, z: u.x };
  const hw = f.width / 2;
  const hd = f.depth / 2;
  const p = (su: number, sv: number): P2 => ({ x: f.x + u.x * hw * su + v.x * hd * sv, z: f.z + u.z * hw * su + v.z * hd * sv });
  return [p(-1, -1), p(-1, 1), p(1, 1), p(1, -1)];
}

/** (x, z) in the box's own frame (along its width, along its depth, from its centre). */
export function toBoxLocal(f: Furniture, x: number, z: number): { u: number; v: number } {
  const a = boxAxis(f);
  const dx = x - f.x;
  const dz = z - f.z;
  return { u: dx * a.x + dz * a.z, v: -dx * a.z + dz * a.x };
}

/** Is (x, z) on the footprint (edges included, widened by `eps`)? */
export function boxCovers(f: Furniture, x: number, z: number, eps = 0): boolean {
  const { u, v } = toBoxLocal(f, x, z);
  return Math.abs(u) <= f.width / 2 + eps && Math.abs(v) <= f.depth / 2 + eps;
}

/** True when the footprint's edges are not along x and z. */
export function isAngled(f: Furniture): boolean {
  const r = (((f.yawDeg % 90) + 90) % 90);
  return r > 1e-9 && r < 90 - 1e-9;
}

/** Does the box float (elevation > 0), with air underneath and a bottom face? */
export function floats(f: Furniture): boolean {
  return (f.elevation ?? 0) > 0;
}

/**
 * The box's base (highest floor point under the footprint), bottom (base + elevation) and top (bottom + height).
 */
export function furnitureExtent(doc: RoomDoc, f: Furniture): { base: number; bottom: number; top: number } {
  let base = -Infinity;
  for (const r of regions(doc.floor, [footprint(f)])) {
    for (const ring of r.rings) for (const p of ring) base = Math.max(base, panelY(r.leaf, 0, p.x, p.z));
  }
  if (base === -Infinity) base = floorY(doc, f.x, f.z);
  const bottom = base + Math.max(0, f.elevation ?? 0);
  return { base, bottom, top: bottom + f.height };
}

/** The solid y ranges of the column at (x, z), lowest first: a grounded box starts at the floor. */
export function solidIntervals(doc: RoomDoc, x: number, z: number): { low: number; high: number; box: Furniture }[] {
  if (!doc.furniture.length) return [];
  const floor = floorY(doc, x, z);
  const list: { low: number; high: number; box: Furniture }[] = [];
  for (const f of doc.furniture) {
    if (!boxCovers(f, x, z)) continue;
    const { bottom, top } = furnitureExtent(doc, f);
    list.push({ low: floats(f) ? bottom : Math.min(floor, bottom), high: top, box: f });
  }
  return list.sort((a, b) => a.low - b.low);
}

/** The box whose inside holds `p` (strictly between its bottom and top), or null. */
export function boxContaining(doc: RoomDoc, p: Vec3): Furniture | null {
  return solidIntervals(doc, p.x, p.z).find((s) => p.y > s.low && p.y < s.high)?.box ?? null;
}

/**
 * The highest solid surface at (x, z) no higher than `below`: a box top or the floor. Things placed there stand on it.
 */
export function standingY(doc: RoomDoc, x: number, z: number, below = Infinity): number {
  let y = floorY(doc, x, z);
  for (const s of solidIntervals(doc, x, z)) if (s.high <= below) y = Math.max(y, s.high);
  return y;
}

/** Do the two boxes share some space: footprints and heights both overlap by more than `eps`? */
export function boxesCollide(doc: RoomDoc, a: Furniture, b: Furniture, eps = 1e-6): boolean {
  if (!footprintsOverlap(a, b, eps)) return false;
  const ea = furnitureExtent(doc, a);
  const eb = furnitureExtent(doc, b);
  const aLow = floats(a) ? ea.bottom : -Infinity; // a grounded box fills down to the floor
  const bLow = floats(b) ? eb.bottom : -Infinity;
  return Math.min(ea.top, eb.top) - Math.max(aLow, bLow) > eps;
}

/** The lowest ceiling point over the footprint. */
export function ceilingOver(doc: RoomDoc, f: Furniture): number {
  let low = Infinity;
  for (const r of regions(doc.ceiling, [footprint(f)])) {
    for (const ring of r.rings) for (const p of ring) low = Math.min(low, panelY(r.leaf, doc.height, p.x, p.z));
  }
  return low === Infinity ? ceilingY(doc, f.x, f.z) : low;
}

/** Do the two footprints overlap by more than `eps` (separating axes)? Touching ones don't. */
export function footprintsOverlap(a: Furniture, b: Furniture, eps = 1e-6): boolean {
  const pa = footprint(a);
  const pb = footprint(b);
  const ua = boxAxis(a);
  const ub = boxAxis(b);
  for (const ax of [ua, { x: -ua.z, z: ua.x }, ub, { x: -ub.z, z: ub.x }]) {
    const proj = (pts: Ring) => pts.map((p) => p.x * ax.x + p.z * ax.z);
    const da = proj(pa);
    const db = proj(pb);
    if (Math.min(Math.max(...da), Math.max(...db)) - Math.max(Math.min(...da), Math.min(...db)) <= eps) return false;
  }
  return true;
}

/** Does the segment a → b pass through the inside of the footprint? Along an edge or ending on it only touches. */
export function segmentEntersBox(f: Furniture, a: P2, b: P2, eps = 1e-6): boolean {
  const p0 = toBoxLocal(f, a.x, a.z);
  const p1 = toBoxLocal(f, b.x, b.z);
  const hu = f.width / 2 - eps;
  const hv = f.depth / 2 - eps;
  if (hu <= 0 || hv <= 0) return false;
  let t0 = 0;
  let t1 = 1;
  const du = p1.u - p0.u;
  const dv = p1.v - p0.v;
  for (const [p, q] of [
    [-du, p0.u + hu],
    [du, hu - p0.u],
    [-dv, p0.v + hv],
    [dv, hv - p0.v],
  ]) {
    if (Math.abs(p) < 1e-15) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return (t1 - t0) * Math.hypot(b.x - a.x, b.z - a.z) > eps;
}

/**
 * A box's four sides (facing out; down to the floor, or to its bottom when it floats), its top, and when floating its
 * bottom, with the air volume it takes.
 */
function boxSurfaces(doc: RoomDoc, f: Furniture, floorCuts: readonly CutLine[]): { surfaces: ShapeSurface[]; volume: number } {
  const { bottom, top } = furnitureExtent(doc, f);
  const floating = floats(f);
  const ring = footprint(f);
  const surfaces: ShapeSurface[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const polygon = floating
      ? [
          { x: a.x, y: bottom, z: a.z },
          { x: b.x, y: bottom, z: b.z },
          { x: b.x, y: top, z: b.z },
          { x: a.x, y: top, z: a.z },
        ]
      : wallPolygon(doc, a, b, floorCuts, top);
    if (polygon.length < 3) continue;
    const area = polygonArea3(polygon);
    if (area < TINY) continue;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    surfaces.push({
      id: `${f.id}:s${i}`,
      kind: 'furniture',
      materialId: f.materialId,
      polygon,
      holes: [],
      normal: { x: -(b.z - a.z) / len, y: 0, z: (b.x - a.x) / len },
      area,
      boxOf: f.id,
    });
  }
  const area = Math.abs(ringArea(ring));
  if (area >= TINY) {
    surfaces.push({
      id: `${f.id}:top`,
      kind: 'furniture',
      materialId: f.materialId,
      polygon: ring.map((p) => ({ x: p.x, y: top, z: p.z })),
      holes: [],
      normal: { x: 0, y: 1, z: 0 },
      area,
      boxOf: f.id,
    });
  }
  if (floating) {
    if (area >= TINY) {
      surfaces.push({
        id: `${f.id}:bottom`,
        kind: 'furniture',
        materialId: f.materialId,
        polygon: ring.map((p) => ({ x: p.x, y: bottom, z: p.z })),
        holes: [],
        normal: { x: 0, y: -1, z: 0 },
        area,
        boxOf: f.id,
      });
    }
    return { surfaces, volume: area * f.height };
  }
  let floorIntegral = 0;
  for (const r of regions(doc.floor, [ring])) {
    for (const rr of r.rings) {
      const a = ringArea(rr);
      if (Math.abs(a) < TINY) continue;
      const c = ringCentroid(rr, a);
      floorIntegral += Math.abs(a) * panelY(r.leaf, 0, c.x, c.z);
    }
  }
  return { surfaces, volume: top * area - floorIntegral };
}

/**
 * Where a box rests on another, the lower top and the upper bottom touch with no air between them. A face wholly
 * inside the other is dropped and cut out of the other as a hole (both go when they are the same); faces that only
 * partly touch are kept. Mirrors the backend's RoomShape.HideContacts.
 */
function hideContacts(doc: RoomDoc, surfaces: ShapeSurface[]): void {
  const eps = 1e-6;
  const byId = new Map(surfaces.filter((s) => s.kind === 'furniture').map((s) => [s.id, s]));
  const drop = new Set<string>();
  const holes = new Map<string, Vec3[][]>();
  const hole = (id: string, ring: readonly Vec3[]) => holes.set(id, [...(holes.get(id) ?? []), [...ring]]);
  for (const lower of doc.furniture) {
    for (const upper of doc.furniture) {
      if (lower === upper || !floats(upper)) continue;
      const top = byId.get(`${lower.id}:top`);
      const bottom = byId.get(`${upper.id}:bottom`);
      if (!top || !bottom || Math.abs(top.polygon[0].y - bottom.polygon[0].y) > eps) continue;
      const bottomInside = bottom.polygon.every((p) => boxCovers(lower, p.x, p.z, eps));
      const topInside = top.polygon.every((p) => boxCovers(upper, p.x, p.z, eps));
      if (bottomInside && topInside) {
        drop.add(top.id);
        drop.add(bottom.id);
      } else if (bottomInside) {
        drop.add(bottom.id);
        hole(top.id, bottom.polygon);
      } else if (topInside) {
        drop.add(top.id);
        hole(bottom.id, top.polygon);
      }
    }
  }
  for (let i = surfaces.length - 1; i >= 0; i--) {
    const s = surfaces[i];
    if (drop.has(s.id)) {
      surfaces.splice(i, 1);
      continue;
    }
    const cut = holes.get(s.id);
    if (!cut) continue;
    const area = s.area - cut.reduce((sum, r) => sum + polygonArea3(r), 0);
    if (area < TINY) surfaces.splice(i, 1);
    else surfaces[i] = { ...s, holes: [...s.holes, ...cut], area };
  }
}

function ringCentroid(r: readonly P2[], signedArea: number): P2 {
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    const k = a.x * b.z - b.x * a.z;
    cx += (a.x + b.x) * k;
    cz += (a.z + b.z) * k;
  }
  return { x: cx / (6 * signedArea), z: cz / (6 * signedArea) };
}
