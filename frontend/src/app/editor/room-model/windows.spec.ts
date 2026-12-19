import { BUILT_IN } from '../../core/api/built-in-materials';
import { ok, rect, seqIds } from './room-test-utils';
import { roomShape } from './panel-layout';
import { addWindow, deleteWindow, findWindow, updateWindow } from './windows';
import { roomFromJson, roomToJson } from './serialize';
import { isRejection } from './types';
import { mergeWall } from './corners';
import { sliceWall } from './slice';
import { validate } from './validate';

describe('wall windows', () => {
  const room = ok(addWindow(rect(), 'w1', 'glass'));
  it('replaces wall area, preserves air volume and uses the glass material', () => {
    const shape = roomShape(room);
    expect(shape.volume).toBeCloseTo(72);
    const wall = shape.surfaces.find(s => s.id === 'w1')!;
    const window = shape.surfaces.find(s => s.id === 'glass')!;
    expect(wall.area).toBeCloseTo(16.2);
    expect(window.area).toBeCloseTo(1.8);
    expect(window.materialId).toBe(BUILT_IN.glass);
    expect(wall.holes).toEqual([window.polygon]);
    expect(window.normal).toEqual(wall.normal);
    expect(validate(room)).toEqual([]);
  });

  it('round trips the window parameters and restores the original schema after deletion', () => {
    const edited = ok(updateWindow(room, 'glass', { panes: 3, width: 2, offset: -.5, sill: .8 }));
    const dto = roomToJson(edited);
    expect(dto.schemaVersion).toBe(5);
    expect(roomFromJson(dto).walls).toEqual(edited.walls);
    expect(roomToJson(ok(deleteWindow(edited, 'glass')))).toEqual(roomToJson(rect()));
  });

  it('places consecutive windows apart and prevents collisions and invalid glazing', () => {
    const two = ok(addWindow(room, 'w1', 'second'));
    expect(validate(two)).toEqual([]);
    for (const patch of [{ offset: 0 }, { sill: 2 }, { panes: 1.5 }, { offset: 3 }, { height: .1 }])
      expect(isRejection(updateWindow(two, 'second', patch))).toBe(true);
  });

  it('keeps the window in place across a split, and prevents splitting through glass', () => {
    expect(isRejection(sliceWall(room, 'w1', seqIds()))).toBe(true);
    const edited = ok(updateWindow(room, 'glass', { offset: 1.5 }));
    const split = ok(sliceWall(edited, 'w1', seqIds()));
    expect(findWindow(split.doc, 'glass')?.wall.id).toBe(split.newWallId);
    expect(findWindow(split.doc, 'glass')?.item.offset).toBeCloseTo(0);
    expect(validate(split.doc)).toEqual([]);
    const merged = ok(mergeWall(split.doc, split.newWallId, 'previous'));
    expect(findWindow(merged.doc, 'glass')?.item.offset).toBeCloseTo(1.5);
  });

  it('fits a second window into the remaining width on a short wall', () => {
    const first = ok(addWindow(rect(), 'w2', 'one'));
    const second = ok(addWindow(first, 'w2', 'two'));
    expect(findWindow(second, 'two')!.item.width).toBeCloseTo(1.15);
    expect(validate(second)).toEqual([]);
  });

  it('follows translated and angled walls, and takes the highest floor across a step', () => {
    const moved = { ...room, vertices: room.vertices.map(v => ({ ...v, z: v.z + v.x / 2 + 1 })),
      floor: { id: 'step', cut: { ax: 3, az: 0, bx: 3, bz: 8 },
        left: { id: 'low', materialId: 'm' }, right: { id: 'high', materialId: 'm', plane: { y: .4, tiltDeg: 0 } } } };
    const window = roomShape(moved).surfaces.find(s => s.id === 'glass')!;
    expect(window.polygon[0].y).toBeCloseTo(1.3);
    for (const p of window.polygon) expect(p.z).toBeCloseTo(1 + p.x / 2);
  });
});
