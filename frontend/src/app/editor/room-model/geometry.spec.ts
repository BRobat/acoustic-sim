import {
  bounds,
  hasAngledWall,
  outwardNormal,
  pointInPolygon,
  pointSegmentDistance,
  segmentDistance,
  segmentsIntersect,
  signedArea,
  wallsAdjacent,
} from './geometry';
import { clean, onGrid, snap } from './grid';
import { poly, rect } from './room-test-utils';

describe('grid', () => {
  it('snaps without float noise', () => {
    expect(snap(0.37, 0.1)).toBe(0.4);
    expect(snap(0.1 + 0.2, 0.1)).toBe(0.3);
    expect(snap(-0.04, 0.1)).toBe(0);
    expect(Object.is(clean(-0), 0)).toBe(true);
  });

  it('checks grid membership with tolerance', () => {
    expect(onGrid(0.3, 0.1)).toBe(true);
    expect(onGrid(0.35, 0.1)).toBe(false);
    expect(onGrid(0.75, 0.25)).toBe(true);
  });
});

describe('geometry', () => {
  it('detects angled walls', () => {
    expect(hasAngledWall(rect())).toBe(false);
    expect(hasAngledWall(poly([[0, 0], [4, 0], [4, 3], [1, 3]]))).toBe(true);
  });

  it('default room has positive signed area (backend orientation)', () => {
    expect(signedArea(rect().vertices)).toBe(24);
  });

  it('outward normals point away from the room', () => {
    const doc = rect();
    // w1: (0,0)→(6,0) bottom; w2: (6,0)→(6,4) right; w3: (6,4)→(0,4) top; w4: (0,4)→(0,0) left
    expect(outwardNormal(doc, 0)).toEqual({ x: 0, z: -1 });
    expect(outwardNormal(doc, 1)).toEqual({ x: 1, z: 0 });
    expect(outwardNormal(doc, 2)).toEqual({ x: 0, z: 1 });
    expect(outwardNormal(doc, 3)).toEqual({ x: -1, z: 0 });
  });

  it('point in polygon', () => {
    const v = rect().vertices;
    expect(pointInPolygon({ x: 1, z: 1 }, v)).toBe(true);
    expect(pointInPolygon({ x: 7, z: 1 }, v)).toBe(false);
    expect(pointInPolygon({ x: 3, z: -0.1 }, v)).toBe(false);
  });

  it('segment distances and intersections', () => {
    const s = { a: { x: 0, z: 0 }, b: { x: 2, z: 0 } };
    expect(pointSegmentDistance({ x: 1, z: 1 }, s)).toBe(1);
    expect(pointSegmentDistance({ x: 3, z: 0 }, s)).toBe(1);
    expect(segmentsIntersect(s, { a: { x: 1, z: -1 }, b: { x: 1, z: 1 } })).toBe(true);
    expect(segmentsIntersect(s, { a: { x: 2, z: 0 }, b: { x: 2, z: 1 } })).toBe(true); // touching
    expect(segmentDistance(s, { a: { x: 0, z: 0.5 }, b: { x: 2, z: 0.5 } })).toBe(0.5);
  });

  it('adjacency wraps around the loop', () => {
    expect(wallsAdjacent(0, 3, 4)).toBe(true);
    expect(wallsAdjacent(0, 2, 4)).toBe(false);
  });

  it('bounds', () => {
    expect(bounds(rect().vertices)).toEqual({ minX: 0, maxX: 6, minZ: 0, maxZ: 4 });
  });
});
