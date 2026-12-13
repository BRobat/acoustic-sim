import { analyseRoomDoc } from '../../acoustics/from-room-doc';
import { libraryMaterial } from '../../acoustics/material-library';
import { BUILT_IN } from '../../core/api/built-in-materials';
import { QuickRoomInput, quickRoomDoc } from './quick-room';
import { ok, seqIds } from './room-test-utils';
import { roomToJson } from './serialize';
import { isRejection } from './types';
import { validate } from './validate';

const living: QuickRoomInput = {
  length: 5,
  width: 4,
  height: 2.6,
  floorMaterialId: BUILT_IN.parquet,
  wallMaterialId: BUILT_IN.plaster,
  ceilingMaterialId: BUILT_IN.plaster,
  openings: [
    { kind: 'window', wall: 0, width: 2.5, height: 1.6, materialId: BUILT_IN.glass },
    { kind: 'door', wall: 2, width: 0.9, height: 1.9, sill: 0, materialId: BUILT_IN.woodPanel },
  ],
};

describe('quickRoomDoc', () => {
  it('builds a valid rectangular room with openings', () => {
    const doc = ok(quickRoomDoc(living, seqIds('q')));
    expect(doc.vertices.map((v) => [v.x, v.z])).toEqual([
      [0, 0],
      [5, 0],
      [5, 4],
      [0, 4],
    ]);
    expect(doc.height).toBe(2.6);
    expect(doc.walls[0].openings?.[0]).toMatchObject({
      kind: 'window',
      offset: 1.25,
      sill: 0.9,
      width: 2.5,
      height: 1.6,
    });
    expect(doc.walls[2].openings?.[0]).toMatchObject({ kind: 'door', offset: 2.05, sill: 0 });
    expect(validate(doc).filter((i) => i.blocking)).toEqual([]);
    expect(roomToJson(doc).schemaVersion).toBe(5);
  });

  it('matches the hand-checked living-room reference case (shared/reference-cases/rt60/03) without air', () => {
    // Same room as reference case 03: 4 m² glass window, 1.8 m² plywood door (0.9 × 2.0), plaster, parquet.
    const doc = ok(
      quickRoomDoc(
        { ...living, openings: [living.openings[0], { ...living.openings[1], height: 2 }] },
        seqIds('q'),
      ),
    );
    const a = analyseRoomDoc(doc, (id) => libraryMaterial(id)?.absorption);
    if (!a.ok) throw new Error('expected ok');
    expect(a.result.volume).toBeCloseTo(52, 9);
    expect(a.result.totalSurfaceArea).toBeCloseTo(86.8, 9);
    expect(a.result.surfaceAbsorptionArea.map((x) => +x.toFixed(6))).toEqual([
      3.497, 3.111, 3.646, 3.672, 4.1, 4.808,
    ]);
  });

  it('spreads several openings along a wall', () => {
    const doc = ok(
      quickRoomDoc(
        {
          ...living,
          openings: [
            { kind: 'window', wall: 0, width: 1, height: 1.5, materialId: BUILT_IN.glass },
            { kind: 'window', wall: 0, width: 1, height: 1.5, materialId: BUILT_IN.glass },
          ],
        },
        seqIds('q'),
      ),
    );
    expect(doc.walls[0].openings?.map((o) => o.offset)).toEqual([0.75, 3.25]);
  });

  it('rejects impossible input with a reason', () => {
    expect(isRejection(quickRoomDoc({ ...living, length: 0.5 }))).toBe(true);
    expect(isRejection(quickRoomDoc({ ...living, height: 0.2 }))).toBe(true);
    const tooWide = quickRoomDoc({
      ...living,
      openings: [{ kind: 'window', wall: 1, width: 5, height: 1, materialId: BUILT_IN.glass }],
    });
    expect(isRejection(tooWide) && tooWide.reason).toMatch(/Wall 2/);
    const tooTall = quickRoomDoc({
      ...living,
      openings: [{ kind: 'door', wall: 1, width: 0.9, height: 3, materialId: BUILT_IN.woodPanel }],
    });
    expect(isRejection(tooTall)).toBe(true);
  });
});
