import { InputWarning, WarningCode } from './warnings';

/**
 * English texts for warnings. Other languages get a file with the same shape (e.g. `messages.pl.ts`); the app picks
 * one by locale. Parameters are filled in from the warning.
 */
export const WARNING_MESSAGES_EN: Record<WarningCode, (p: InputWarning['params']) => string> = {
  'dims.height_low': (p) =>
    `The ceiling is only ${p['height']} m high. Check the height: most rooms are at least ${p['limit']} m.`,
  'dims.height_high': (p) =>
    `The ceiling is ${p['height']} m high, more than the usual ${p['limit']} m. Check the height (a double-height space is fine).`,
  'dims.floor_small': (p) =>
    `The floor is only ${p['area']} m². Check the dimensions and units (metres).`,
  'dims.floor_large': (p) =>
    `The floor is ${p['area']} m², large for a single room. Check the dimensions and units; open-plan spaces may need an acoustic consultant.`,
  'shape.long_room': (p) =>
    `The room is ${p['ratio']} times longer than it is wide. In long rooms sound does not spread evenly, so the estimate is less reliable.`,
  'shape.not_convex': () =>
    'The room is L-shaped or has columns. Parts of it may behave like separate, coupled spaces, so the estimate is less reliable.',
  'absorption.mean_very_low': (p) =>
    `Almost nothing in the room absorbs sound (average α ${p['alpha']}). Check that the materials are right; furnishings will help a lot.`,
  'absorption.mean_very_high': (p) =>
    `The room is very absorbent (average α ${p['alpha']}). Check the materials; such rooms can feel acoustically "dead".`,
  'absorption.extreme_material': (p) =>
    `${p['count']} surface(s) absorb almost all sound (α ≥ ${p['limit']} in most bands). Check that this material is right.`,
  'openings.none': () =>
    'No windows or doors entered. Most rooms have at least one; glass reflects sound differently from walls.',
  'model.low_frequency': (p) =>
    `Below about ${p['hz']} Hz the room's own resonances (room modes) dominate. Bass behaviour is not covered by this estimate.`,
};

export function warningMessage(w: InputWarning): string {
  return WARNING_MESSAGES_EN[w.code](w.params);
}
