import { Furniture } from '../editor/room-model/types';
import { createDefaultRoom } from '../editor/room-model/default-room';
import { reverbInputFromDoc } from './from-room-doc';
import { libraryMaterial } from './material-library';
import { estimateReverb } from './reverb';
import { BUILT_IN } from '../core/api/built-in-materials';

const absorptionOf = (id: string) => libraryMaterial(id)?.absorption;

describe('reverbInputFromDoc', () => {
  const doc = createDefaultRoom({
    wallMaterialId: BUILT_IN.plaster,
    floorMaterialId: BUILT_IN.parquet,
    ceilingMaterialId: BUILT_IN.plaster,
  });

  it('turns the default 6 × 4 × 3 m room into areas and a volume', () => {
    const r = reverbInputFromDoc(doc, absorptionOf);
    if (!r.ok) throw new Error('expected ok');
    expect(r.input.volume).toBeCloseTo(72, 9);
    expect(r.input.surfaces.reduce((s, x) => s + x.area, 0)).toBeCloseTo(108, 9);
    expect(r.input.airAttenuationPerMetre?.length).toBe(6);
  });

  it('gives the same answer as summing the areas by hand', () => {
    const r = reverbInputFromDoc(doc, absorptionOf);
    if (!r.ok) throw new Error('expected ok');
    const t = estimateReverb({ ...r.input, airAttenuationPerMetre: undefined });
    // 500 Hz: parquet 24 m² × 0.07 + plaster (24 + 60) m² × 0.02 = 1.68 + 1.68 = 3.36 m²
    expect(t.absorptionArea[2]).toBeCloseTo(3.36, 9);
    expect(t.sabine[2]).toBeCloseTo((0.161 * 72) / 3.36, 9);
  });

  it('a window replaces part of the wall: same total area, different absorption', () => {
    const withWindow = {
      ...doc,
      walls: doc.walls.map((w, i) =>
        i === 0
          ? {
              ...w,
              openings: [
                {
                  id: 'win',
                  kind: 'window' as const,
                  materialId: BUILT_IN.glass,
                  offset: 1,
                  sill: 1,
                  width: 2,
                  height: 2,
                },
              ],
            }
          : w,
      ),
    };
    const a = reverbInputFromDoc(doc, absorptionOf);
    const b = reverbInputFromDoc(withWindow, absorptionOf);
    if (!a.ok || !b.ok) throw new Error('expected ok');
    const area = (x: typeof a.input) => x.surfaces.reduce((s, y) => s + y.area, 0);
    expect(area(b.input)).toBeCloseTo(area(a.input), 9);
    expect(b.input.surfaces.find((s) => s.id === 'win')?.area).toBe(4);
    // 500 Hz: 4 m² change from plaster (0.02) to glass (0.18) adds 0.64 m².
    const ta = estimateReverb(a.input);
    const tb = estimateReverb(b.input);
    expect(tb.absorptionArea[2] - ta.absorptionArea[2]).toBeCloseTo(0.64, 9);
  });

  it('never guesses a missing material', () => {
    const r = reverbInputFromDoc(
      { ...doc, floor: { id: 'f', materialId: 'unknown' } },
      absorptionOf,
    );
    expect(r).toEqual({ ok: false, missingMaterialIds: ['unknown'] });
  });
});

it('counts one measured box once, preserves untyped faces and never guesses an unrated object', () => {
  const doc = createDefaultRoom({
    wallMaterialId: BUILT_IN.plaster,
    floorMaterialId: BUILT_IN.parquet,
    ceilingMaterialId: BUILT_IN.plaster,
  });
  const box = {
    id: 'a',
    name: 'Seat',
    x: 2,
    z: 2,
    width: 1,
    height: 1,
    depth: 1,
    yawDeg: 0,
    materialId: BUILT_IN.plaster,
  };
  const typed = { ...box, furnishingType: 'armchair' };
  const rating = { source: 'fixture', absorptionArea: [1, 2, 3, 4, 5, 6] };
  const run = (f: Furniture) => {
    const r = reverbInputFromDoc({ ...doc, furniture: [f] }, absorptionOf);
    if (!r.ok) throw Error('missing');
    return estimateReverb(r.input);
  };
  expect(run(box).totalSurfaceArea).toBeCloseTo(113);
  expect(run(typed).objectAbsorptionArea[2]).toBe(0);
  const measured = run({ ...typed, rating });
  expect(measured.totalSurfaceArea).toBeCloseTo(108);
  expect(measured.volume).toBeCloseTo(71);
  expect(measured.absorptionArea[2]).toBeCloseTo(3.36 + 3);
});
