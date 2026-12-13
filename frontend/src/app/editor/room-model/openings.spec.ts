import { deleteCorner } from './corners';
import {
  addOpening,
  allOpenings,
  hasOpenings,
  newOpening,
  openingProblem,
  removeOpening,
  updateOpening,
} from './openings';
import { ok, rect, seqIds } from './room-test-utils';
import { roomFromJson, roomToJson } from './serialize';
import { Opening, RoomDoc, isRejection } from './types';
import { validate } from './validate';

// rect(): 6 × 4 m, 3 m high; w1 runs (0,0) → (6,0), 6 m long; w2 runs (6,0) → (6,4), 4 m long.
const window = (patch: Partial<Opening> = {}): Opening => ({
  id: 'o1',
  kind: 'window',
  materialId: 'mat-glass',
  offset: 1,
  sill: 0.9,
  width: 1.2,
  height: 1.5,
  ...patch,
});

describe('openings', () => {
  it('a new window is the default size, centred on the wall', () => {
    const o = newOpening(rect(), 0, 'window', 'mat-glass', seqIds('o'))!;
    expect(o).toEqual({
      id: 'o1',
      kind: 'window',
      materialId: 'mat-glass',
      offset: 2.4,
      sill: 0.9,
      width: 1.2,
      height: 1.5,
    });
  });

  it('a new door stands on the floor near the wall start', () => {
    const o = newOpening(rect(), 1, 'door', 'mat-wood', seqIds('o'))!;
    expect(o.sill).toBe(0);
    expect(o.offset).toBe(0.3);
    expect(o.height).toBe(2);
  });

  it('accepts openings inside the wall, touching its edges', () => {
    expect(openingProblem(rect(), 0, window())).toBeNull();
    expect(
      openingProblem(rect(), 0, window({ offset: 0, sill: 0, width: 6, height: 3 })),
    ).toBeNull();
  });

  it('rejects openings that stick out of the wall or are too small', () => {
    expect(openingProblem(rect(), 0, window({ offset: 5.5 }))).toMatch(/fit/);
    expect(openingProblem(rect(), 0, window({ sill: 2 }))).toMatch(/fit/);
    expect(openingProblem(rect(), 1, window({ offset: 3.5 }))).toMatch(/fit/);
    expect(openingProblem(rect(), 0, window({ width: 0.05 }))).toMatch(/at least/);
    expect(openingProblem(rect(), 0, window({ offset: -0.1 }))).toMatch(/inside/);
  });

  it('adds, updates and removes', () => {
    let doc: RoomDoc = ok(addOpening(rect(), 'w1', 'window', 'mat-glass', seqIds('o')));
    expect(allOpenings(doc).map((x) => [x.wall.id, x.opening.id])).toEqual([['w1', 'o1']]);
    doc = ok(updateOpening(doc, 'w1', 'o1', { width: 2, offset: 0.5 }));
    expect(doc.walls[0].openings![0]).toMatchObject({ width: 2, offset: 0.5 });
    doc = removeOpening(doc, 'w1', 'o1');
    expect(hasOpenings(doc)).toBe(false);
    expect('openings' in doc.walls[0]).toBe(false);
  });

  it('refuses updates that would not fit or would overlap', () => {
    let doc: RoomDoc = ok(addOpening(rect(), 'w1', 'window', 'mat-glass', seqIds('o')));
    expect(isRejection(updateOpening(doc, 'w1', 'o1', { width: 10 }))).toBe(true);
    doc = ok(updateOpening(doc, 'w1', 'o1', { offset: 0.2 }));
    doc = ok(addOpening(doc, 'w1', 'window', 'mat-glass', seqIds('p')));
    expect(isRejection(updateOpening(doc, 'w1', 'p1', { offset: 0.5 }))).toBe(true);
  });

  it('serializes as schema 5 and reads back', () => {
    const doc = ok(addOpening(rect(), 'w1', 'door', 'mat-wood', seqIds('o')));
    const json = roomToJson(doc);
    expect(json.schemaVersion).toBe(5);
    expect(roomFromJson(json).walls[0].openings).toEqual(doc.walls[0].openings);
    expect(roomToJson(rect()).schemaVersion).toBe(1);
  });

  it('validation flags an opening that no longer fits after the wall got shorter', () => {
    const doc = {
      ...rect(),
      walls: rect().walls.map((w, i) =>
        i === 0 ? { ...w, openings: [window({ offset: 5 })] } : w,
      ),
    };
    const issues = validate(doc);
    expect(issues.find((i) => i.code === 'geometry.invalid_opening')?.ids).toEqual(['o1', 'w1']);
  });

  it('validation flags overlapping openings and unknown opening materials', () => {
    const doc = {
      ...rect(),
      walls: rect().walls.map((w, i) =>
        i === 0 ? { ...w, openings: [window(), window({ id: 'o2', offset: 1.5 })] } : w,
      ),
    };
    expect(validate(doc).some((i) => i.code === 'geometry.opening_overlap')).toBe(true);
    const materials = ['mat-plaster', 'mat-parquet'].map((id) => ({
      id,
      absorption: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1],
      scattering: 0.1,
    }));
    expect(validate(doc, materials).find((i) => i.code === 'material.not_found')?.ids).toContain(
      'o1',
    );
  });

  it('deleting a corner never drops a wall that has openings', () => {
    // A 5-corner room: the corner v3 at (6, 2) splits the right-hand side into two 2 m walls.
    const base = rect();
    const doc: RoomDoc = {
      ...base,
      vertices: [
        base.vertices[0],
        base.vertices[1],
        { id: 'v5', x: 6, z: 2 },
        base.vertices[2],
        base.vertices[3],
      ],
      walls: [
        base.walls[0],
        { id: 'w5', materialId: 'mat-plaster' },
        { ...base.walls[1], openings: [window({ offset: 0.2, width: 1 })] },
        base.walls[2],
        base.walls[3],
      ],
    };
    expect(isRejection(deleteCorner(doc, 'v5'))).toBe(true);
  });
});
