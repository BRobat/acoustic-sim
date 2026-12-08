import {
  ceilingY,
  clearance,
  containsPoint,
  floorY,
  hasPanels,
  leafAt,
  maxHeadroom,
  panelsStaircased,
  roomShape,
} from './panel-layout';
import { rect } from './room-test-utils';
import { roomFromJson, roomToJson } from './serialize';
import { CutLine, PanelLeaf, PanelNode, PanelSplit, RoomDoc, WallLoop } from './types';

// Mirrors backend RoomShapeTests: 6 × 4 m rooms, 3 m high.

const atX = (x: number): CutLine => ({ ax: x, az: 0, bx: x, bz: 4 }); // left of it is x < 3
const leaf = (id: string, y?: number): PanelLeaf => ({
  id,
  materialId: 'mat-carpet',
  ...(y === undefined ? {} : { plane: { y, tiltDeg: 0 } }),
});
const tilted = (id: string, y: number, a: [number, number], b: [number, number], tiltDeg: number): PanelLeaf => ({
  id,
  materialId: 'mat-tile',
  plane: { y, hinge: { ax: a[0], az: a[1], bx: b[0], bz: b[1] }, tiltDeg },
});
const split = (id: string, cut: CutLine, left: PanelNode, right: PanelNode): PanelSplit => ({ id, cut, left, right });
const deg = (rad: number) => (rad * 180) / Math.PI;

function floorStep(): RoomDoc {
  return { ...rect(), floor: split('fs', atX(3), leaf('fL'), leaf('fR', 0.5)) };
}

function gable(): RoomDoc {
  const t = deg(Math.atan(1.5 / 3));
  return {
    ...rect(),
    ceiling: split('cs', atX(3), tilted('cL', 2.5, [0, 4], [0, 0], t), tilted('cR', 2.5, [6, 0], [6, 4], t)),
  };
}

function column(corners: [number, number][]): WallLoop {
  return {
    vertices: corners.map(([x, z], i) => ({ id: `cv${i + 1}`, x, z })),
    walls: corners.map((_, i) => ({ id: `c${i + 1}`, materialId: 'mat-plaster' })),
  };
}

const byId = (doc: RoomDoc) => new Map(roomShape(doc).surfaces.map((s) => [s.id, s]));

describe('panel layout', () => {
  it('a flat room gives the same six surfaces as before', () => {
    const doc = rect();
    const shape = roomShape(doc);
    expect(shape.surfaces.map((s) => s.id)).toEqual(['w1', 'w2', 'w3', 'w4', 'floor', 'ceiling']);
    expect(shape.volume).toBeCloseTo(72, 9);
    expect([shape.minY, shape.maxY]).toEqual([0, 3]);
    expect(hasPanels(doc)).toBe(false);
    expect(maxHeadroom(doc)).toBeCloseTo(3, 9);
  });

  it('a floor step adds a riser and shortens the walls above it', () => {
    const doc = floorStep();
    const s = byId(doc);
    expect(s.get('fL')!.area).toBeCloseTo(12, 9);
    expect(s.get('fR')!.area).toBeCloseTo(12, 9);
    const risers = [...s.values()].filter((x) => x.id.includes('~'));
    expect(risers.length).toBe(1);
    expect(risers[0].id.startsWith('fR~fL~')).toBe(true);
    expect(risers[0].kind).toBe('floor');
    expect(risers[0].area).toBeCloseTo(2, 9);
    expect(risers[0].normal.x).toBeCloseTo(-1, 9);
    expect(s.get('w1')!.area).toBeCloseTo(18 - 1.5, 9);
    expect(s.get('w2')!.area).toBeCloseTo(10, 9);
    expect(s.get('w4')!.area).toBeCloseTo(12, 9);
    expect(roomShape(doc).volume).toBeCloseTo(66, 9);
    expect(floorY(doc, 4, 2)).toBe(0.5);
    expect(leafAt(doc.floor, 3, 2).id).toBe('fL'); // points on the cut go left
    expect(panelsStaircased(doc)).toBe(false);
  });

  it('a gable roof has sloped panels and no riser at the ridge', () => {
    const doc = gable();
    const shape = roomShape(doc);
    const s = byId(doc);
    expect(shape.surfaces.some((x) => x.id.includes('~'))).toBe(false);
    expect(ceilingY(doc, 3, 2)).toBeCloseTo(4, 9);
    expect(ceilingY(doc, 0, 2)).toBeCloseTo(2.5, 9);
    expect(ceilingY(doc, 4.5, 1)).toBeCloseTo(3.25, 9);
    const k = Math.sqrt(1.25);
    expect(s.get('cL')!.area).toBeCloseTo(12 * k, 9);
    expect(s.get('cL')!.normal.x).toBeCloseTo(0.5 / k, 9);
    expect(s.get('cL')!.normal.y).toBeCloseTo(-1 / k, 9);
    expect(s.get('w1')!.polygon.length).toBe(5);
    expect(s.get('w1')!.area).toBeCloseTo(15 + 4.5, 9);
    expect(shape.volume).toBeCloseTo(60 + 18, 9);
    expect(shape.maxY).toBeCloseTo(4, 9);
    expect(panelsStaircased(doc)).toBe(true);
    expect(maxHeadroom(doc)).toBeCloseTo(4, 4);
  });

  it('a cut through a column gives risers on both sides of it', () => {
    const doc: RoomDoc = {
      ...rect(),
      holes: [column([[2.5, 1.5], [2.5, 2.5], [3.5, 2.5], [3.5, 1.5]])],
      floor: split('fs', atX(3), leaf('fL'), leaf('fR', 0.2)),
    };
    const s = byId(doc);
    expect(s.get('fL')!.area).toBeCloseTo(11.5, 9);
    expect(s.get('fR')!.holes.length).toBe(1);
    const risers = [...s.values()].filter((x) => x.id.includes('~'));
    expect(risers.length).toBe(2);
    expect(risers.reduce((a, r) => a + r.area, 0)).toBeCloseTo(0.6, 9);
    expect(roomShape(doc).volume).toBeCloseTo(72 - 3 - 11.5 * 0.2, 9);
    expect(containsPoint(doc, { x: 3, y: 1, z: 2 })).toBe(false);
  });

  it('a panel whose region is empty gives no surface', () => {
    const doc: RoomDoc = {
      ...rect(),
      floor: split('fs', { ax: 10, az: 0, bx: 10, bz: 4 }, leaf('fL'), leaf('fR', 1)),
    };
    const shape = roomShape(doc);
    expect(shape.surfaces.length).toBe(6);
    expect(shape.volume).toBeCloseTo(72, 9);
  });

  it('walls follow a tilted floor', () => {
    const doc: RoomDoc = { ...rect(), floor: tilted('rake', 0, [0, 4], [0, 0], deg(Math.atan(1 / 6))) };
    const s = byId(doc);
    expect(s.get('w1')!.area).toBeCloseTo(15, 9);
    expect(roomShape(doc).volume).toBeCloseTo(60, 9);
    expect(floorY(doc, 6, 2)).toBeCloseTo(1, 9);
  });

  it('clearance sees risers and slopes', () => {
    const shape = roomShape(floorStep());
    expect(clearance(shape, { x: 2.95, y: 0.3, z: 2 })).toBeCloseTo(0.05, 9);
    expect(clearance(shape, { x: 4, y: 0.8, z: 2 })).toBeCloseTo(0.3, 9);
  });

  it('serializes rooms with panels as version 3 and plain rooms as version 1', () => {
    expect(roomToJson(rect()).schemaVersion).toBe(1);
    const json = roomToJson(gable());
    expect(json.schemaVersion).toBe(3);
    expect(roomShape(roomFromJson(JSON.parse(JSON.stringify(json)))).volume).toBeCloseTo(78, 9);
  });
});
