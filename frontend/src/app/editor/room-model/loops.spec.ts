import { deleteCorner, mergeWall, moveCorner } from './corners';
import { hasBackToBack, locateWall, roomValid, settleRoom, wallInfo } from './loops';
import { beginWallDrag, endWallDrag, moveWall } from './move-wall';
import { setSurfaceMaterial } from './room-props';
import { roomFromJson, roomToJson } from './serialize';
import { sliceWall } from './slice';
import { coords, ok, poly, rect, seqIds } from './room-test-utils';
import { RoomDoc, WallLoop, isRejection } from './types';
import { validate } from './validate';

const codes = (doc: RoomDoc) => validate(doc).map((i) => i.code);

/** A clockwise hole from (x, z) corners, walls h1..hn, vertices hv1..hvn. */
function hole(corners: [number, number][], prefix = 'h'): WallLoop {
  return {
    vertices: corners.map(([x, z], i) => ({ id: `${prefix}v${i + 1}`, x, z })),
    walls: corners.map((_, i) => ({ id: `${prefix}${i + 1}`, materialId: 'mat-plaster' })),
  };
}

const loopCoords = (l: WallLoop) => l.vertices.map((v) => [v.x, v.z]);

/** 10 × 8 room with a notch hanging from the top wall: a 1 m neck (x 4–5) and a 3 × 2 m head. */
function mushroom(): RoomDoc {
  return poly([
    [0, 0],
    [10, 0],
    [10, 8],
    [5, 8],
    [5, 6], // w4: neck, right side
    [6, 6],
    [6, 4],
    [3, 4],
    [3, 6],
    [4, 6],
    [4, 8], // w10: neck, left side (from (4,6) up to (4,8))
    [0, 8],
  ]);
}

/** Drags a wall the way the editor does: begin, move, end, then cancel back-to-back walls. */
function drag(doc: RoomDoc, wallId: string, d: number): { doc: RoomDoc; applied: number } {
  const start = ok(beginWallDrag(doc, wallId, seqIds('c')));
  const moved = moveWall(start.doc, wallId, d);
  const end = endWallDrag(moved.doc, wallId, []);
  return { doc: ok(settleRoom(end.doc, seqIds('n'))), applied: moved.appliedD };
}

/** The mushroom with its neck squeezed shut: a 3 × 2 column inside a 10 × 8 room. */
function withColumn(): RoomDoc {
  return drag(mushroom(), 'w10', 1).doc;
}

describe('wall loops: creating a column (spec §3.9)', () => {
  it('squeezing a notch neck shut splits off a hole', () => {
    const { doc, applied } = drag(mushroom(), 'w10', 3);
    expect(applied).toBe(1); // stops where the neck walls meet, never passes through
    expect(coords(doc)).toEqual([
      [0, 0],
      [10, 0],
      [10, 8],
      [5, 8],
      [0, 8],
    ]);
    expect(doc.holes.length).toBe(1);
    expect(loopCoords(doc.holes[0])).toEqual([
      [5, 6],
      [6, 6],
      [6, 4],
      [3, 4],
      [3, 6],
    ]);
    expect(doc.walls.map((w) => w.id)).toEqual(['w1', 'w2', 'w3', 'w11', 'w12']);
    expect(doc.holes[0].walls.map((w) => w.id)).toEqual(['w5', 'w6', 'w7', 'w8', 'w9']);
    expect(validate(doc)).toEqual([]);
    expect(roomValid(doc)).toBe(true);
  });

  it('the drag preview keeps the walls back to back until the drag ends', () => {
    const start = ok(beginWallDrag(mushroom(), 'w10'));
    const moved = moveWall(start.doc, 'w10', 1);
    expect(hasBackToBack(moved.doc)).toBe(true);
    expect(moved.doc.holes).toEqual([]);
  });

  it('the hole has outward normals pointing into the column', () => {
    const doc = withColumn();
    // Hole wall w7 runs (6,4) → (3,4): the column is above it (+z), the air below.
    expect(wallInfo(doc, 'w7')!.normal).toEqual({ x: 0, z: 1 });
    expect(locateWall(doc, 'w7')).toEqual({ loop: 1, index: 2 });
  });

  it('a column wall dragged onto the outer wall joins it again (partial overlap keeps the rest)', () => {
    const col = withColumn();
    // Merge the collinear top walls of the column first so the top can move as one wall.
    const merged = ok(mergeWall(col, 'w9', 'next')).doc; // (3,6)→(6,6), w9 is the longer one
    // The column's top (z = 6) moves up 2 m (against its normal) onto the outer top wall at z = 8.
    const { doc, applied } = drag(merged, 'w9', -5);
    expect(applied).toBe(-2);
    expect(doc.holes).toEqual([]);
    expect(coords(doc)).toEqual([
      [0, 0],
      [10, 0],
      [10, 8],
      [6, 8],
      [6, 4],
      [3, 4],
      [3, 8],
      [0, 8],
    ]);
    // w11 ran (5,8) → (0,8): its piece (3,8) → (0,8) survives and keeps the id; w3 (10,8) → (5,8)
    // lost (6,8) → (5,8) to the overlap and keeps its id.
    expect(doc.walls.map((w) => w.id)).toEqual(['w1', 'w2', 'w3', 'w6', 'w7', 'w8', 'w11', 'w12']);
    expect(validate(doc)).toEqual([]);
  });

  it('a column squeezed flat disappears', () => {
    const doc = { ...rect(), holes: [hole([[2, 2], [2, 3], [4, 3], [4, 2]])] };
    expect(validate(doc)).toEqual([]);
    // h1 runs (2,2) → (2,3); its normal points +x into the column; 2 m squeezes it onto h3.
    const r = drag(doc, 'h1', 2);
    expect(r.applied).toBe(2);
    expect(r.doc.holes).toEqual([]);
    expect(coords(r.doc)).toEqual(coords(rect()));
  });

  it('partial overlap: leftover pieces keep the material and the longest keeps the id', () => {
    const outer = poly(
      [
        [0, 0],
        [10, 0],
        [10, 8],
        [0, 8],
      ],
      ['a', 'b', 'top', 'd'],
    );
    // A clockwise hole whose top wall (3,8) → (5,8) lies back to back on the outer top wall.
    const doc = { ...outer, holes: [hole([[3, 6], [3, 8], [5, 8], [5, 6]])] };
    const out = ok(settleRoom(doc, seqIds('n')));
    expect(out.holes).toEqual([]);
    expect(coords(out)).toEqual([
      [0, 0],
      [10, 0],
      [10, 8],
      [5, 8],
      [5, 6],
      [3, 6],
      [3, 8],
      [0, 8],
    ]);
    expect(out.walls.map((w) => w.id)).toEqual(['w1', 'w2', 'w3', 'h3', 'h4', 'h1', 'n1', 'w4']);
    expect(out.walls.map((w) => w.materialId)).toEqual(['a', 'b', 'top', 'mat-plaster', 'mat-plaster', 'mat-plaster', 'top', 'd']);
  });

  it('settleRoom leaves a room without back-to-back walls untouched', () => {
    const doc = withColumn();
    expect(settleRoom(doc)).toBe(doc);
  });

  it('rejects a result where loops would touch at a single point', () => {
    // Hole A's top lies on the outer top wall (so it becomes a notch); hole C touches A's corner (2,3).
    const doc = {
      ...rect(),
      holes: [hole([[1, 3], [1, 4], [2, 4], [2, 3]], 'a'), hole([[2, 2], [2, 3], [3, 3], [3, 2]], 'c')],
    };
    expect(isRejection(settleRoom(doc))).toBe(true);
  });
});

describe('wall loops: editing column walls', () => {
  it('slices, moves and re-materials a hole wall', () => {
    const doc = withColumn();
    const s = ok(sliceWall(doc, 'w7', seqIds('s'))); // (6,4) → (3,4), 3 m
    expect(loopCoords(s.doc.holes[0])).toEqual([
      [5, 6],
      [6, 6],
      [6, 4],
      [4.5, 4],
      [3, 4],
      [3, 6],
    ]);
    expect(s.doc.walls).toBe(doc.walls);

    // Move the column's bottom wall (z = 4) down 1 m (against its normal, which points into the column).
    const moved = drag(doc, 'w7', -1).doc;
    expect(loopCoords(moved.holes[0])).toEqual([
      [5, 6],
      [6, 6],
      [6, 3],
      [3, 3],
      [3, 6],
    ]);
    expect(validate(moved)).toEqual([]);

    const painted = ok(setSurfaceMaterial(doc, 'w7', 'mat-wood'));
    expect(painted.holes[0].walls[2].materialId).toBe('mat-wood');
  });

  it('pushing the outer wall onto a column turns the column into a notch', () => {
    const r = drag(withColumn(), 'w1', -10); // w1 at z = 0 moves up onto the column's bottom (z = 4)
    expect(r.applied).toBe(-4);
    expect(r.doc.holes).toEqual([]);
    expect(validate(r.doc)).toEqual([]);
  });

  it('keeps snapStep clearance from a column corner that is not back to back', () => {
    const room = poly([
      [0, 0],
      [10, 0],
      [10, 8],
      [0, 8],
    ]);
    const doc = { ...room, holes: [hole([[5, 3], [4, 4], [5, 5], [6, 4]])] }; // a diamond, lowest corner (5,3)
    const r = drag(doc, 'w1', -10);
    expect(r.applied).toBe(-2.9);
    expect(r.doc.holes.length).toBe(1);
  });

  it('moves and deletes column corners', () => {
    const doc = withColumn();
    const moved = ok(moveCorner(doc, 'v7', { x: 6, z: 3 })); // hole corner (6,4) → (6,3): w7 becomes angled
    expect(loopCoords(moved.holes[0])[2]).toEqual([6, 3]);
    expect(validate(moved)).toEqual([]);
    // Touching the outer wall is rejected; one snapStep away is fine.
    expect(isRejection(moveCorner(doc, 'v7', { x: 10, z: 4 }))).toBe(true);
    expect(isRejection(moveCorner(doc, 'v7', { x: 9.9, z: 4 }))).toBe(false);

    const del = ok(deleteCorner(doc, 'v5')); // (5,6) sits between the collinear top walls w9 and w5
    expect(del.keptWallId).toBe('w9');
    expect(loopCoords(del.doc.holes[0])).toEqual([
      [6, 6],
      [6, 4],
      [3, 4],
      [3, 6],
    ]);
  });
});

describe('mergeWall', () => {
  it('collinear halves become one wall again; the longer (or, on a tie, the earlier) wins', () => {
    const s = ok(sliceWall(rect(), 'w1', seqIds('s')));
    const m = ok(mergeWall(s.doc, s.newWallId, 'previous'));
    expect(coords(m.doc)).toEqual(coords(rect()));
    expect(m.keptWallId).toBe('w1');
  });

  it('non-collinear neighbours are joined by a straight wall', () => {
    const m = ok(mergeWall(rect(), 'w1', 'next'));
    expect(coords(m.doc)).toEqual([
      [0, 0],
      [6, 4],
      [0, 4],
    ]);
    expect(m.keptWallId).toBe('w1'); // 6 m beats 4 m
    expect(m.removedWallId).toBe('w2');
  });

  it('is rejected for a triangle', () => {
    const tri = ok(mergeWall(rect(), 'w1', 'next')).doc;
    expect(isRejection(mergeWall(tri, 'w1', 'next'))).toBe(true);
  });
});

describe('validation with holes', () => {
  const room = () => poly([
    [0, 0],
    [10, 0],
    [10, 8],
    [0, 8],
  ]);

  it('flags a hole outside the room, a hole touching the outer wall and an anticlockwise hole', () => {
    expect(codes({ ...room(), holes: [hole([[12, 2], [12, 3], [13, 3], [13, 2]])] })).toContain('geometry.hole_outside');
    expect(codes({ ...room(), holes: [hole([[0, 2], [0, 3], [1, 3], [1, 2]])] })).toContain('geometry.self_intersection');
    const ccw = validate({ ...room(), holes: [hole([[2, 2], [3, 2], [3, 3], [2, 3]])] });
    expect(ccw.find((i) => i.code === 'geometry.orientation')).toMatchObject({
      ids: ['h1', 'h2', 'h3', 'h4'],
      message: 'Column 1: corners must be ordered clockwise',
    });
    const outside = validate({ ...room(), holes: [hole([[12, 2], [12, 3], [13, 3], [13, 2]])] });
    expect(outside.find((i) => i.code === 'geometry.hole_outside')?.ids).toEqual(['h1', 'h2', 'h3', 'h4']);
  });

  it('a source inside a column is outside the room', () => {
    const doc = {
      ...room(),
      holes: [hole([[2, 2], [2, 4], [4, 4], [4, 2]])],
      sources: [{ ...rect().sources[0], position: { x: 3, y: 1.5, z: 3 } }],
    };
    expect(codes(doc)).toContain('placement.outside_room');
  });
});

describe('serialization', () => {
  it('rooms without columns stay schemaVersion 1 without holes', () => {
    const json = roomToJson(rect());
    expect(json.schemaVersion).toBe(1);
    expect('holes' in json).toBe(false);
    expect(roomFromJson(json)).toEqual(rect());
  });

  it('rooms with columns are schemaVersion 2', () => {
    const doc = withColumn();
    const json = roomToJson(doc);
    expect(json.schemaVersion).toBe(2);
    expect(roomFromJson(json)).toEqual({ ...doc, schemaVersion: 2 });
  });
});
