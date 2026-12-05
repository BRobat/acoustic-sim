import { canDeleteCorner, deleteCorner, moveCorner } from './corners';
import { WallDragEnd, beginWallDrag, endWallDrag, moveWall } from './move-wall';
import { coords, ok, poly, rect, seqIds } from './room-test-utils';
import { canSlice, sliceWall, splitPointNear, splitWallAt } from './slice';
import { RoomDoc, SliceLinks, isRejection } from './types';
import { validate } from './validate';

function drag(doc: RoomDoc, wallId: string, d: number, links: SliceLinks = []): WallDragEnd & { appliedD: number } {
  const start = ok(beginWallDrag(doc, wallId, seqIds('c')));
  const moved = moveWall(start.doc, wallId, d);
  return { ...endWallDrag(moved.doc, wallId, links), appliedD: moved.appliedD };
}

/** A trapezoid whose right wall w2 runs from (6,0) to (4,4). */
const TRAPEZOID: [number, number][] = [
  [0, 0],
  [6, 0],
  [4, 4],
  [0, 4],
];

describe('moveWall with angled walls (spec §3.7)', () => {
  it('an end next to an angled neighbour slides along it', () => {
    const r = drag(poly(TRAPEZOID), 'w3', 1);
    expect(r.appliedD).toBe(1);
    expect(coords(r.doc)).toEqual([
      [0, 0],
      [6, 0],
      [3.5, 5],
      [0, 5],
    ]);
  });

  it('re-snaps the sliding end to the nearest grid point', () => {
    const doc = poly([
      [0, 0],
      [6, 0],
      [3, 4],
      [0, 4],
    ]);
    // On w2's line at z = 4.1 the exact x is 2.925.
    expect(coords(moveWall(doc, 'w3', 0.1).doc)).toEqual([
      [0, 0],
      [6, 0],
      [2.9, 4.1],
      [0, 4.1],
    ]);
  });

  it('moves an angled wall; both ends slide along their neighbours', () => {
    const r = drag(poly(TRAPEZOID), 'w2', 1);
    expect(r.appliedD).toBe(1);
    expect(coords(r.doc)).toEqual([
      [0, 0],
      [7.1, 0],
      [5.1, 4],
      [0, 4],
    ]);
    expect(validate(r.doc)).toEqual([]);
  });

  it('clamps an angled wall before a neighbour gets shorter than snapStep', () => {
    const r = moveWall(poly(TRAPEZOID), 'w2', -10);
    expect(r.appliedD).toBe(-3.5);
    expect(coords(r.doc)).toEqual([
      [0, 0],
      [2.1, 0],
      [0.1, 4],
      [0, 4],
    ]);
  });

  it('perpendicular neighbours of a rotated wall keep working: slice, drag out, drag back ⇒ original', () => {
    const base = poly(TRAPEZOID);
    const sliced = ok(sliceWall(base, 'w2', seqIds('n')));
    expect(coords(sliced.doc)[2]).toEqual([5, 2]);

    const out = drag(sliced.doc, sliced.newWallId, 1, [sliced.link]);
    expect(coords(out.doc)).toEqual([
      [0, 0],
      [6, 0],
      [5, 2],
      [5.9, 2.4],
      [5.1, 4],
      [0, 4],
    ]);

    const back = drag(out.doc, out.wallId, -1, out.sliceLinks);
    expect(coords(back.doc)).toEqual(TRAPEZOID);
    expect(back.doc.walls.map((w) => w.id)).toEqual(['w1', 'w2', 'w3', 'w4']);
  });

  it('axis-aligned rooms behave exactly as in v1', () => {
    const r = drag(rect(), 'w3', 1);
    expect(coords(r.doc)).toEqual([
      [0, 0],
      [6, 0],
      [6, 5],
      [0, 5],
    ]);
  });
});

describe('slicing angled walls', () => {
  it('slices at the grid point on the wall nearest the midpoint', () => {
    const r = ok(sliceWall(poly(TRAPEZOID), 'w2', seqIds('n')));
    expect(coords(r.doc)).toEqual([
      [0, 0],
      [6, 0],
      [5, 2],
      [4, 4],
      [0, 4],
    ]);
    expect(r.link).toEqual(['w2', 'n2']);
  });

  it('rejects an angled wall with no interior grid point', () => {
    const doc = poly([
      [0, 0],
      [3, 0.1],
      [3, 2],
      [0, 2],
    ]);
    expect(canSlice(doc, 'w1')).toBe(false);
    expect(isRejection(sliceWall(doc, 'w1'))).toBe(true);
    expect(isRejection(splitWallAt(doc, 'w1', { x: 1.5, z: 0.05 }))).toBe(true);
  });
});

describe('splitWallAt', () => {
  it('snaps to the grid along an axis-aligned wall, at least one step from the ends', () => {
    expect(splitPointNear(rect(), 'w1', { x: 2.04, z: 0.3 })).toEqual({ x: 2, z: 0 });
    expect(splitPointNear(rect(), 'w1', { x: 0.01, z: 0 })).toEqual({ x: 0.1, z: 0 });
    expect(splitPointNear(rect(), 'w1', { x: 9, z: 0 })).toEqual({ x: 5.9, z: 0 });
  });

  it('splits an angled wall at the nearest grid point on it', () => {
    const r = ok(splitWallAt(poly(TRAPEZOID), 'w2', { x: 5.5, z: 1.1 }, seqIds('n')));
    expect(coords(r.doc)[2]).toEqual([5.5, 1]);
    expect(r.doc.walls.map((w) => w.id)).toEqual(['w1', 'w2', 'n2', 'w3', 'w4']);
    expect(r.link).toEqual(['w2', 'n2']);
  });
});

describe('moveCorner', () => {
  it('moves a corner to the snapped target, making walls angled', () => {
    const doc = ok(moveCorner(rect(), 'v3', { x: 5.03, z: 4.98 }));
    expect(coords(doc)).toEqual([
      [0, 0],
      [6, 0],
      [5, 5],
      [0, 4],
    ]);
    expect(validate(doc)).toEqual([]);
  });

  it('returns the same document when the snapped position is unchanged', () => {
    const doc = rect();
    expect(moveCorner(doc, 'v3', { x: 6.02, z: 3.99 })).toBe(doc);
  });

  it('rejects folding a wall back onto its neighbour', () => {
    expect(isRejection(moveCorner(rect(), 'v3', { x: 0, z: 2 }))).toBe(true);
  });

  it('rejects coming closer than snapStep to a non-adjacent wall', () => {
    // w1 runs (0,0)→(6,1). Grid point (3, 0.6) is 0.099 m from it; (3, 0.7) is 0.197 m.
    const doc = poly([
      [0, 0],
      [6, 1],
      [6, 4],
      [0, 4],
    ]);
    expect(isRejection(moveCorner(doc, 'v3', { x: 3, z: 0.6 }))).toBe(true);
    expect(isRejection(moveCorner(doc, 'v3', { x: 3, z: 0.7 }))).toBe(false);
  });
});

describe('deleteCorner', () => {
  it('joins the two walls; the longer one keeps id and material', () => {
    const doc = poly(
      [
        [0, 0],
        [4, 0],
        [4, 4],
        [0.5, 4],
        [0, 3],
      ],
      ['a', 'b', 'c', 'short', 'long'],
    );
    const r = ok(deleteCorner(doc, 'v5'));
    expect(coords(r.doc)).toEqual([
      [0, 0],
      [4, 0],
      [4, 4],
      [0.5, 4],
    ]);
    expect(r.doc.walls.map((w) => w.id)).toEqual(['w1', 'w2', 'w3', 'w5']);
    expect(r.doc.walls[3].materialId).toBe('long');
    expect(r.keptWallId).toBe('w5');
    expect(r.removedWallId).toBe('w4');
  });

  it('on a tie the wall before the corner wins; triangles are allowed', () => {
    const square = poly([
      [0, 0],
      [4, 0],
      [4, 4],
      [0, 4],
    ]);
    const r = ok(deleteCorner(square, 'v3'));
    expect(coords(r.doc)).toEqual([
      [0, 0],
      [4, 0],
      [0, 4],
    ]);
    expect(r.doc.walls.map((w) => w.id)).toEqual(['w1', 'w2', 'w4']);
    expect(validate(r.doc)).toEqual([]);
  });

  it('rejects deleting a triangle corner or a corner whose removal breaks the room', () => {
    const tri = poly([
      [0, 0],
      [4, 0],
      [0, 4],
    ]);
    expect(canDeleteCorner(tri, 'v1')).toBe(false);
    // The notch corner (3, 2) lies inside triangle (0,6)-(0,0)-(6,0), so the joined wall would cross it.
    const notched = poly([
      [0, 0],
      [6, 0],
      [6, 6],
      [3, 2],
      [0, 6],
    ]);
    expect(validate(notched)).toEqual([]);
    expect(canDeleteCorner(notched, 'v1')).toBe(false);
    expect(canDeleteCorner(notched, 'v4')).toBe(true);
  });
});
