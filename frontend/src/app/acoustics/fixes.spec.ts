import { bandsOf } from './bands';
import { applyChanges, rankFixes, Option, Change } from './fixes';
import { resolveTarget, targetFor } from './targets';
import { estimateReverb } from './reverb';

const target = resolveTarget(targetFor('living-room')!, 50);
const room = { volume: 50, surfaces: [{ id: 'floor', area: 100, absorption: bandsOf(0.1) }] };
const cover = (area: number): Change => ({
  kind: 'cover',
  surfaceId: 'floor',
  area,
  absorption: bandsOf(0.6),
});
const add = (key: string, absorptionArea: number[]): Option => ({
  key,
  changes: [{ kind: 'add', object: { id: key, count: 2, absorptionArea } }],
});

describe('treatment previews (synthetic fixtures)', () => {
  it('replaces the covered portion once and leaves the original intact', () => {
    const r = estimateReverb(applyChanges(room, [cover(10)]));
    expect(r.totalSurfaceArea).toBe(100);
    expect(r.absorptionArea).toEqual(bandsOf(15)); // 90 × .1 + 10 × .6
    expect(r.eyring[0]).toBeCloseTo(8.05 / (-100 * Math.log(0.85)), 9);
    expect(room.surfaces[0].area).toBe(100);
    expect(() => applyChanges(room, [cover(60), cover(41)])).toThrow();
  });
  it('ranks whole objects by target, skips overshoot and groups sizes', () => {
    const [best, other] = rankFixes(room, target, [
      add('a', bandsOf(1)),
      add('b', bandsOf(2)),
      add('a', bandsOf(2.8)),
      add('c', bandsOf(9)),
    ]);
    expect(best.option.key).toBe('a');
    expect(best.after.tMid).toBeCloseTo(8.05 / (-100 * Math.log(0.9) + 5.6), 9);
    expect(other.option.key).toBe('b');
    expect(best.after.level).toBe('comfortable');
    expect(rankFixes(best.room, target, [add('a', bandsOf(2))])).toEqual([]);
    expect(rankFixes(room, target, [add('c', bandsOf(9))])).toEqual([]);
  });
  it('flags weak bass relief only when bass remains too long', () => {
    const bassRoom = {
      ...room,
      surfaces: [{ ...room.surfaces[0], absorption: [0.03, 0.04, 0.1, 0.1, 0.1, 0.1] }],
    };
    const [fix] = rankFixes(bassRoom, target, [add('a', [0, 0, 2, 2, 3, 3])]);
    expect(fix.weakBass).toBe(true);
    expect(fix.result.eyring[0]).toBeCloseTo(8.05 / (-100 * Math.log(0.97)), 9);
  });
});
