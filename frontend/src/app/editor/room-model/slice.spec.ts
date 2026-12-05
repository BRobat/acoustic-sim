import { canSlice, sliceWall } from './slice';
import { coords, lengths, ok, poly, rect, seqIds } from './room-test-utils';

describe('sliceWall', () => {
  it('splits a wall at its midpoint; first half keeps the id, second gets a new one', () => {
    const doc = rect();
    const r = ok(sliceWall(doc, 'w3', seqIds('n')));
    expect(coords(r.doc)).toEqual([
      [0, 0],
      [6, 0],
      [6, 4],
      [3, 4],
      [0, 4],
    ]);
    expect(r.doc.walls.map((w) => w.id)).toEqual(['w1', 'w2', 'w3', 'n2', 'w4']);
    expect(r.doc.vertices[3].id).toBe('n1');
    expect(r.newWallId).toBe('n2');
    expect(r.link).toEqual(['w3', 'n2']);
  });

  it('both halves inherit the material', () => {
    const doc = poly(
      [
        [0, 0],
        [6, 0],
        [6, 4],
        [0, 4],
      ],
      ['a', 'b', 'glass', 'd'],
    );
    const r = ok(sliceWall(doc, 'w3'));
    expect(r.doc.walls[2].materialId).toBe('glass');
    expect(r.doc.walls[3].materialId).toBe('glass');
  });

  it('rounds the midpoint down to the grid: 0.5 m → 0.2 + 0.3', () => {
    const doc = poly([
      [0, 0],
      [0.5, 0],
      [0.5, 2],
      [0, 2],
    ]);
    const r = ok(sliceWall(doc, 'w1'));
    expect(lengths(r.doc).slice(0, 2)).toEqual([0.2, 0.3]);
  });

  it('rounds towards the wall start for walls running in the negative direction', () => {
    const doc = poly([
      [0, 0],
      [2, 0],
      [2, 0.5],
      [0, 0.5],
    ]);
    // w2 runs (2,0)→(2,0.5): positive z. w4 runs (0,0.5)→(0,0): negative z.
    const r = ok(sliceWall(doc, 'w4'));
    expect(lengths(r.doc).slice(3)).toEqual([0.2, 0.3]);
    expect(coords(r.doc)[4]).toEqual([0, 0.3]);
  });

  it('rejects walls shorter than 2·snapStep', () => {
    const doc = poly([
      [0, 0],
      [0.1, 0],
      [0.1, 1],
      [0, 1],
    ]);
    expect(canSlice(doc, 'w1')).toBe(false);
    expect(sliceWall(doc, 'w1')).toMatchObject({ kind: 'rejection' });
    expect(canSlice(doc, 'w2')).toBe(true);
  });

  it('keeps unchanged parts by reference', () => {
    const doc = rect();
    const r = ok(sliceWall(doc, 'w1'));
    expect(r.doc.floor).toBe(doc.floor);
    expect(r.doc.sources).toBe(doc.sources);
    expect(r.doc.walls[0]).toBe(doc.walls[0]);
    expect(doc.walls.length).toBe(4); // input untouched
  });

  it('rejects unknown walls', () => {
    expect(sliceWall(rect(), 'nope')).toMatchObject({ kind: 'rejection' });
  });
});
