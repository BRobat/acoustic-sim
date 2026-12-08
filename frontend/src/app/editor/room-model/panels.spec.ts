import { ceilingY, floorY, leaves, roomShape } from './panel-layout';
import {
  canMergePanels,
  hingeEdgeIndex,
  mergePanels,
  moveSeam,
  panelEdges,
  parentSplit,
  prunePanels,
  setPanelHeight,
  setPanelMaterial,
  setPanelTilt,
  slicePanel,
  splitPanelAt,
} from './panels';
import { ok, rect, seqIds } from './room-test-utils';
import { roomToJson } from './serialize';
import { PanelSplit, RoomDoc, isRejection, isSplit } from './types';

const sliced = (doc: RoomDoc = rect(), id = 'ceiling') => ok(slicePanel(doc, id, seqIds('p')));

describe('floor and ceiling panels', () => {
  it('slices a panel across its longer side; the left half keeps the id', () => {
    const r = sliced();
    const split = r.doc.ceiling as PanelSplit;
    expect(r.splitId).toBe('p1');
    expect(r.newPanelId).toBe('p2');
    expect(split.cut).toEqual({ ax: 3, az: 0, bx: 3, bz: 4 });
    expect(split.left.id).toBe('ceiling');
    expect(leaves(r.doc.ceiling).map((l) => l.materialId)).toEqual(['mat-plaster', 'mat-plaster']);
    // Slicing alone changes no geometry and doesn't need schema v3 for planes, but the split does.
    expect(roomShape(r.doc).volume).toBeCloseTo(72, 9);
    expect(roomToJson(r.doc).schemaVersion).toBe(3);
  });

  it('splits at a clicked point on the grid, and rejects a cut at the edge', () => {
    const r = ok(splitPanelAt(rect(), 'floor', { x: 1.23, z: 2 }, seqIds('p')));
    expect((r.doc.floor as PanelSplit).cut.ax).toBe(1.2);
    expect(isRejection(splitPanelAt(rect(), 'floor', { x: 6, z: 2 }))).toBe(true);
    expect(isRejection(slicePanel(rect(), 'nope'))).toBe(true);
  });

  it('raises a panel, snapping, and drops a plane that is back at the default height', () => {
    const r = sliced();
    const up = ok(setPanelHeight(r.doc, r.newPanelId, 3.52));
    expect(ceilingY(up, 5, 2)).toBe(3.5);
    expect(ceilingY(up, 1, 2)).toBe(3);
    const back = ok(setPanelHeight(up, r.newPanelId, 3));
    expect(leaves(back.ceiling).every((l) => l.plane === undefined)).toBe(true);
    expect(setPanelHeight(up, r.newPanelId, 3.5)).toBe(up);
  });

  it('tilts a panel around one of its edges, keeping that edge in place', () => {
    const r = sliced();
    const edges = panelEdges(r.doc, 'ceiling'); // the left half, 0..3 × 0..4
    expect(edges.length).toBe(4);
    const cutEdge = edges.findIndex((e) => e.line.ax === 3 && e.line.bx === 3);
    expect(cutEdge).toBeGreaterThanOrEqual(0);
    const t = ok(setPanelTilt(r.doc, 'ceiling', cutEdge, 20));
    expect(ceilingY(t, 3, 2)).toBeCloseTo(3, 9);
    // The panel is on the left of the edge, so the far wall (x = 0) rises by 3·tan 20°.
    expect(ceilingY(t, 0, 2)).toBeCloseTo(3 + 3 * Math.tan((20 * Math.PI) / 180), 9);
    expect(hingeEdgeIndex(t, 'ceiling')).toBe(cutEdge);
    // Moving a tilted panel keeps its slope.
    const raised = ok(setPanelHeight(t, 'ceiling', 3.5));
    expect(ceilingY(raised, 0, 2) - ceilingY(raised, 3, 2)).toBeCloseTo(3 * Math.tan((20 * Math.PI) / 180), 9);
    // Zero tilt makes it flat again; past 60° is rejected.
    expect(ok(setPanelTilt(t, 'ceiling', cutEdge, 0)).ceiling).toEqual(r.doc.ceiling);
    expect(isRejection(setPanelTilt(t, 'ceiling', cutEdge, 61))).toBe(true);
    expect(isRejection(setPanelTilt(t, 'ceiling', 99, 10))).toBe(true);
  });

  it('moves a seam on the grid and keeps some panel on both sides', () => {
    const r = sliced(rect(), 'floor');
    const moved = ok(moveSeam(r.doc, r.splitId, -1.04)); // positive is towards the left (−x)
    expect((moved.floor as PanelSplit).cut).toEqual({ ax: 4, az: 0, bx: 4, bz: 4 });
    expect(moveSeam(r.doc, r.splitId, 0.01)).toBe(r.doc);
    expect(isRejection(moveSeam(r.doc, r.splitId, 3))).toBe(true);
    expect(isRejection(moveSeam(r.doc, 'nope', 1))).toBe(true);
  });

  it('merges two panels back into the left one', () => {
    const r = sliced();
    const changed = ok(setPanelHeight(r.doc, r.newPanelId, 4));
    expect(parentSplit(changed, r.newPanelId)?.id).toBe(r.splitId);
    expect(canMergePanels(changed, r.splitId)).toBe(true);
    const m = ok(mergePanels(changed, r.splitId));
    expect(m.panelId).toBe('ceiling');
    expect(m.doc.ceiling).toEqual(rect().ceiling);
    // A split whose side is split again can't be merged in one go.
    const again = ok(slicePanel(r.doc, r.newPanelId, seqIds('q')));
    expect(canMergePanels(again.doc, r.splitId)).toBe(false);
    expect(isRejection(mergePanels(again.doc, r.splitId))).toBe(true);
  });

  it('sets a panel material and ignores walls', () => {
    const r = sliced(rect(), 'floor');
    const doc = setPanelMaterial(r.doc, r.newPanelId, 'mat-carpet')!;
    expect(leaves(doc.floor).map((l) => l.materialId)).toEqual(['mat-parquet', 'mat-carpet']);
    expect(setPanelMaterial(doc, r.newPanelId, 'mat-carpet')).toBe(doc);
    expect(setPanelMaterial(doc, 'w1', 'mat-carpet')).toBeNull();
  });

  it('prunes a cut left outside the room after a wall moves', () => {
    const r = sliced(rect(), 'floor'); // cut at x = 3
    const up = ok(setPanelHeight(r.doc, r.newPanelId, 0.5));
    expect(prunePanels(up)).toBe(up);
    // Pull the right wall (x = 6) in to x = 2: the raised half is gone.
    const moved: RoomDoc = { ...up, vertices: up.vertices.map((v) => (v.x === 6 ? { ...v, x: 2 } : v)) };
    const pruned = prunePanels(moved);
    expect(isSplit(pruned.floor)).toBe(false);
    expect(pruned.floor.id).toBe('floor');
    expect(floorY(pruned, 1, 2)).toBe(0);
  });
});
