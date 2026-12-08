/**
 * Editing floor and ceiling panels, the way walls are edited: slice a panel in two, move it up or
 * down, tilt it around one of its edges, move the seam between two panels, merge them again.
 * Pure functions on the document; each returns a new document or a Rejection.
 */
import { P2, bounds } from './geometry';
import { EPS, clean, snap } from './grid';
import { cutLength, cutSide, leafRegion, leaves, nodes, planRings, planeAt, regionArea, regions } from './panel-layout';
import { CutLine, IdFactory, PanelLeaf, PanelNode, PanelSplit, Plane, Rejection, RoomDoc, defaultIdFactory, isSplit, reject } from './types';

export const MAX_TILT_DEG = 60;

type Tree = 'floor' | 'ceiling';

function treeOf(doc: RoomDoc, id: string): Tree | null {
  if (nodes(doc.floor).some((n) => n.id === id)) return 'floor';
  if (nodes(doc.ceiling).some((n) => n.id === id)) return 'ceiling';
  return null;
}

/** Replaces the node with `id` in a tree (returns the same tree when nothing changed). */
function replaceNode(root: PanelNode, id: string, f: (n: PanelNode) => PanelNode): PanelNode {
  if (root.id === id) return f(root);
  if (!isSplit(root)) return root;
  const left = replaceNode(root.left, id, f);
  const right = replaceNode(root.right, id, f);
  return left === root.left && right === root.right ? root : { ...root, left, right };
}

function withTree(doc: RoomDoc, tree: Tree, root: PanelNode): RoomDoc {
  return root === doc[tree] ? doc : { ...doc, [tree]: root };
}

function findLeaf(doc: RoomDoc, id: string): { leaf: PanelLeaf; tree: Tree } | null {
  for (const tree of ['floor', 'ceiling'] as const) {
    const leaf = leaves(doc[tree]).find((l) => l.id === id);
    if (leaf) return { leaf, tree };
  }
  return null;
}

/** The default height of a panel without its own plane. */
function defaultY(doc: RoomDoc, tree: Tree): number {
  return tree === 'floor' ? 0 : doc.height;
}

/** A panel's height at a point (its plane, or the default). */
export function leafHeightAt(doc: RoomDoc, leafId: string, p: P2): number | null {
  const found = findLeaf(doc, leafId);
  if (!found) return null;
  return found.leaf.plane ? planeAt(found.leaf.plane, p.x, p.z) : defaultY(doc, found.tree);
}

// ── slicing ──────────────────────────────────────────────────────────────────────────────────────

export type CutAxis = 'x' | 'z';

export interface PanelSliceResult {
  readonly doc: RoomDoc;
  /** The id of the new panel (the part right of the cut); the left part keeps the original id. */
  readonly newPanelId: string;
  readonly splitId: string;
}

/**
 * A cut line through the whole room at constant x (`axis = 'x'`) or constant z, at grid value `at`.
 * Its left side is the low side (x < at, or z > at, since left of a → b), and it spans the room's bounds.
 */
export function axisCut(doc: RoomDoc, axis: CutAxis, at: number): CutLine {
  const b = bounds(doc.vertices);
  return axis === 'x'
    ? { ax: at, az: clean(b.minZ), bx: at, bz: clean(b.maxZ) }
    : { ax: clean(b.minX), az: at, bx: clean(b.maxX), bz: at };
}

/** The region of a leaf: its bounds in plan and its area. */
function leafBounds(doc: RoomDoc, leafId: string): { minX: number; maxX: number; minZ: number; maxZ: number; area: number } | null {
  const r = leafRegion(doc, leafId);
  if (!r || !r.rings.length) return null;
  const pts = r.rings[0];
  return {
    minX: Math.min(...pts.map((p) => p.x)),
    maxX: Math.max(...pts.map((p) => p.x)),
    minZ: Math.min(...pts.map((p) => p.z)),
    maxZ: Math.max(...pts.map((p) => p.z)),
    area: regionArea(r.rings),
  };
}

/** Which way a panel is sliced by default: across its longer side. */
export function defaultCutAxis(doc: RoomDoc, leafId: string): CutAxis {
  const b = leafBounds(doc, leafId);
  return !b || b.maxX - b.minX >= b.maxZ - b.minZ ? 'x' : 'z';
}

/** Splits the panel along `cut`. Both parts must have some area. */
export function slicePanelAlong(
  doc: RoomDoc,
  leafId: string,
  cut: CutLine,
  newId: IdFactory = defaultIdFactory,
): PanelSliceResult | Rejection {
  const found = findLeaf(doc, leafId);
  if (!found) return reject('Panel not found');
  if (cutLength(cut) < EPS) return reject('The cut needs two different points');
  const region = leafRegion(doc, leafId)!;
  const step = doc.snapStep;
  const left = regionArea(region.rings.map((r) => clipTo(r, cut, true)).filter((r) => r.length >= 3));
  const right = regionArea(region.rings.map((r) => clipTo(r, cut, false)).filter((r) => r.length >= 3));
  if (left < step * step - EPS || right < step * step - EPS) return reject('The cut must leave some panel on both sides');

  const splitId = newId();
  const newPanelId = newId();
  const second: PanelLeaf = { ...found.leaf, id: newPanelId };
  const split: PanelSplit = { id: splitId, cut, left: found.leaf, right: second };
  const root = replaceNode(doc[found.tree], leafId, () => split);
  return { doc: withTree(doc, found.tree, root), newPanelId, splitId };
}

function clipTo(r: readonly P2[], c: CutLine, keepLeft: boolean): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    const sp = (keepLeft ? 1 : -1) * cutSide(c, p.x, p.z);
    const sq = (keepLeft ? 1 : -1) * cutSide(c, q.x, q.z);
    if (sp >= 0) out.push(p);
    if (sp >= 0 !== sq >= 0) {
      const t = sp / (sp - sq);
      out.push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t });
    }
  }
  return out;
}

/** Slices a panel in the middle of its longer side, on the grid (the "Slice" button and the S key). */
export function slicePanel(doc: RoomDoc, leafId: string, newId: IdFactory = defaultIdFactory): PanelSliceResult | Rejection {
  const b = leafBounds(doc, leafId);
  if (!b) return reject('Panel not found');
  const axis = defaultCutAxis(doc, leafId);
  const [lo, hi] = axis === 'x' ? [b.minX, b.maxX] : [b.minZ, b.maxZ];
  const step = doc.snapStep;
  if (hi - lo < 2 * step - EPS) return reject('The panel is too small to slice');
  const mid = clean(Math.floor((lo + hi) / 2 / step + 1e-6) * step);
  const at = Math.min(Math.max(mid, snap(lo + step, step)), snap(hi - step, step));
  return slicePanelAlong(doc, leafId, axisCut(doc, axis, at), newId);
}

/** Slices a panel through a point (snapped), across its longer side (Alt+click on the selected panel). */
export function splitPanelAt(doc: RoomDoc, leafId: string, p: P2, newId: IdFactory = defaultIdFactory): PanelSliceResult | Rejection {
  const axis = defaultCutAxis(doc, leafId);
  return slicePanelAlong(doc, leafId, axisCut(doc, axis, snap(axis === 'x' ? p.x : p.z, doc.snapStep)), newId);
}

// ── height and tilt ──────────────────────────────────────────────────────────────────────────────

/**
 * Moves a panel to height `y` (snapped). For a tilted panel `y` is the height of its hinge edge,
 * so the whole panel moves up or down and keeps its slope.
 */
export function setPanelHeight(doc: RoomDoc, leafId: string, y: number): RoomDoc | Rejection {
  if (!Number.isFinite(y)) return reject('Height must be a number');
  const found = findLeaf(doc, leafId);
  if (!found) return reject('Panel not found');
  const value = snap(y, doc.snapStep);
  if (Math.abs(value) > 50) return reject('Height must be between −50 and 50 m');
  const plane: Plane = found.leaf.plane ? { ...found.leaf.plane, y: value } : { y: value, tiltDeg: 0 };
  if (found.leaf.plane?.y === value) return doc;
  return withTree(doc, found.tree, replaceNode(doc[found.tree], leafId, (n) => ({ ...(n as PanelLeaf), plane: simplifyPlane(doc, found.tree, plane) })));
}

/** A flat plane at the default height is the same as no plane: drop it so plain rooms stay v1/v2. */
function simplifyPlane(doc: RoomDoc, tree: Tree, plane: Plane): Plane | undefined {
  const flat = !plane.hinge || plane.tiltDeg === 0;
  return flat && Math.abs(plane.y - defaultY(doc, tree)) < EPS ? undefined : flat ? { y: plane.y, tiltDeg: 0 } : plane;
}

/** An edge of a panel that it can be tilted around: a piece of wall or of a cut, oriented so the panel is on its left. */
export interface PanelEdge {
  readonly line: CutLine;
  readonly length: number;
}

/** The edges of a panel's outline (longest straight pieces), each oriented with the panel on its left. */
export function panelEdges(doc: RoomDoc, leafId: string): PanelEdge[] {
  const r = leafRegion(doc, leafId);
  if (!r || !r.rings.length) return [];
  const ring = r.rings[0];
  const edges: PanelEdge[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < EPS) continue;
    const line = { ax: clean(a.x), az: clean(a.z), bx: clean(b.x), bz: clean(b.z) };
    const last = edges[edges.length - 1];
    // Merge with the previous edge when it continues straight on (b on its line, same direction).
    const sameWay = last && (last.line.bx - last.line.ax) * (b.x - a.x) + (last.line.bz - last.line.az) * (b.z - a.z) > 0;
    if (last && sameWay && Math.abs(cutSide(last.line, b.x, b.z)) < EPS * last.length) {
      const merged = { ...last.line, bx: line.bx, bz: line.bz };
      edges[edges.length - 1] = { line: merged, length: cutLength(merged) };
      continue;
    }
    edges.push({ line, length });
  }
  // The outline runs counter-clockwise, so the panel is already on the left of every edge.
  return edges.filter((e) => e.length > doc.snapStep / 2);
}

/** The panel's current hinge edge index in `panelEdges`, or −1 for a flat panel or a hinge that is not an edge. */
export function hingeEdgeIndex(doc: RoomDoc, leafId: string): number {
  const found = findLeaf(doc, leafId);
  const h = found?.leaf.plane?.hinge;
  if (!h) return -1;
  return panelEdges(doc, leafId).findIndex(
    (e) => Math.abs(cutSide(e.line, h.ax, h.az)) < EPS * e.length && Math.abs(cutSide(e.line, h.bx, h.bz)) < EPS * e.length,
  );
}

/**
 * Tilts a panel by `tiltDeg` around edge `edgeIndex` of `panelEdges`. That edge stays where it is;
 * a positive angle lifts the rest of the panel, a negative one lowers it. 0 makes it flat again at the
 * hinge's height. At most ±60°.
 */
export function setPanelTilt(doc: RoomDoc, leafId: string, edgeIndex: number, tiltDeg: number): RoomDoc | Rejection {
  if (!Number.isFinite(tiltDeg)) return reject('Angle must be a number');
  if (Math.abs(tiltDeg) > MAX_TILT_DEG + EPS) return reject(`A panel may tilt at most ${MAX_TILT_DEG}°`);
  const found = findLeaf(doc, leafId);
  if (!found) return reject('Panel not found');
  const edge = panelEdges(doc, leafId)[edgeIndex];
  if (!edge) return reject('Pick an edge to tilt around');
  const mid = { x: (edge.line.ax + edge.line.bx) / 2, z: (edge.line.az + edge.line.bz) / 2 };
  const y = found.leaf.plane ? planeAt(found.leaf.plane, mid.x, mid.z) : defaultY(doc, found.tree);
  const deg = Math.round(tiltDeg * 10) / 10;
  const plane: Plane = deg === 0 ? { y: snap(y, doc.snapStep), tiltDeg: 0 } : { y: clean(y), hinge: edge.line, tiltDeg: deg };
  return withTree(doc, found.tree, replaceNode(doc[found.tree], leafId, (n) => ({ ...(n as PanelLeaf), plane: simplifyPlane(doc, found.tree, plane) })));
}

// ── seams ────────────────────────────────────────────────────────────────────────────────────────

/** Moves the cut of split `splitId` along its normal by `d` metres (snapped; positive towards its left). */
export function moveSeam(doc: RoomDoc, splitId: string, d: number): RoomDoc | Rejection {
  const tree = treeOf(doc, splitId);
  if (!tree) return reject('Seam not found');
  const split = nodes(doc[tree]).find((n) => n.id === splitId);
  if (!split || !isSplit(split)) return reject('Seam not found');
  const c = split.cut;
  const len = cutLength(c);
  const nx = -(c.bz - c.az) / len;
  const nz = (c.bx - c.ax) / len;
  const step = doc.snapStep;
  // Both points move by whole grid steps, so the cut stays on the grid at any angle.
  const dx = snap(d * nx, step);
  const dz = snap(d * nz, step);
  if (dx === 0 && dz === 0) return doc;
  const cut = { ax: clean(c.ax + dx), az: clean(c.az + dz), bx: clean(c.bx + dx), bz: clean(c.bz + dz) };
  const root = replaceNode(doc[tree], splitId, (n) => ({ ...(n as PanelSplit), cut }));
  const next = withTree(doc, tree, root);
  // Both sides must still have some panel.
  const rings = planRings(next);
  const moved = nodes(next[tree]).find((n) => n.id === splitId) as PanelSplit;
  const area = (n: PanelNode) =>
    regions(next[tree], rings)
      .filter((r) => leaves(n).includes(r.leaf))
      .reduce((s, r) => s + regionArea(r.rings), 0);
  if (area(moved.left) < step * step - EPS || area(moved.right) < step * step - EPS) {
    return reject('The seam must leave some panel on both sides');
  }
  return next;
}

/** True when the split's two sides are single panels that can be merged back into one. */
export function canMergePanels(doc: RoomDoc, splitId: string): boolean {
  const tree = treeOf(doc, splitId);
  const split = tree ? nodes(doc[tree]).find((n) => n.id === splitId) : undefined;
  return !!split && isSplit(split) && !isSplit(split.left) && !isSplit(split.right);
}

/** Merges the two panels of a split: the left one (and its id, material and plane) covers both. */
export function mergePanels(doc: RoomDoc, splitId: string): { doc: RoomDoc; panelId: string } | Rejection {
  if (!canMergePanels(doc, splitId)) return reject('Only two single panels can be merged');
  const tree = treeOf(doc, splitId)!;
  const split = nodes(doc[tree]).find((n) => n.id === splitId) as PanelSplit;
  return { doc: withTree(doc, tree, replaceNode(doc[tree], splitId, () => split.left)), panelId: split.left.id };
}

/** Sets a floor or ceiling panel's material. Returns null when `leafId` is not a panel. */
export function setPanelMaterial(doc: RoomDoc, leafId: string, materialId: string): RoomDoc | null {
  const found = findLeaf(doc, leafId);
  if (!found) return null;
  if (found.leaf.materialId === materialId) return doc;
  return withTree(doc, found.tree, replaceNode(doc[found.tree], leafId, (n) => ({ ...(n as PanelLeaf), materialId })));
}

/** The split whose cut separates this panel from a neighbour (its parent), or null for an unsliced floor/ceiling. */
export function parentSplit(doc: RoomDoc, leafId: string): PanelSplit | null {
  for (const tree of ['floor', 'ceiling'] as const) {
    const parent = nodes(doc[tree]).find((n) => isSplit(n) && (n.left.id === leafId || n.right.id === leafId));
    if (parent) return parent as PanelSplit;
  }
  return null;
}

/**
 * Removes cuts that no longer divide anything (after walls moved): a split with a side of no area is
 * replaced by its other side. Returns `doc` itself when nothing changed.
 */
export function prunePanels(doc: RoomDoc): RoomDoc {
  let next = doc;
  for (const tree of ['floor', 'ceiling'] as const) {
    const rings = planRings(next);
    const areas = new Map(regions(next[tree], rings).map((r) => [r.leaf, regionArea(r.rings)]));
    const prune = (n: PanelNode): PanelNode => {
      if (!isSplit(n)) return n;
      const left = prune(n.left);
      const right = prune(n.right);
      const area = (m: PanelNode) => leaves(m).reduce((s, l) => s + (areas.get(l) ?? 0), 0);
      if (area(n.left) < EPS) return right;
      if (area(n.right) < EPS) return left;
      return left === n.left && right === n.right ? n : { ...n, left, right };
    };
    const root = prune(next[tree]);
    if (root !== next[tree]) next = withTree(next, tree, root);
  }
  return next;
}
