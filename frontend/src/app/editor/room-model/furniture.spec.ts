import { FURNITURE_MODELS, furnitureModel } from './catalogue';
import {
  addFurniture,
  copyFurniture,
  deleteFurniture,
  deleteFurnitureGroup,
  fitFurniture,
  furnitureFits,
  moveFurniture,
  moveFurnitureGroup,
  pasteFurniture,
  rotateFurniture,
  rotateFurnitureGroup,
  setFurnitureMaterial,
  updateFurniture,
} from './furniture';
import {
  boxContaining,
  clearance,
  containsPoint,
  footprintsOverlap,
  furnitureExtent,
  panelsStaircased,
  roomShape,
  solidIntervals,
  standingY,
} from './panel-layout';
import { setSurfaceMaterial } from './room-props';
import { ok, rect, seqIds } from './room-test-utils';
import { roomFromJson, roomToJson } from './serialize';
import { Furniture, RoomDoc } from './types';
import { validate } from './validate';

// Mirrors backend FurnitureShapeTests and FurnitureValidationTests: 6 × 4 m rooms, 3 m high.

const box = (id: string, x: number, z: number, w = 1, d = 0.6, h = 0.75, yawDeg = 0, elevation = 0): Furniture => ({
  id,
  name: `Box ${id}`,
  materialId: 'mat-carpet',
  x,
  z,
  width: w,
  depth: d,
  height: h,
  yawDeg,
  ...(elevation ? { elevation } : {}),
});
const withBoxes = (doc: RoomDoc, ...boxes: Furniture[]): RoomDoc => ({ ...doc, furniture: [...doc.furniture, ...boxes] });
const codes = (doc: RoomDoc) => validate(doc).map((i) => i.code);

describe('furniture shape', () => {
  it('adds four outward sides and a top after the room surfaces', () => {
    const shape = roomShape(withBoxes(rect(), box('b', 4, 2)));
    expect(shape.surfaces.map((s) => s.id).slice(-5)).toEqual(['b:s0', 'b:s1', 'b:s2', 'b:s3', 'b:top']);
    const sides = shape.surfaces.filter((s) => s.kind === 'furniture' && s.id !== 'b:top');
    for (const s of sides) {
      const mid = s.polygon.reduce((a, p) => ({ x: a.x + p.x / s.polygon.length, z: a.z + p.z / s.polygon.length }), { x: 0, z: 0 });
      expect((mid.x - 4) * s.normal.x + (mid.z - 2) * s.normal.z).toBeGreaterThan(0);
      expect(Math.max(...s.polygon.map((p) => p.y))).toBeCloseTo(0.75, 9);
    }
    expect(sides.reduce((a, s) => a + s.area, 0)).toBeCloseTo(2 * 1.6 * 0.75, 9);
    const top = shape.surfaces.find((s) => s.id === 'b:top')!;
    expect(top.normal).toEqual({ x: 0, y: 1, z: 0 });
    expect(top.area).toBeCloseTo(0.6, 9);
    expect(shape.volume).toBeCloseTo(72 - 0.45, 9);
    expect([shape.minY, shape.maxY]).toEqual([0, 3]);
  });

  it('stands a box across a floor step on the higher side', () => {
    const doc: RoomDoc = withBoxes(
      {
        ...rect(),
        floor: {
          id: 'fs',
          cut: { ax: 3, az: 0, bx: 3, bz: 4 },
          left: { id: 'fL', materialId: 'mat-carpet' },
          right: { id: 'fR', materialId: 'mat-carpet', plane: { y: 0.5, tiltDeg: 0 } },
        },
      },
      box('b', 3, 2, 2, 1, 1),
    );
    expect(furnitureExtent(doc, doc.furniture[0])).toEqual({ base: 0.5, bottom: 0.5, top: 1.5 });
    const shape = roomShape(doc);
    const west = shape.surfaces.find((s) => s.id === 'b:s0')!;
    expect(west.area).toBeCloseTo(1.5, 9);
    expect(west.normal).toEqual({ x: -1, y: 0, z: 0 });
    expect(shape.volume).toBeCloseTo(72 - 6 - 2.5, 9);
  });

  it('keeps points inside a box out of the air and counts its faces for clearance', () => {
    const doc = withBoxes(rect(), box('b', 4, 2));
    expect(containsPoint(doc, { x: 4, y: 0.5, z: 2 })).toBe(false);
    expect(containsPoint(doc, { x: 4, y: 1, z: 2 })).toBe(true);
    expect(standingY(doc, 4, 2)).toBeCloseTo(0.75, 9);
    expect(clearance(roomShape(doc), { x: 4, y: 1, z: 2 })).toBeCloseTo(0.25, 9);
  });

  it('marks a turned box as staircased and tells touching from overlapping', () => {
    expect(panelsStaircased(withBoxes(rect(), box('b', 3, 2, 1, 1, 1, 30)))).toBe(true);
    expect(panelsStaircased(withBoxes(rect(), box('b', 3, 2, 1, 1, 1, 90)))).toBe(false);
    expect(footprintsOverlap(box('a', 1, 1, 1, 1), box('b', 2, 1, 1, 1))).toBe(false);
    expect(footprintsOverlap(box('a', 1, 1, 1, 1), box('b', 1.9, 1, 1, 1))).toBe(true);
    expect(footprintsOverlap(box('a', 1, 1, 1, 1), box('b', 1.6, 1.6, 1, 1, 1, 45))).toBe(true);
  });
});

describe('stacked and floating boxes', () => {
  it('gives a floating box plain sides and a bottom face, with air underneath', () => {
    const doc = withBoxes(rect(), box('t', 4, 2, 1, 0.6, 0.05, 0, 0.7));
    const shape = roomShape(doc);
    const faces = shape.surfaces.filter((s) => s.boxOf === 't');
    expect(faces.map((s) => s.id)).toEqual(['t:s0', 't:s1', 't:s2', 't:s3', 't:top', 't:bottom']);
    const bottom = faces.find((s) => s.id === 't:bottom')!;
    expect(bottom.normal).toEqual({ x: 0, y: -1, z: 0 });
    expect(bottom.area).toBeCloseTo(0.6, 9);
    expect(bottom.polygon.every((p) => Math.abs(p.y - 0.7) < 1e-9)).toBe(true);
    expect(faces.find((s) => s.id === 't:s0')!.area).toBeCloseTo(0.6 * 0.05, 9);
    expect(shape.volume).toBeCloseTo(72 - 0.6 * 0.05, 9);

    expect(containsPoint(doc, { x: 4, y: 0.3, z: 2 })).toBe(true);
    expect(containsPoint(doc, { x: 4, y: 0.72, z: 2 })).toBe(false);
    expect(standingY(doc, 4, 2)).toBeCloseTo(0.75, 9);
    expect(standingY(doc, 4, 2, 0.5)).toBe(0);
    expect(solidIntervals(doc, 4, 2)).toEqual([expect.objectContaining({ low: 0.7, high: 0.75 })]);
  });

  it('hides the faces where one box rests on another', () => {
    const doc = withBoxes(rect(), box('a', 4, 2, 1, 0.6, 0.75), box('b', 4, 2, 0.5, 0.3, 0.2, 0, 0.75));
    const shape = roomShape(doc);
    expect(shape.surfaces.some((s) => s.id === 'b:bottom')).toBe(false);
    const top = shape.surfaces.find((s) => s.id === 'a:top')!;
    expect(top.area).toBeCloseTo(0.45, 9);
    expect(top.holes.length).toBe(1);
    expect(shape.volume).toBeCloseTo(72 - 0.45 - 0.03, 9);
    expect(boxContaining(doc, { x: 4, y: 0.8, z: 2 })?.id).toBe('b');

    const same = roomShape(withBoxes(rect(), box('a', 4, 2, 1, 0.6, 0.5), box('b', 4, 2, 1, 0.6, 0.5, 0, 0.5)));
    expect(same.surfaces.some((s) => s.id === 'a:top' || s.id === 'b:bottom')).toBe(false);
    expect(same.volume).toBeCloseTo(72 - 0.6, 9);
  });

  it('accepts stacking but rejects boxes sharing space and negative elevations', () => {
    const desk = withBoxes(
      rect(),
      box('top', 4, 2, 1.2, 0.6, 0.05, 0, 0.7),
      box('l1', 3.45, 1.75, 0.05, 0.05, 0.7),
      box('l2', 4.55, 2.25, 0.05, 0.05, 0.7),
      box('lamp', 4, 2, 0.2, 0.2, 0.4, 0, 0.75),
    );
    expect(codes(desk)).toEqual([]);
    expect(codes(withBoxes(desk, box('x', 4, 2, 0.3, 0.3, 0.72)))).toEqual(['geometry.furniture_overlap']);
    expect(codes(withBoxes(rect(), box('b', 4, 2, 1, 0.6, 0.75, 0, -0.1)))).toEqual(['geometry.invalid_furniture']);
  });
});

describe('furniture serialization', () => {
  it('writes schema 4 only with furniture and reads a missing list as empty', () => {
    const json = roomToJson(withBoxes(rect(), box('b', 4, 2)));
    expect(json.schemaVersion).toBe(4);
    expect(json.furniture?.length).toBe(1);
    const plain = roomToJson(rect());
    expect(plain.schemaVersion).toBe(1);
    expect('furniture' in plain).toBe(false);
    expect(roomFromJson(plain).furniture).toEqual([]);
  });
});

describe('furniture validation', () => {
  it('accepts boxes against a wall, against each other and turned', () => {
    expect(validate(withBoxes(rect(), box('b', 4, 0.3), box('c', 5, 0.3), box('d', 4, 3, 1, 0.6, 0.75, 30)))).toEqual([]);
  });

  it('rejects a box through a wall', () => {
    const issue = validate(withBoxes(rect(), box('b', 5.8, 2))).find((i) => i.code === 'geometry.furniture_outside');
    expect(issue?.ids).toEqual(['b', 'w2']);
  });

  it('rejects overlapping boxes and a box up to the ceiling', () => {
    expect(codes(withBoxes(rect(), box('a', 3, 2), box('b', 3.5, 2.2)))).toContain('geometry.furniture_overlap');
    expect(codes(withBoxes(rect(), box('b', 3, 2, 1, 0.6, 3)))).toContain('geometry.furniture_ceiling');
  });

  it('rejects tiny boxes', () => {
    expect(codes(withBoxes(rect(), box('b', 3, 2, 1, 0.6, 0.01)))).toContain('geometry.invalid_furniture');
  });

  it('reports a receiver inside a box', () => {
    const issue = validate(withBoxes(rect(), box('b', 4.5, 2, 1, 1, 1.5))).find((i) => i.code === 'placement.outside_room');
    expect(issue?.message).toContain('inside Box b');
  });
});

describe('furniture operations', () => {
  it('adds, moves, resizes, turns, recolours and deletes a box', () => {
    const added = addFurniture(rect(), { x: 3, z: 1 }, 'mat-wood', seqIds('f'));
    expect(added.id).toBe('f1');
    let doc = added.doc;
    expect(doc.furniture[0]).toEqual({ id: 'f1', name: 'Box 1', materialId: 'mat-wood', x: 3, z: 1, width: 1, depth: 0.6, height: 0.75, yawDeg: 0 });
    expect(addFurniture(doc, { x: 1, z: 3 }, 'mat-wood', seqIds('g')).doc.furniture[1].name).toBe('Box 2');

    doc = ok(moveFurniture(doc, 'f1', { x: 2, z: 2 }));
    doc = ok(updateFurniture(doc, 'f1', { width: 2, height: 1.2 }));
    doc = ok(rotateFurniture(doc, 'f1', 200));
    expect(doc.furniture[0]).toEqual(expect.objectContaining({ x: 2, z: 2, width: 2, height: 1.2, yawDeg: -160 }));
    expect(updateFurniture(doc, 'f1', { width: 2 })).toBe(doc);
    expect(updateFurniture(doc, 'f1', { depth: 0 })).toEqual(expect.objectContaining({ kind: 'rejection' }));

    doc = ok(setSurfaceMaterial(doc, 'f1', 'mat-foam'));
    expect(doc.furniture[0].materialId).toBe('mat-foam');
    expect(ok(deleteFurniture(doc, 'f1')).furniture).toEqual([]);
  });
});

describe('furniture groups and the clipboard', () => {
  // A desk: a top on two legs.
  const desk = () =>
    withBoxes(rect(), box('top', 2, 2, 1.2, 0.6, 0.05, 0, 0.7), box('l1', 1.5, 2, 0.1, 0.1, 0.7), box('l2', 2.5, 2, 0.1, 0.1, 0.7));
  const all = ['top', 'l1', 'l2'];

  it('moves, lifts, turns, recolours and deletes boxes together', () => {
    const moved = ok(moveFurnitureGroup(desk(), all, 1, 0.5));
    expect(moved.furniture.map((f) => [f.x, f.z])).toEqual([
      [3, 2.5],
      [2.5, 2.5],
      [3.5, 2.5],
    ]);
    const lifted = ok(moveFurnitureGroup(desk(), ['top'], 0, 0, 0.2));
    expect(lifted.furniture[0].elevation).toBeCloseTo(0.9, 9);
    // Pushed into the floor, elevations stop at 0 (and are then left out).
    expect('elevation' in ok(moveFurnitureGroup(desk(), all, 0, 0, -1)).furniture[0]).toBe(false);

    const turned = ok(rotateFurnitureGroup(desk(), all, 90));
    const [t, l1, l2] = turned.furniture;
    expect([t.x, t.z, t.yawDeg]).toEqual([2, 2, 90]);
    expect(l1.x).toBeCloseTo(2, 9);
    expect(l1.z).toBeCloseTo(1.5, 9);
    expect(l2.z).toBeCloseTo(2.5, 9);
    expect(codes(turned)).toEqual([]);

    expect(ok(setFurnitureMaterial(desk(), ['l1', 'l2'], 'mat-foam')).furniture.map((f) => f.materialId)).toEqual([
      'mat-carpet',
      'mat-foam',
      'mat-foam',
    ]);
    expect(ok(deleteFurnitureGroup(desk(), ['l1', 'l2'])).furniture.map((f) => f.id)).toEqual(['top']);
  });

  it('pastes a copied group under the pointer with new ids and names, keeping its layout', () => {
    const doc = desk();
    const clip = copyFurniture(doc, all)!;
    expect(clip.centre).toEqual({ x: 2, z: 2 });
    const pasted = pasteFurniture(doc, clip, { x: 4.5, z: 2 }, undefined, seqIds('p'));
    expect(pasted.ids).toEqual(['p1', 'p2', 'p3']);
    const copies = pasted.doc.furniture.slice(3);
    expect(copies.map((f) => [f.x, f.z, f.elevation ?? 0])).toEqual([
      [4.5, 2, 0.7],
      [4, 2, 0],
      [5, 2, 0],
    ]);
    expect(copies.map((f) => f.name)).toEqual(['Box top 2', 'Box l1 2', 'Box l2 2']);
    expect(codes(pasted.doc)).toEqual([]);
  });

  it('stacks a paste onto a box top and nudges one that lands on the originals', () => {
    const doc = withBoxes(rect(), box('a', 3, 2, 1, 1, 0.5));
    const clip = copyFurniture(doc, ['a'])!;
    const onTop = pasteFurniture(doc, clip, { x: 3, z: 2 }, 0.5, seqIds('p'));
    expect(onTop.doc.furniture[1]).toEqual(expect.objectContaining({ x: 3, z: 2, elevation: 0.5 }));
    expect(codes(onTop.doc)).toEqual([]);

    const onFloor = pasteFurniture(doc, clip, { x: 3, z: 2 }, undefined, seqIds('p'));
    const copy = onFloor.doc.furniture[1];
    expect(furnitureFits(onFloor.doc, copy)).toBe(true);
    expect(Math.hypot(copy.x - 3, copy.z - 2)).toBeGreaterThan(0.9);
  });
});

describe('fitting a new box', () => {
  it('nudges a box off a wall and off another box, and leaves a free one alone', () => {
    const base = withBoxes(rect(), box('a', 3, 2, 1, 1));
    const offWall = fitFurniture(withBoxes(base, box('b', 1, 0, 1, 0.6)), 'b');
    expect(offWall.furniture[1]).toEqual(expect.objectContaining({ x: 1, z: 0.3 }));
    const offBox = fitFurniture(withBoxes(base, box('b', 3.5, 2, 1, 1)), 'b');
    expect(furnitureFits(offBox, offBox.furniture[1])).toBe(true);
    expect(Math.hypot(offBox.furniture[1].x - 3.5, offBox.furniture[1].z - 2)).toBeLessThanOrEqual(0.5 + 1e-9);
    const free = withBoxes(base, box('b', 5, 3));
    expect(fitFurniture(free, 'b')).toBe(free);
  });
});

describe('furniture catalogue', () => {
  it('mounts wall cabinets above the counter and respects higher supports', () => {
    const ids = seqIds();
    const at = { x: 2, z: 1 };
    const base = furnitureModel('base-cabinet');
    const upper = furnitureModel('wall-cabinet');
    const { doc } = addFurniture(rect(), at, base.materialId, ids, undefined, base);
    for (const support of [undefined, .9, 1.7]) {
      const result = addFurniture(doc, at, upper.materialId, ids, support, upper);
      const cabinet = result.doc.furniture[1];
      expect(cabinet.elevation).toBe(support === 1.7 ? 1.7 : 1.5);
      expect(furnitureFits(result.doc, cabinet)).toBe(true);
    }
  });

  it('recovers numbered v4 catalogue names while respecting explicit, unknown and custom models', () => {
    const items = [
      { ...box('1', 1, 1), name: 'Base cabinet 7', width: 4.45, elevation: 1.85 },
      { ...box('2', 2, 1), name: 'TV console 1' },
      { ...box('3', 3, 1), name: 'Sofa 1', modelId: 'box' },
      { ...box('4', 4, 1), name: 'Sofa 2', modelId: 'custom' },
      { ...box('5', 5, 1), name: 'My Sofa 1' },
      { ...box('6', 5, 2), name: 'Box 2' },
    ];
    const legacy = { ...rect(), schemaVersion: 4 as const, furniture: items };
    const recovered = roomFromJson(legacy);
    expect(recovered.furniture.map(f => f.modelId)).toEqual(['base-cabinet', 'media-unit', 'box', 'custom', undefined, undefined]);
    expect(recovered.furniture[0]).toEqual({ ...items[0], modelId: 'base-cabinet' });
    expect(legacy.furniture[0]).not.toHaveProperty('modelId');
    expect(roomFromJson(roomToJson(recovered)).furniture).toEqual(recovered.furniture);
    expect(roomFromJson(roomToJson(withBoxes(rect(), items[0]))).furniture[0].modelId).toBeUndefined();
  });

  it('uses the generic box for legacy and unknown models', () => {
    expect(furnitureModel().id).toBe('box');
    expect(furnitureModel('unknown').id).toBe('box');
  });

  for (const model of FURNITURE_MODELS) {
    it(`preserves ${model.label} across edits, copies and version serialization`, () => {
      const ids = seqIds();
      const { doc, id } = addFurniture(rect(), { x: 1.5, z: 2 }, model.materialId, ids, undefined, model);
      expect(doc.furniture[0]).toMatchObject({ ...model.size, name: model.label + ' 1', materialId: model.materialId });
      const edited = ok(updateFurniture(doc, id, { width: 1.25, yawDeg: 30, elevation: .1 }));
      const clip = copyFurniture(edited, [id])!;
      const copy = pasteFurniture(edited, clip, { x: 4.5, z: 2 }, .1, ids);
      const saved = roomToJson(copy.doc);
      expect(saved.schemaVersion).toBe(model.id === 'box' ? 4 : 5);
      const restored = roomFromJson(saved);
      expect(restored.furniture).toHaveLength(2);
      for (const item of restored.furniture) {
        expect(furnitureModel(item.modelId)).toBe(model);
        expect(item).toMatchObject({ width: 1.25, yawDeg: 30, elevation: .1 });
      }
    });
  }
});
