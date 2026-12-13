import { bandsOf } from './bands';
import {
  ROOM_TYPE_IDS,
  ResolvedTarget,
  TARGETS,
  TargetsFile,
  resolveTarget,
  targetFor,
  targetsProblems,
} from './targets';
import { roomVerdict } from './verdict';

const near = (actual: number, expected: number, tol = 1e-6) =>
  expect(Math.abs(actual - expected), `${actual} ≈ ${expected}`).toBeLessThan(tol);

/** The living-room guidance range, 0.4–0.6 s, with the default band tolerance. */
const living = (): ResolvedTarget => resolveTarget(targetFor('living-room')!, 50);

describe('room-type targets (shared/targets/room-types.json)', () => {
  it('has no problems, and every market has a target for every room type', () => {
    expect(targetsProblems(TARGETS)).toEqual([]);
    for (const m of Object.keys(TARGETS.markets))
      for (const id of ROOM_TYPE_IDS) expect(targetFor(id, m), `${m}/${id}`).toBeDefined();
  });

  it('marks residential targets as guidance and nothing as checked yet', () => {
    for (const id of ['living-room', 'bedroom', 'kitchen-dining'] as const)
      expect(targetFor(id)!.basis).toBe('guidance');
    for (const id of ROOM_TYPE_IDS) expect(targetFor(id)!.checkedAgainstSource).toBe(false);
  });

  it('the Polish market inherits the default targets until PN-B-02151-4 is added', () => {
    expect(targetFor('cafe', 'pl')).toBe(targetFor('cafe', 'default'));
    expect(TARGETS.markets['pl'].pendingReferences).toContain('pn-b-02151-4-2015');
  });

  it('resolves a fixed range', () => {
    const t = living();
    expect([t.min, t.max]).toEqual([0.4, 0.6]);
    near(t.centre, 0.5);
    expect(t.notes).toEqual([]);
    expect(t.bandTolerance).toEqual(TARGETS.defaultBandTolerance.factors);
  });

  it('resolves the DIN 18041 A3 formula by volume (hand-checked)', () => {
    // V = 100 m³: T = 0.32 · lg 100 − 0.17 = 0.64 − 0.17 = 0.47 s; ±20 % → 0.376 … 0.564 s.
    const t = resolveTarget(targetFor('home-office')!, 100);
    near(t.centre, 0.47);
    near(t.min, 0.376);
    near(t.max, 0.564);
    expect(t.notes).toEqual([]);
  });

  it('clamps the volume to the formula range and says so', () => {
    // V = 20 m³ is below 30 m³: T = 0.32 · lg 30 − 0.17 = 0.32 · 1.4771213 − 0.17 = 0.3026788 s.
    const small = resolveTarget(targetFor('small-office')!, 20);
    near(small.centre, 0.3026788);
    expect(small.notes).toEqual([
      { code: 'target.volume_below_range', params: { volume: 20, limit: 30 } },
    ]);
    // V = 2000 m³ is above 1000 m³: T = 0.32 · 3 − 0.17 = 0.79 s.
    const big = resolveTarget(targetFor('small-office')!, 2000);
    near(big.centre, 0.79);
    expect(big.notes[0].code).toBe('target.volume_above_range');
  });

  it('follows extends and reports problems in a bad file', () => {
    const bad = {
      ...TARGETS,
      markets: {
        ...TARGETS.markets,
        de: { label: { en: 'Germany' }, extends: 'nowhere', roomTypes: {} },
        xx: {
          label: { en: 'Broken' },
          extends: 'default',
          roomTypes: {
            bedroom: {
              ...targetFor('bedroom')!,
              target: { type: 'range', min: 0.5, max: 0.3 },
              sources: [{ ref: 'unknown', item: 'x' }],
            },
          },
        },
      },
    } as unknown as TargetsFile;
    const problems = targetsProblems(bad);
    expect(problems).toContain("market de: extends unknown market 'nowhere'");
    expect(problems).toContain('market de: no target for living-room');
    expect(problems).toContain('market xx, bedroom: range needs 0 < min < max');
    expect(problems).toContain("market xx, bedroom: unknown reference 'unknown'");
    expect(targetFor('living-room', 'xx', bad)).toBe(targetFor('living-room'));
  });
});

describe('roomVerdict', () => {
  it('reference case 01 in a living room: very echoey (hand-checked)', () => {
    // Shoebox 5 × 4 × 2.5 m, α = 0.10 everywhere: V = 50 m³, Eyring T = 0.898875 s in every band.
    const v = roomVerdict({ volume: 50, reverbTimes: bandsOf(0.898875), target: living() });
    // 0.898875 > 0.6 · 1.25 = 0.75 → very echoey.
    expect(v.level).toBe('too_echoey');
    near(v.tMid, 0.898875);
    // 0.898875 − 0.6 = 0.298875 s, i.e. 49.8125 % above the upper limit.
    near(v.offBy.seconds, 0.298875);
    near(v.offBy.percent, 49.8125, 1e-4);
    // (0.898875 is rounded to 6 digits, so these are checked to 1e-5.)
    // A_now = 0.161 · 50 / 0.898875 = 8.05 / 0.898875 = 8.955643 m² (= −S·ln(1 − ᾱ) of the reference case).
    near(v.absorption.now, 8.955643, 1e-5);
    // To 0.6 s: 8.05 / 0.6 − 8.955643 = 13.416667 − 8.955643 = 4.461024 m².
    near(v.absorption.toLimit, 4.461024, 1e-5);
    // To 0.5 s: 8.05 / 0.5 − 8.955643 = 16.1 − 8.955643 = 7.144357 m².
    near(v.absorption.toCentre, 7.144357, 1e-5);
    // Every band is above max × high factor: 0.6 · 1.45 = 0.87 at 125 Hz, 0.6 · 1.2 = 0.72 elsewhere.
    expect(v.bands.map((b) => [b.hz, b.direction])).toEqual([
      [125, 'long'],
      [250, 'long'],
      [500, 'long'],
      [1000, 'long'],
      [2000, 'long'],
      [4000, 'long'],
    ]);
    near(v.bands[0].limit, 0.87);
    near(v.bands[1].limit, 0.72);
  });

  it('slightly echoey between the upper limit and 25 % above it', () => {
    const v = roomVerdict({ volume: 50, reverbTimes: bandsOf(0.7), target: living() });
    expect(v.level).toBe('slightly_echoey');
    near(v.offBy.seconds, 0.1);
    // 0.1 / 0.6 = 16.67 %.
    near(v.offBy.percent, 16.666667, 1e-4);
  });

  it('comfortable inside the range, limits included, and flags a booming bass band', () => {
    for (const t of [0.4, 0.5, 0.6])
      expect(roomVerdict({ volume: 50, reverbTimes: bandsOf(t), target: living() }).level).toBe(
        'comfortable',
      );
    const v = roomVerdict({
      volume: 50,
      reverbTimes: [1.0, 0.6, 0.5, 0.5, 0.45, 0.4],
      target: living(),
    });
    expect(v.level).toBe('comfortable');
    expect(v.offBy).toEqual({ seconds: 0, percent: 0 });
    expect(v.absorption.toLimit).toBe(0);
    // T_mid = 0.5 s is the centre: ΔA = 16.1 − 16.1 = 0.
    near(v.absorption.toCentre, 0);
    // Only 125 Hz is out: 1.0 > 0.87. 250 Hz: 0.6 ≤ 0.72; 4 kHz: 0.4 ≥ 0.4 · 0.65 = 0.26.
    expect(v.bands).toEqual([{ band: 0, hz: 125, direction: 'long', t: 1.0, limit: 0.6 * 1.45 }]);
  });

  it('dry rooms: negative absorption change (remove absorption) and short bands', () => {
    // 0.35 s: below 0.4, above 0.4 · 0.8 = 0.32 → slightly dry.
    expect(roomVerdict({ volume: 50, reverbTimes: bandsOf(0.35), target: living() }).level).toBe(
      'slightly_dry',
    );
    const v = roomVerdict({ volume: 50, reverbTimes: bandsOf(0.3), target: living() });
    expect(v.level).toBe('too_dry');
    // 0.3 − 0.4 = −0.1 s = −25 %.
    near(v.offBy.seconds, -0.1);
    near(v.offBy.percent, -25);
    // 8.05 / 0.4 − 8.05 / 0.3 = 20.125 − 26.833333 = −6.708333 m².
    near(v.absorption.toLimit, -6.708333);
    // Short below min × low factor: 0.32 at 250 Hz–2 kHz; 0.26 at 125 Hz and 4 kHz (0.3 is fine there).
    expect(v.bands.map((b) => b.hz)).toEqual([250, 500, 1000, 2000]);
    expect(v.bands.every((b) => b.direction === 'short')).toBe(true);
  });

  it('uses only 500 Hz and 1 kHz for T_mid', () => {
    const v = roomVerdict({
      volume: 50,
      reverbTimes: [2, 2, 0.5, 0.6, 2, 2],
      target: living(),
    });
    near(v.tMid, 0.55);
    expect(v.level).toBe('comfortable');
  });

  it('rejects input it cannot judge', () => {
    expect(() => roomVerdict({ volume: 0, reverbTimes: bandsOf(0.5), target: living() })).toThrow();
    expect(() => roomVerdict({ volume: 50, reverbTimes: [0.5], target: living() })).toThrow();
    expect(() => roomVerdict({ volume: 50, reverbTimes: bandsOf(0), target: living() })).toThrow();
  });
});
