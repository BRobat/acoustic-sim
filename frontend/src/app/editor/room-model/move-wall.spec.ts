import { signedArea } from './geometry';
import { settleRoom } from './loops';
import { WallDragEnd, beginWallDrag, endWallDrag, moveWall } from './move-wall';
import { setSurfaceMaterial } from './room-props';
import { sliceWall } from './slice';
import { coords, lengths, ok, poly, rect, seqIds } from './room-test-utils';
import { RoomDoc, SliceLinks } from './types';
import { validate } from './validate';

/** One complete drag: begin, move to `d`, end. */
function drag(doc: RoomDoc, wallId: string, d: number, links: SliceLinks = []): WallDragEnd & { appliedD: number } {
  const start = ok(beginWallDrag(doc, wallId, seqIds('c')));
  const moved = moveWall(start.doc, wallId, d);
  return { ...endWallDrag(moved.doc, wallId, links), appliedD: moved.appliedD };
}

const U_SHAPE: [number, number][] = [
  [0, 0],
  [6, 0],
  [6, 4],
  [4, 4],
  [4, 2],
  [2, 2],
  [2, 4],
  [0, 4],
];

describe('moveWall on a rectangle', () => {
  it('moves both endpoints along the outward normal; perpendicular neighbours stretch', () => {
    const r = drag(rect(), 'w3', 1);
    expect(r.appliedD).toBe(1);
    expect(coords(r.doc)).toEqual([
      [0, 0],
      [6, 0],
      [6, 5],
      [0, 5],
    ]);
    expect(r.doc.walls.map((w) => w.id)).toEqual(['w1', 'w2', 'w3', 'w4']);
  });

  it('snaps the wall coordinate to the grid', () => {
    expect(moveWall(rect(), 'w3', 0.37).appliedD).toBe(0.4);
    expect(moveWall(rect(), 'w2', -0.04).appliedD).toBe(0);
  });

  it('lands on the grid even when the wall started off-grid (snap step changed)', () => {
    const doc = { ...poly([
      [0, 0],
      [6, 0],
      [6, 4.1],
      [0, 4.1],
    ]), snapStep: 0.25 };
    const r = moveWall(doc, 'w3', 0.2);
    expect(r.appliedD).toBe(0.15);
    expect(r.doc.vertices[2].z).toBe(4.25);
  });

  it('clamps when a perpendicular neighbour would get shorter than snapStep', () => {
    const r = moveWall(rect(), 'w3', -10);
    expect(r.appliedD).toBe(-3.9);
    expect(lengths(r.doc)).toEqual([6, 0.1, 6, 0.1]);
  });

  it('never flips a neighbour', () => {
    const r = moveWall(rect(), 'w2', -100);
    expect(r.doc.vertices[1].x).toBe(0.1);
  });

  it('a click without movement returns the same document', () => {
    const doc = rect();
    expect(moveWall(doc, 'w1', 0.01).doc).toBe(doc);
  });

  it('reuses unchanged parts', () => {
    const doc = rect();
    const r = moveWall(doc, 'w1', 1);
    expect(r.doc.floor).toBe(doc.floor);
    expect(r.doc.walls).toBe(doc.walls);
    expect(r.doc.sources).toBe(doc.sources);
    expect(r.doc.vertices[2]).toBe(doc.vertices[2]);
  });
});

describe('moveWall clearance', () => {
  it('keeps snapStep clearance from a non-adjacent wall', () => {
    // w5 is the bottom of the notch at z = 2; moving it inward runs towards w1 at z = 0.
    const r = moveWall(poly(U_SHAPE), 'w5', -10);
    expect(r.appliedD).toBe(-1.9);
    expect(r.doc.vertices[4].z).toBe(0.1);
  });

  it('squeezing a notch shut: the drag stops where its sides meet back to back (spec §3.9)', () => {
    // w4 is the right side of the notch (x = 4); moving it out (−x) brings it onto w6 at x = 2.
    const r = moveWall(poly(U_SHAPE), 'w4', 10);
    expect(r.appliedD).toBe(2);
    expect(r.doc.vertices[3].x).toBe(2);
    // Cancelling the back-to-back sides removes the notch.
    expect(coords(ok(settleRoom(r.doc)))).toEqual([
      [0, 0],
      [6, 0],
      [6, 4],
      [2, 4],
      [0, 4],
    ]);
  });

  it('can close a notch: neighbours collapse when the wall comes back in line', () => {
    const r = drag(poly(U_SHAPE), 'w5', 10);
    expect(r.appliedD).toBe(2);
    expect(coords(r.doc)).toEqual([
      [0, 0],
      [6, 0],
      [6, 4],
      [4, 4],
      [2, 4],
      [0, 4],
    ]);
    // Not from a slice → the collinear walls stay separate.
    expect(r.doc.walls.map((w) => w.id)).toEqual(['w1', 'w2', 'w3', 'w5', 'w7', 'w8']);
    expect(validate(r.doc)).toEqual([]);
  });
});

describe('slice + drag (L shape)', () => {
  const sliced = () => {
    const s = ok(sliceWall(rect(), 'w3', seqIds('n')));
    return { doc: s.doc, links: [s.link] as SliceLinks, second: s.newWallId };
  };

  it('inserts a connector for a collinear neighbour', () => {
    const { doc, second } = sliced();
    const start = ok(beginWallDrag(doc, second, seqIds('c')));
    expect(start.connectors).toEqual([{ wallId: 'c2', vertexId: 'c1' }]);
    expect(lengths(start.doc)).toEqual([6, 4, 3, 0, 3, 4]);
    expect(start.doc.walls[3].materialId).toBe(doc.walls[3].materialId);
  });

  it('dragging the second half down makes an L with a connector', () => {
    const { doc, links, second } = sliced();
    const r = drag(doc, second, -1, links);
    expect(coords(r.doc)).toEqual([
      [0, 0],
      [6, 0],
      [6, 4],
      [3, 4],
      [3, 3],
      [0, 3],
    ]);
    expect(r.doc.walls.map((w) => w.id)).toEqual(['w1', 'w2', 'w3', 'c2', 'n2', 'w4']);
    expect(r.wallId).toBe(second);
    expect(validate(r.doc)).toEqual([]);
  });

  it('dragging the first half inserts the connector after it', () => {
    const { doc, links } = sliced();
    const r = drag(doc, 'w3', 1, links);
    expect(coords(r.doc)).toEqual([
      [0, 0],
      [6, 0],
      [6, 5],
      [3, 5],
      [3, 4],
      [0, 4],
    ]);
    expect(r.doc.walls.map((w) => w.id)).toEqual(['w1', 'w2', 'w3', 'c2', 'n2', 'w4']);
  });

  it('round trip in one drag: slice, move out, move back ⇒ the original rectangle', () => {
    const { doc, links, second } = sliced();
    const start = ok(beginWallDrag(doc, second, seqIds('c')));
    const out = moveWall(start.doc, second, -1);
    expect(out.appliedD).toBe(-1);
    const back = moveWall(start.doc, second, 0);
    const end = endWallDrag(back.doc, second, links);
    expect(end.doc).toEqual(rect());
    expect(end.wallId).toBe('w3');
    expect(end.sliceLinks).toEqual([]);
  });

  it('round trip across two drags: the connector collapses and the halves merge', () => {
    const { doc, links, second } = sliced();
    const first = drag(doc, second, -1, links);
    const backAgain = drag(first.doc, second, 1, first.sliceLinks);
    expect(backAgain.appliedD).toBe(1);
    expect(backAgain.doc).toEqual(rect());
  });

  it('the first half round-trips too', () => {
    const { doc, links } = sliced();
    const first = drag(doc, 'w3', 1, links);
    const back = drag(first.doc, 'w3', -1, first.sliceLinks);
    expect(back.doc).toEqual(rect());
  });

  it('halves with different materials stay split', () => {
    const { doc, links, second } = sliced();
    const glass = ok(setSurfaceMaterial(doc, second, 'mat-glass'));
    const start = ok(beginWallDrag(glass, second, seqIds('c')));
    const back = moveWall(start.doc, second, 0);
    const end = endWallDrag(back.doc, second, links);
    expect(end.doc).toEqual(glass);
    expect(end.doc.walls.length).toBe(5);
  });

  it('collinear walls that did not come from the same slice are not merged', () => {
    const { doc, second } = sliced();
    const start = ok(beginWallDrag(doc, second, seqIds('c')));
    const end = endWallDrag(start.doc, second, []);
    expect(end.doc).toEqual(doc);
  });

  it('a connector can only shrink to zero, not past it', () => {
    const { doc, links, second } = sliced();
    const first = drag(doc, second, -1, links);
    const r = drag(first.doc, second, 3, first.sliceLinks);
    // Back in line at z = 4 is allowed; further would flip the connector.
    expect(r.appliedD).toBe(1);
  });

  it('the moved half stops on the opposite wall, where they cancel (spec §3.9)', () => {
    const { doc, links, second } = sliced();
    const r = drag(doc, second, -10, links);
    expect(r.appliedD).toBe(-4);
    const settled = ok(settleRoom(r.doc));
    expect(validate(settled).map((i) => i.code)).toEqual(['placement.outside_room']); // the source was in that half
    expect(Math.abs(signedArea(settled.vertices))).toBe(12); // the squeezed half is gone
  });
});
