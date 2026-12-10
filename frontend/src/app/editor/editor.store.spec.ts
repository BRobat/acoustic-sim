import { TestBed } from '@angular/core/testing';
import { EditorStore, HISTORY_LIMIT } from './editor.store';
import { beginWallDrag, ceilingY, isSplit, leaves, moveWall, setHeight, setSurfaceMaterial } from './room-model';
import { ok, poly } from './room-model/room-test-utils';

describe('EditorStore', () => {
  let store: EditorStore;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    store = TestBed.inject(EditorStore);
  });

  const wallId = (i: number) => store.room().walls[i].id;

  it('starts dirty (never saved) with empty history', () => {
    expect(store.dirty()).toBe(true);
    expect(store.canUndo()).toBe(false);
  });

  it('apply pushes one snapshot; undo/redo restore documents by reference', () => {
    const d0 = store.room();
    store.apply((d) => setHeight(d, 4));
    const d1 = store.room();
    expect(d1.height).toBe(4);
    store.undo();
    expect(store.room()).toBe(d0);
    store.redo();
    expect(store.room()).toBe(d1);
  });

  it('a no-op action does not push a snapshot', () => {
    store.apply((d) => setHeight(d, 3));
    expect(store.canUndo()).toBe(false);
  });

  it('a rejected action changes nothing', () => {
    const d0 = store.room();
    expect(store.apply((d) => setSurfaceMaterial(d, 'missing', 'x'))).toBe(false);
    expect(store.room()).toBe(d0);
    expect(store.canUndo()).toBe(false);
  });

  it('a new action clears redo', () => {
    store.apply((d) => setHeight(d, 4));
    store.undo();
    expect(store.canRedo()).toBe(true);
    store.apply((d) => setHeight(d, 5));
    expect(store.canRedo()).toBe(false);
  });

  it('a drag pushes exactly one snapshot no matter how many previews', () => {
    const d0 = store.room();
    const id = wallId(2);
    store.beginGesture();
    for (const d of [0.1, 0.5, 1, 1.5]) store.preview(moveWall(d0, id, d).doc);
    expect(store.past().length).toBe(0);
    store.endGesture();
    expect(store.past()).toEqual([d0]);
    store.undo();
    expect(store.room()).toBe(d0);
  });

  it('a gesture that ends where it started pushes nothing', () => {
    store.beginGesture();
    store.preview(moveWall(store.room(), wallId(0), 1).doc);
    store.cancelGesture();
    expect(store.canUndo()).toBe(false);
  });

  it(`history is capped at ${HISTORY_LIMIT} entries`, () => {
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) store.apply((d) => setHeight(d, 3 + ((i % 2) + 1) * 0.1));
    expect(store.past().length).toBe(HISTORY_LIMIT);
  });

  it('selection is not part of history but is dropped when its element disappears', () => {
    store.select({ kind: 'wall', id: wallId(2) });
    store.sliceSelectedWall();
    const second = store.selection();
    expect(second?.kind).toBe('wall');
    expect(second?.id).not.toBe(wallId(2));
    expect(store.room().walls.length).toBe(5);
    store.undo();
    expect(store.room().walls.length).toBe(4);
    expect(store.selection()).toBeNull();
  });

  it('places objects and deletes the selected one', () => {
    store.placement.set('receiver');
    store.placeObject('receiver', 2, 2);
    expect(store.placement()).toBeNull();
    expect(store.room().receivers.length).toBe(2);
    expect(store.selection()?.kind).toBe('receiver');
    store.deleteSelectedObject();
    expect(store.room().receivers.length).toBe(1);
    expect(store.selection()).toBeNull();
  });

  it('selects boxes with Shift+click, copies them and pastes them under the pointer in one undo step', () => {
    store.placeObject('furniture', 2, 1);
    const a = store.selection()!.id;
    store.placeObject('furniture', 2, 3);
    const b = store.selection()!.id;
    store.toggleFurniture(a);
    expect(store.selectedFurniture()).toEqual([b, a]);
    expect(store.selection()?.id).toBe(a);

    expect(store.copySelection()).toBe(true);
    store.setPasteTarget({ x: 4, z: 2 });
    const before = store.room();
    store.paste();
    expect(store.room().furniture.length).toBe(4);
    const pasted = store.selectedFurniture();
    expect(pasted.length).toBe(2);
    expect(pasted).not.toContain(a);
    const xs = store.room().furniture.filter((f) => pasted.includes(f.id)).map((f) => f.x);
    expect(xs).toEqual([4, 4]);

    store.rotateSelectedFurniture(90);
    store.deleteSelectedObject();
    expect(store.room().furniture.length).toBe(2);
    store.undo();
    store.undo();
    store.undo();
    expect(store.room()).toBe(before);

    store.toggleFurniture(a); // a group of one is a plain selection
    store.select({ kind: 'furniture', id: a, ids: [a, b] });
    store.cutSelection();
    expect(store.room().furniture.length).toBe(0);
    expect(store.selection()).toBeNull();
    store.setPasteTarget(null);
    store.paste(); // back where they were copied from
    expect(store.room().furniture.map((f) => [f.x, f.z])).toEqual([
      [2, 1],
      [2, 3],
    ]);
  });

  it('places a box and a receiver on top of a box', () => {
    store.placeObject('furniture', 3, 2);
    store.placeObject('furniture', 3, 2, 0.75);
    expect(store.room().furniture[1].elevation).toBeCloseTo(0.75, 9);
    store.placeObject('receiver', 3, 2);
    expect(store.room().receivers[1].position.y).toBeCloseTo(1.5 + 1.2, 9);
  });

  it('flags issues for objects left outside the room', () => {
    store.apply((d) => ({ ...d, receivers: [{ ...d.receivers[0], position: { x: 9, y: 1, z: 1 } }] }));
    expect(store.issueIds().has(store.room().receivers[0].id)).toBe(true);
  });

  it('ending a drag cancels back-to-back walls (spec §3.9); one undo restores the notch', () => {
    // A notch hanging from the top wall: neck x 4–5 (w4 and w10), head 3 × 2 m.
    const notch = poly([
      [0, 0], [10, 0], [10, 8], [5, 8], [5, 6], [6, 6], [6, 4], [3, 4], [3, 6], [4, 6], [4, 8], [0, 8],
    ]);
    store.reset(notch);
    store.select({ kind: 'wall', id: 'w4' });
    store.beginGesture();
    const start = ok(beginWallDrag(notch, 'w10'));
    store.preview(moveWall(start.doc, 'w10', 1).doc);
    store.endGesture();
    expect(store.room().holes.length).toBe(1);
    expect(store.room().walls.length).toBe(5);
    expect(store.selection()).toBeNull(); // w4 was cancelled
    store.undo();
    expect(store.room()).toBe(notch);
  });

  it('merges the selected wall with a neighbour and selects the survivor', () => {
    store.select({ kind: 'wall', id: wallId(1) });
    const kept = wallId(0); // the 6 m wall beats the 4 m one
    store.mergeSelectedWall('previous');
    expect(store.room().walls.length).toBe(3);
    expect(store.selection()).toEqual({ kind: 'wall', id: kept });
  });

  it('slices, raises, tilts and merges ceiling panels, one undo step each', () => {
    const ceilingId = leaves(store.room().ceiling)[0].id;
    store.select({ kind: 'ceiling', id: ceilingId });
    store.sliceSelectedPanel();
    const slicedDoc = store.room();
    expect(isSplit(slicedDoc.ceiling)).toBe(true);
    const right = store.selection()!;
    expect(right.kind).toBe('ceiling');
    expect(right.id).not.toBe(ceilingId);

    store.setSelectedPanelHeight(4);
    expect(ceilingY(store.room(), 5, 2)).toBe(4);
    store.setSelectedPanelTilt(0, 10);
    expect(leaves(store.room().ceiling)[1].plane?.tiltDeg).toBe(10);

    store.mergeSelectedPanel();
    expect(isSplit(store.room().ceiling)).toBe(false);
    expect(store.selection()).toEqual({ kind: 'ceiling', id: ceilingId });

    store.undo(); // merge
    store.undo(); // tilt
    store.undo(); // height
    expect(store.room()).toBe(slicedDoc);
    store.undo(); // slice
    expect(isSplit(store.room().ceiling)).toBe(false);
  });

  it('keeps a seam selected while it exists and drops it once merged away', () => {
    const floorId = leaves(store.room().floor)[0].id;
    store.select({ kind: 'floor', id: floorId });
    store.sliceSelectedPanel();
    const seam = store.room().floor.id;
    store.select({ kind: 'seam', id: seam });
    store.select({ kind: 'floor', id: floorId });
    store.mergeSelectedPanel();
    store.select({ kind: 'seam', id: seam });
    store.undo();
    store.redo();
    expect(store.selection()).toBeNull();
  });
});
