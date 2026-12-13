import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { bandsOf } from './bands';
import { estimateReverb, schroederFrequency, ReverbInput } from './reverb';
import { withOpenings } from './surfaces';

interface ReferenceCase {
  name: string;
  input: ReverbInput;
  expected: { absorptionArea: number[]; sabine: number[]; eyring: number[] };
  toleranceSeconds: number;
}

/** Repo root, found from the test's working directory (frontend/). */
const CASES_DIR = resolve(process.cwd(), '..', 'shared', 'reference-cases', 'rt60');
const cases: ReferenceCase[] = readdirSync(CASES_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(CASES_DIR, f), 'utf8')) as ReferenceCase);

describe('estimateReverb: hand-checked reference cases (shared/reference-cases/rt60)', () => {
  it('finds the cases', () => {
    expect(cases.length).toBeGreaterThanOrEqual(4);
  });

  for (const c of cases) {
    it(c.name, () => {
      const r = estimateReverb(c.input);
      for (let b = 0; b < 6; b++) {
        expect(r.absorptionArea[b]).toBeCloseTo(c.expected.absorptionArea[b], 9);
        expect(Math.abs(r.sabine[b] - c.expected.sabine[b])).toBeLessThanOrEqual(
          c.toleranceSeconds,
        );
        expect(Math.abs(r.eyring[b] - c.expected.eyring[b])).toBeLessThanOrEqual(
          c.toleranceSeconds,
        );
      }
    });
  }
});

describe('estimateReverb: properties', () => {
  const room: ReverbInput = {
    volume: 50,
    surfaces: [{ id: 'all', area: 85, absorption: bandsOf(0.2) }],
  };

  it('Eyring is shorter than Sabine, and they agree as absorption goes to zero', () => {
    const r = estimateReverb(room);
    expect(r.eyring[0]).toBeLessThan(r.sabine[0]);
    const low = estimateReverb({
      ...room,
      surfaces: [{ id: 'all', area: 85, absorption: bandsOf(0.001) }],
    });
    // Eyring / Sabine = ᾱ / −ln(1 − ᾱ) ≈ 1 − ᾱ/2
    expect(low.eyring[0] / low.sabine[0]).toBeCloseTo(1 - 0.001 / 2, 6);
  });

  it('air absorption shortens the reverberation, most at high frequencies', () => {
    const without = estimateReverb(room);
    const withAir = estimateReverb({
      ...room,
      airAttenuationPerMetre: [0.0001, 0.0003, 0.0006, 0.0011, 0.0023, 0.0068],
    });
    expect(withAir.sabine[5]).toBeLessThan(without.sabine[5]);
    expect(without.sabine[5] - withAir.sabine[5]).toBeGreaterThan(
      without.sabine[0] - withAir.sabine[0],
    );
  });

  it('reports each contribution, and they add up to the absorption area', () => {
    const r = estimateReverb({
      volume: 30,
      surfaces: [
        { id: 'a', area: 10, absorption: bandsOf(0.1) },
        { id: 'b', area: 20, absorption: bandsOf(0.3) },
      ],
      objects: [{ id: 'sofa', count: 1, absorptionArea: bandsOf(1.5) }],
    });
    expect(r.contributions.map((c) => [c.id, c.kind, c.absorptionArea[0]])).toEqual([
      ['a', 'surface', 1],
      ['b', 'surface', 6],
      ['sofa', 'object', 1.5],
    ]);
    expect(r.absorptionArea[0]).toBeCloseTo(8.5, 12);
    expect(r.meanAbsorption[0]).toBeCloseTo(7 / 30, 12);
  });

  it('an object with count 0 changes nothing', () => {
    const base = estimateReverb(room);
    const zero = estimateReverb({
      ...room,
      objects: [{ id: 'x', count: 0, absorptionArea: bandsOf(5) }],
    });
    expect(zero.sabine).toEqual(base.sabine);
    expect(zero.eyring).toEqual(base.eyring);
  });

  it('rejects input the formulas cannot handle', () => {
    expect(() => estimateReverb({ ...room, volume: 0 })).toThrow(/volume/);
    expect(() => estimateReverb({ ...room, surfaces: [] })).toThrow(/surface/);
    expect(() =>
      estimateReverb({ ...room, surfaces: [{ id: 'w', area: 10, absorption: bandsOf(1) }] }),
    ).toThrow(/\[0, 1\)/);
    expect(() =>
      estimateReverb({ ...room, surfaces: [{ id: 'w', area: -1, absorption: bandsOf(0.1) }] }),
    ).toThrow(/area/);
    expect(() =>
      estimateReverb({ ...room, surfaces: [{ id: 'w', area: 10, absorption: [0.1, 0.1] }] }),
    ).toThrow(/6 band/);
    expect(() =>
      estimateReverb({ ...room, objects: [{ id: 'o', count: -1, absorptionArea: bandsOf(1) }] }),
    ).toThrow(/count/);
  });
});

describe('withOpenings', () => {
  it('splits the net area of a wall from its window', () => {
    const [wall, window] = withOpenings({ id: 'wall', area: 13, absorption: bandsOf(0.02) }, [
      { id: 'window', area: 4, absorption: bandsOf(0.18) },
    ]);
    expect(wall.area).toBeCloseTo(9, 12);
    expect(window.area).toBe(4);
  });

  it('refuses openings larger than the wall', () => {
    expect(() =>
      withOpenings({ id: 'wall', area: 3, absorption: bandsOf(0.02) }, [
        { id: 'w', area: 4, absorption: bandsOf(0.1) },
      ]),
    ).toThrow(/exceed/);
  });
});

describe('schroederFrequency', () => {
  it('uses the mean of the 500 Hz and 1 kHz values', () => {
    expect(schroederFrequency([0, 0, 1, 2, 0, 0], 100)).toBeCloseTo(
      2000 * Math.sqrt(1.5 / 100),
      12,
    );
  });
});
