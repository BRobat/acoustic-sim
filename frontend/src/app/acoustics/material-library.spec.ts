import { BUILT_IN } from '../core/api/built-in-materials';
import { MATERIAL_LIBRARY, citationOf, libraryMaterial, libraryProblems } from './material-library';

describe('material library (shared/materials/library.json)', () => {
  it('has no problems: unique ids and keys, 6 bands in range, every entry cites a known reference', () => {
    expect(libraryProblems(MATERIAL_LIBRARY)).toEqual([]);
  });

  it('keeps every fixed built-in id the editor and stored rooms rely on', () => {
    for (const id of Object.values(BUILT_IN)) expect(libraryMaterial(id), id).toBeDefined();
  });

  it('builds a readable citation', () => {
    const glass = libraryMaterial(BUILT_IN.glass)!;
    expect(citationOf(glass)).toContain('Master Handbook of Acoustics');
    expect(citationOf(glass)).toContain('Glass, ordinary window');
  });

  it('reports problems in a bad library', () => {
    const bad = {
      ...MATERIAL_LIBRARY,
      materials: [
        { ...MATERIAL_LIBRARY.materials[0], absorption: [0.1, 1.2, 0.1, 0.1, 0.1, 0.1] },
        { ...MATERIAL_LIBRARY.materials[0], source: { ref: 'nowhere', item: 'x' } },
      ],
    };
    const problems = libraryProblems(bad);
    expect(problems.some((p) => p.includes('absorption'))).toBe(true);
    expect(problems.some((p) => p.includes('duplicate id'))).toBe(true);
    expect(problems.some((p) => p.includes("unknown reference 'nowhere'"))).toBe(true);
  });
});
