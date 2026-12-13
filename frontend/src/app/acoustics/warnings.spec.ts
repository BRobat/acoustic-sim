import { bandsOf } from './bands';
import { warningMessage } from './messages.en';
import { RoomFacts, inputWarnings, isConvex, planRectangle } from './warnings';

const living: RoomFacts = {
  floorArea: 20,
  volume: 52,
  minHeight: 2.6,
  maxHeight: 2.6,
  planLength: 5,
  planWidth: 4,
  convex: true,
  openingCount: 2,
  surfaces: [{ id: 'walls', area: 46.8, absorption: bandsOf(0.05) }],
  meanAbsorption: bandsOf(0.1),
  schroederHz: 100,
};
const codes = (f: RoomFacts) => inputWarnings(f).map((w) => w.code);

describe('inputWarnings', () => {
  it('a plain living room raises nothing', () => {
    expect(codes(living)).toEqual([]);
  });

  it('flags implausible dimensions', () => {
    expect(codes({ ...living, minHeight: 1.9, maxHeight: 1.9 })).toEqual(['dims.height_low']);
    expect(codes({ ...living, maxHeight: 5 })).toEqual(['dims.height_high']);
    expect(codes({ ...living, floorArea: 2 })).toEqual(['dims.floor_small']);
    expect(codes({ ...living, floorArea: 400 })).toEqual(['dims.floor_large']);
  });

  it('flags long and non-convex rooms where the diffuse-field model is weak', () => {
    expect(codes({ ...living, planLength: 13, planWidth: 4 })).toEqual(['shape.long_room']);
    expect(codes({ ...living, convex: false })).toEqual(['shape.not_convex']);
  });

  it('flags extreme absorption', () => {
    expect(codes({ ...living, meanAbsorption: bandsOf(0.01) })).toEqual([
      'absorption.mean_very_low',
    ]);
    expect(codes({ ...living, meanAbsorption: bandsOf(0.6) })).toEqual([
      'absorption.mean_very_high',
    ]);
    const w = inputWarnings({
      ...living,
      surfaces: [{ id: 'foam', area: 5, absorption: [0.5, 0.96, 0.97, 0.98, 0.9, 0.9] }],
    });
    expect(w.map((x) => [x.code, x.ids])).toEqual([['absorption.extreme_material', ['foam']]]);
  });

  it('adds information notes for no openings and low frequencies', () => {
    const w = inputWarnings({ ...living, openingCount: 0, schroederHz: 400 });
    expect(w.map((x) => [x.code, x.severity])).toEqual([
      ['openings.none', 'info'],
      ['model.low_frequency', 'info'],
    ]);
    expect(warningMessage(w[1])).toContain('400 Hz');
  });

  it('every warning has an English message with its parameters filled in', () => {
    const all = inputWarnings({
      ...living,
      minHeight: 1,
      maxHeight: 6,
      floorArea: 2,
      planLength: 10,
      planWidth: 1,
      convex: false,
      openingCount: 0,
      meanAbsorption: bandsOf(0.01),
      schroederHz: 500,
      surfaces: [{ id: 'x', area: 1, absorption: bandsOf(0.99) }],
    });
    for (const w of all) expect(warningMessage(w)).not.toMatch(/undefined/);
  });
});

describe('plan helpers', () => {
  it('finds the rectangle around a turned room', () => {
    const c = Math.SQRT1_2;
    // A 6 × 2 rectangle turned 45°.
    const pts = [
      { x: 0, z: 0 },
      { x: 6 * c, z: 6 * c },
      { x: 6 * c - 2 * c, z: 6 * c + 2 * c },
      { x: -2 * c, z: 2 * c },
    ];
    const r = planRectangle(pts);
    expect(r.length).toBeCloseTo(6, 9);
    expect(r.width).toBeCloseTo(2, 9);
  });

  it('tells convex from L-shaped plans', () => {
    expect(
      isConvex([
        { x: 0, z: 0 },
        { x: 6, z: 0 },
        { x: 6, z: 4 },
        { x: 0, z: 4 },
      ]),
    ).toBe(true);
    expect(
      isConvex([
        { x: 0, z: 0 },
        { x: 6, z: 0 },
        { x: 6, z: 3 },
        { x: 3, z: 3 },
        { x: 3, z: 6 },
        { x: 0, z: 6 },
      ]),
    ).toBe(false);
  });
});
