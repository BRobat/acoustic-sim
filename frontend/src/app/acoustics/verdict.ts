import { BAND_CENTERS_HZ, BandValues, assertBandValues, midValue } from './bands';
import { SABINE_CONSTANT } from './reverb';
import { ResolvedTarget, TARGETS, VerdictThresholds } from './targets';

/**
 * The plain-language verdict: compares the estimate with the room type's target. Pure; the output is codes plus
 * numbers, turned into text by the message files.
 */

export type VerdictLevel =
  'too_echoey' | 'slightly_echoey' | 'comfortable' | 'slightly_dry' | 'too_dry';

/** A band whose reverberation time is outside the target's per-octave tolerance. */
export interface BandFinding {
  readonly band: number;
  readonly hz: number;
  readonly direction: 'long' | 'short';
  /** The band's reverberation time, s. */
  readonly t: number;
  /** The limit it crosses (max × high factor, or min × low factor), s. */
  readonly limit: number;
}

export interface Verdict {
  readonly level: VerdictLevel;
  /** T_mid of the estimate (mean of 500 Hz and 1 kHz), s. */
  readonly tMid: number;
  readonly target: { readonly min: number; readonly max: number; readonly centre: number };
  /**
   * How far T_mid is outside the target range: seconds and percent beyond the limit it crosses (0 when inside).
   * Positive when too long, negative when too short.
   */
  readonly offBy: { readonly seconds: number; readonly percent: number };
  readonly bands: readonly BandFinding[];
  /**
   * Equivalent absorption area at mid frequencies, Sabine: A = 0.161·V / T. `now` is the area implied by the
   * estimate's T_mid; `toLimit` and `toCentre` are the changes ΔA = 0.161·V / T_target − A_now needed to reach the
   * nearest limit and the middle of the range (positive: add absorption; negative: remove it; `toLimit` is 0 when
   * the room is already inside the range). Step 4 turns these into fixes.
   */
  readonly absorption: {
    readonly now: number;
    readonly toLimit: number;
    readonly toCentre: number;
  };
}

export interface VerdictInput {
  readonly volume: number;
  /** Reverberation times per band (the Eyring estimate), s. */
  readonly reverbTimes: BandValues;
  readonly target: ResolvedTarget;
  readonly thresholds?: VerdictThresholds;
}

export function roomVerdict(input: VerdictInput): Verdict {
  const { volume, reverbTimes, target } = input;
  const th = input.thresholds ?? TARGETS.verdictThresholds;
  if (!(volume > 0)) throw new RangeError('volume must be > 0');
  assertBandValues(reverbTimes, 'reverberation times');
  if (reverbTimes.some((t) => !(t > 0))) throw new RangeError('reverberation times must be > 0');

  const tMid = midValue(reverbTimes);
  const { min, max, centre } = target;

  let level: VerdictLevel = 'comfortable';
  if (tMid > max * th.tooEchoeyAbove) level = 'too_echoey';
  else if (tMid > max) level = 'slightly_echoey';
  else if (tMid < min * th.tooDryBelow) level = 'too_dry';
  else if (tMid < min) level = 'slightly_dry';

  const limit = tMid > max ? max : tMid < min ? min : null;
  const offBy =
    limit === null
      ? { seconds: 0, percent: 0 }
      : { seconds: tMid - limit, percent: ((tMid - limit) / limit) * 100 };

  const bands: BandFinding[] = [];
  reverbTimes.forEach((t, b) => {
    const [lo, hi] = target.bandTolerance[b];
    if (t > max * hi)
      bands.push({ band: b, hz: BAND_CENTERS_HZ[b], direction: 'long', t, limit: max * hi });
    else if (t < min * lo)
      bands.push({ band: b, hz: BAND_CENTERS_HZ[b], direction: 'short', t, limit: min * lo });
  });

  const areaFor = (t: number) => (SABINE_CONSTANT * volume) / t;
  const now = areaFor(tMid);
  return {
    level,
    tMid,
    target: { min, max, centre },
    offBy,
    bands,
    absorption: {
      now,
      toLimit: limit === null ? 0 : areaFor(limit) - now,
      toCentre: areaFor(centre) - now,
    },
  };
}
