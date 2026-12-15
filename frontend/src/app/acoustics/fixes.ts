import { BandValues } from './bands';
import { AbsorbingObject, ReverbInput, estimateReverb } from './reverb';
import { withOpenings } from './surfaces';
import { ResolvedTarget } from './targets';
import { Verdict, roomVerdict } from './verdict';

export type Change =
  | { kind: 'cover'; surfaceId: string; area: number; absorption: BandValues }
  | { kind: 'add'; object: AbsorbingObject };

export interface Option {
  key: string;
  changes: readonly Change[];
}

/** Work on the remaining area after each swap, including when a proposal combines treatments. */
export function applyChanges(input: ReverbInput, changes: readonly Change[]): ReverbInput {
  let surfaces = [...input.surfaces];
  const objects = [...(input.objects ?? [])];
  for (const [i, change] of changes.entries()) {
    if (change.kind === 'add') {
      if (!Number.isSafeInteger(change.object.count) || change.object.count < 1)
        throw new RangeError('Expected a positive whole number of objects');
      objects.push(change.object);
      continue;
    }
    const parent = surfaces.find((s) => s.id === change.surfaceId);
    if (!parent || !(change.area > 0)) throw new RangeError('Invalid treatment surface or area');
    const parts = withOpenings(parent, [
      { id: 'preview:' + i, area: change.area, absorption: change.absorption },
    ]);
    surfaces = surfaces.flatMap((s) => (s === parent ? parts : [s]));
  }
  return { ...input, surfaces, objects };
}

function bandError(v: Verdict) {
  return v.bands.reduce((sum, b) => sum + Math.abs(b.t - b.limit) / b.limit, 0);
}

/** Compare actual Eyring outcomes, including the substrate, air and existing objects. */
export function evaluateOptions<T extends Option>(
  input: ReverbInput,
  target: ResolvedTarget,
  options: readonly T[],
) {
  const original = estimateReverb(input);
  const before = roomVerdict({ volume: input.volume, reverbTimes: original.eyring, target });
  const bass = before.bands.filter((b) => b.hz <= 250 && b.direction === 'long');
  return options.map((option) => {
    const room = applyChanges(input, option.changes);
    const result = estimateReverb(room);
    const after = roomVerdict({ volume: room.volume, reverbTimes: result.eyring, target });
    const high = Math.max(...[4, 5].map((b) => 1 - result.eyring[b] / original.eyring[b]));
    const weakBass = bass.some(
      (b) => result.eyring[b.band] > b.limit && 1 - result.eyring[b.band] / b.t < high / 2,
    );
    return { option, room, before, after, result, weakBass };
  });
}

/** Prefer meeting the range, then fewer octave deviations, then proximity to its centre.
 * Multiple sizes of one treatment share a key. Keep just its best size. */
export function rankFixes<T extends Option>(
  input: ReverbInput,
  target: ResolvedTarget,
  options: readonly T[],
) {
  const gap = (v: Verdict) => Math.abs(v.absorption.toLimit);
  const centre = (v: Verdict) => Math.abs(v.absorption.toCentre);
  const results = evaluateOptions(input, target, options).filter(({ before, after }) => {
    if (before.absorption.toLimit === 0)
      return gap(after) === 0 && bandError(after) < bandError(before);
    return gap(after) < gap(before) && after.absorption.toLimit * before.absorption.toLimit >= 0;
  });
  results.sort(
    (a, b) =>
      gap(a.after) - gap(b.after) ||
      bandError(a.after) - bandError(b.after) ||
      centre(a.after) - centre(b.after) ||
      a.option.key.localeCompare(b.option.key, 'en'),
  );
  return results
    .filter((r, i) => results.findIndex((x) => x.option.key === r.option.key) === i)
    .slice(0, 3);
}
