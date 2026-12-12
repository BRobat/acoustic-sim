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

  it('never guesses a missing material', () => {
    const r = reverbInputFromDoc(
      { ...doc, floor: { id: 'f', materialId: 'unknown' } },
      absorptionOf,
    );
    expect(r).toEqual({ ok: false, missingMaterialIds: ['unknown'] });
  });
});
