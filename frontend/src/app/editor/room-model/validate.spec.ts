import { createDefaultRoom } from './default-room';
import { coords, poly, rect } from './room-test-utils';
import { RoomDoc } from './types';
import { MaterialInfo, validate } from './validate';

const codes = (doc: RoomDoc, materials?: MaterialInfo[]) => validate(doc, materials).map((i) => i.code);

const SQUARE: [number, number][] = [
  [0, 0],
  [4, 0],
  [4, 4],
  [0, 4],
];

describe('validate', () => {
  it('the default room is valid', () => {
    const doc = createDefaultRoom({ wallMaterialId: 'a', floorMaterialId: 'b', ceilingMaterialId: 'a' });
    expect(validate(doc)).toEqual([]);
    expect(coords(doc)).toEqual(coords(rect()));
  });

  it('G1: too few vertices / wall count mismatch', () => {
    expect(codes(poly(SQUARE.slice(0, 2)))).toContain('geometry.too_few_vertices');
    expect(codes(poly(SQUARE.slice(0, 3)))).not.toContain('geometry.too_few_vertices'); // triangles are fine (v1.1)
    const doc = poly(SQUARE);
    expect(codes({ ...doc, walls: doc.walls.slice(1) })).toContain('geometry.wall_count_mismatch');
  });

  it('angled walls are valid (G2 dropped in v1.1)', () => {
    const doc = poly([
      [0, 0],
      [4, 0],
      [4, 4],
      [0.5, 4],
      [0, 3],
    ]);
    expect(validate(doc)).toEqual([]);
  });

  it('G5: an angled neighbour folding back onto its wall is a self-intersection', () => {
    const doc = poly([
      [0, 0],
      [4, 4],
      [2, 2],
      [0, 4],
    ]);
    expect(codes(doc)).toContain('geometry.self_intersection');
  });

  it('G3: wall too short', () => {
    const doc = poly([
      [0, 0],
      [4, 0],
      [4, 4],
      [4, 4],
      [0, 4],
    ]);
    expect(validate(doc).find((i) => i.code === 'geometry.wall_too_short')?.ids).toEqual(['w3']);
  });

  it('G4: off grid', () => {
    const doc = poly([
      [0, 0],
      [4.05, 0],
      [4.05, 4],
      [0, 4],
    ]);
    const issue = validate(doc).find((i) => i.code === 'geometry.off_grid');
    expect(issue?.ids).toEqual(['v2', 'w1', 'w2']);
  });

  it('G5: self intersection', () => {
    // A bow-tie-like rectilinear loop where w1 crosses w5.
    const doc = poly([
      [0, 0],
      [4, 0],
      [4, 2],
      [2, 2],
      [2, -1],
      [1, -1],
      [1, 4],
      [0, 4],
    ]);
    expect(codes(doc)).toContain('geometry.self_intersection');
  });

  it('G5: adjacent walls folding back on themselves', () => {
    const doc = poly([
      [0, 0],
      [4, 0],
      [2, 0],
      [2, 4],
      [0, 4],
    ]);
    expect(codes(doc)).toContain('geometry.self_intersection');
  });

  it('G6: orientation', () => {
    expect(codes(poly([...SQUARE].reverse()))).toContain('geometry.orientation');
  });

  it('G7: height out of range', () => {
    expect(codes({ ...poly(SQUARE), height: 0.3 })).toContain('geometry.height_out_of_range');
    expect(codes({ ...poly(SQUARE), height: 60 })).toContain('geometry.height_out_of_range');
  });

  it('G8: collinear consecutive walls are allowed', () => {
    const doc = poly([
      [0, 0],
      [2, 0],
      [4, 0],
      [4, 4],
      [0, 4],
    ]);
    expect(validate(doc)).toEqual([]);
  });

  it('G9: panels must be empty', () => {
    expect(codes({ ...poly(SQUARE), panels: [{}] })).toContain('geometry.panels_not_supported');
  });

  it('S1: outside room, too close, above the ceiling', () => {
    const base = rect();
    const at = (x: number, y: number, z: number): RoomDoc => ({
      ...base,
      receivers: [{ id: 'r', name: 'R', position: { x, y, z } }],
    });
    expect(validate(at(7, 1, 1))[0]).toMatchObject({ code: 'placement.outside_room', ids: ['r'] });
    expect(codes(at(3, 3.5, 2))).toEqual(['placement.outside_room']);
    expect(codes(at(0.05, 1, 2))).toEqual(['placement.too_close_to_surface']);
    expect(codes(at(3, 2.95, 2))).toEqual(['placement.too_close_to_surface']);
    expect(codes(at(0.1, 1, 2))).toEqual([]);
  });

  it('S2: custom spectrum needs 6 bands', () => {
    const base = rect();
    const src = base.sources[0];
    const doc = { ...base, sources: [{ ...src, level: { ...src.level, spectrum: 'Custom' as const, bandsDb: [1, 2] } }] };
    expect(codes(doc)).toEqual(['source.invalid_level']);
  });

  it('E1: environment out of range', () => {
    const base = rect();
    expect(codes({ ...base, environment: { ...base.environment, temperatureC: 80 } })).toEqual([
      'environment.out_of_range',
    ]);
    expect(codes({ ...base, environment: { ...base.environment, backgroundNoiseDb: [1] } })).toEqual([
      'environment.out_of_range',
    ]);
  });

  it('M1/M2: unknown or out-of-range materials', () => {
    const doc = rect();
    const good = { absorption: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1], scattering: 0.1 };
    expect(codes(doc, [{ id: 'mat-plaster', ...good }])).toEqual(['material.not_found']);
    expect(
      codes(doc, [
        { id: 'mat-plaster', ...good },
        { id: 'mat-parquet', absorption: [1, 0, 0, 0, 0, 0], scattering: 0 },
      ]),
    ).toEqual(['material.out_of_range']);
  });
});
