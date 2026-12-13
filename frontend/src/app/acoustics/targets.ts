import targetsJson from '../../../../shared/targets/room-types.json';
import { BAND_COUNT } from './bands';

/**
 * Room-type targets for the verdict (`shared/targets/room-types.json`). Every target cites its sources and says what
 * kind of number it is: most norms set no reverberation requirement for homes, so residential targets are guidance.
 */

/** The room types the app knows. Display names come from the message files (`roomType.<id>`). */
export const ROOM_TYPE_IDS = [
  'living-room',
  'bedroom',
  'home-office',
  'kitchen-dining',
  'small-office',
  'cafe',
] as const;
export type RoomTypeId = (typeof ROOM_TYPE_IDS)[number];

export function isRoomTypeId(v: unknown): v is RoomTypeId {
  return typeof v === 'string' && (ROOM_TYPE_IDS as readonly string[]).includes(v);
}

export type TargetBasis = 'guidance' | 'adapted-from-standard' | 'standard';

/** A fixed range, or DIN 18041-style T = a·lg(V) + b with a relative tolerance (V clamped to `volumeRange`). */
export type TargetSpec =
  | { readonly type: 'range'; readonly min: number; readonly max: number }
  | {
      readonly type: 'log-volume';
      readonly a: number;
      readonly b: number;
      readonly tolerance: number;
      readonly volumeRange: readonly [number, number];
    };

/** Per band: [low factor, high factor] applied to the target's min and max. */
export type BandTolerance = readonly (readonly [number, number])[];

export interface TargetSource {
  readonly ref: string;
  readonly item: string;
}

export interface RoomTarget {
  readonly basis: TargetBasis;
  readonly target: TargetSpec;
  readonly bandTolerance?: BandTolerance;
  /** Which limits come from the source; absent means both. */
  readonly limitsFromSource?: { readonly min: boolean; readonly max: boolean };
  readonly sources: readonly TargetSource[];
  readonly rationale: string;
  readonly checkedAgainstSource: boolean;
}

export interface TargetReference {
  readonly kind: 'standard' | 'journal' | 'textbook' | 'guideline';
  readonly citation: string;
  readonly covers: string;
  readonly todo?: string;
}

export interface TargetMarket {
  readonly label: Readonly<Record<string, string>>;
  readonly extends?: string;
  readonly pendingReferences?: readonly string[];
  readonly notes?: string;
  readonly roomTypes: Readonly<Partial<Record<RoomTypeId, RoomTarget>>>;
}

export interface VerdictThresholds {
  /** T_mid above max × this is "very echoey". */
  readonly tooEchoeyAbove: number;
  /** T_mid below min × this is "very dry". */
  readonly tooDryBelow: number;
}

export interface TargetsFile {
  readonly schemaVersion: number;
  readonly verdictThresholds: VerdictThresholds;
  readonly defaultBandTolerance: { readonly factors: BandTolerance };
  readonly references: Readonly<Record<string, TargetReference>>;
  readonly markets: Readonly<Record<string, TargetMarket>>;
}

export const TARGETS: TargetsFile = targetsJson as unknown as TargetsFile;

export const DEFAULT_MARKET = 'default';

export function marketIds(file: TargetsFile = TARGETS): string[] {
  return Object.keys(file.markets);
}

/** The target for a room type in a market, following `extends`; undefined if neither defines it. */
export function targetFor(
  roomType: RoomTypeId,
  market: string = DEFAULT_MARKET,
  file: TargetsFile = TARGETS,
): RoomTarget | undefined {
  const seen = new Set<string>();
  for (let m: string | undefined = market; m && !seen.has(m); m = file.markets[m]?.extends) {
    seen.add(m);
    const t = file.markets[m]?.roomTypes[roomType];
    if (t) return t;
  }
  return undefined;
}

/** Notes about how a target was applied to this room (codes plus parameters, see the message files). */
export interface TargetNote {
  readonly code: 'target.volume_below_range' | 'target.volume_above_range';
  readonly params: Readonly<Record<string, number>>;
}

/** A target applied to a room of a given volume. */
export interface ResolvedTarget {
  readonly min: number;
  readonly max: number;
  readonly centre: number;
  readonly bandTolerance: BandTolerance;
  readonly basis: TargetBasis;
  readonly notes: readonly TargetNote[];
}

export function resolveTarget(
  t: RoomTarget,
  volume: number,
  file: TargetsFile = TARGETS,
): ResolvedTarget {
  if (!(volume > 0)) throw new RangeError('volume must be > 0');
  const bandTolerance = t.bandTolerance ?? file.defaultBandTolerance.factors;
  const spec = t.target;
  if (spec.type === 'range') {
    return {
      min: spec.min,
      max: spec.max,
      centre: (spec.min + spec.max) / 2,
      bandTolerance,
      basis: t.basis,
      notes: [],
    };
  }
  const [lo, hi] = spec.volumeRange;
  const notes: TargetNote[] = [];
  if (volume < lo)
    notes.push({
      code: 'target.volume_below_range',
      params: { volume: round(volume, 1), limit: lo },
    });
  if (volume > hi)
    notes.push({
      code: 'target.volume_above_range',
      params: { volume: round(volume, 1), limit: hi },
    });
  const v = Math.min(hi, Math.max(lo, volume));
  const centre = spec.a * Math.log10(v) + spec.b;
  return {
    min: centre * (1 - spec.tolerance),
    max: centre * (1 + spec.tolerance),
    centre,
    bandTolerance,
    basis: t.basis,
    notes,
  };
}

/** Problems with a targets file: used by its unit test, and by a future per-market import. */
export function targetsProblems(file: TargetsFile): string[] {
  const problems: string[] = [];
  const checkTolerance = (tol: BandTolerance, at: string) => {
    if (tol.length !== BAND_COUNT) problems.push(`${at}: needs ${BAND_COUNT} band tolerances`);
    if (tol.some(([lo, hi]) => !(lo > 0 && lo <= 1 && hi >= 1)))
      problems.push(`${at}: band factors must be 0 < low ≤ 1 ≤ high`);
  };
  checkTolerance(file.defaultBandTolerance.factors, 'defaultBandTolerance');
  const th = file.verdictThresholds;
  if (!(th.tooEchoeyAbove > 1)) problems.push('verdictThresholds.tooEchoeyAbove must be > 1');
  if (!(th.tooDryBelow > 0 && th.tooDryBelow < 1))
    problems.push('verdictThresholds.tooDryBelow must be in (0, 1)');
  if (!file.markets[DEFAULT_MARKET]) problems.push(`market '${DEFAULT_MARKET}' is missing`);

  for (const [id, market] of Object.entries(file.markets)) {
    if (!market.label?.['en']) problems.push(`market ${id}: needs an English label`);
    if (market.extends && !file.markets[market.extends])
      problems.push(`market ${id}: extends unknown market '${market.extends}'`);
    for (const ref of market.pendingReferences ?? [])
      if (!file.references[ref]) problems.push(`market ${id}: unknown pending reference '${ref}'`);
    for (const key of Object.keys(market.roomTypes))
      if (!isRoomTypeId(key)) problems.push(`market ${id}: unknown room type '${key}'`);
    for (const roomType of ROOM_TYPE_IDS) {
      if (!targetFor(roomType, id, file)) problems.push(`market ${id}: no target for ${roomType}`);
      const t = market.roomTypes[roomType];
      if (!t) continue;
      const at = `market ${id}, ${roomType}`;
      const s = t.target;
      if (s.type === 'range' && !(s.min > 0 && s.max > s.min))
        problems.push(`${at}: range needs 0 < min < max`);
      if (s.type === 'log-volume') {
        if (!(s.tolerance > 0 && s.tolerance < 1))
          problems.push(`${at}: tolerance must be in (0, 1)`);
        if (!(s.volumeRange[0] > 0 && s.volumeRange[1] > s.volumeRange[0]))
          problems.push(`${at}: volumeRange needs 0 < low < high`);
        if (!(s.a * Math.log10(s.volumeRange[0]) + s.b > 0))
          problems.push(`${at}: target must be positive over the volume range`);
      }
      if (t.bandTolerance) checkTolerance(t.bandTolerance, at);
      if (!t.sources.length) problems.push(`${at}: needs at least one source`);
      for (const src of t.sources) {
        if (!file.references[src.ref]) problems.push(`${at}: unknown reference '${src.ref}'`);
        if (!src.item) problems.push(`${at}: source needs an item`);
      }
      if (!t.rationale) problems.push(`${at}: needs a rationale`);
      if (!['guidance', 'adapted-from-standard', 'standard'].includes(t.basis))
        problems.push(`${at}: unknown basis '${t.basis}'`);
    }
  }
  for (const [key, ref] of Object.entries(file.references))
    if (!ref.citation || !ref.covers) problems.push(`reference ${key}: needs citation and covers`);
  return problems;
}

function round(v: number, digits: number): number {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
}
