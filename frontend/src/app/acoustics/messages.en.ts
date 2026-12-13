import { formatMessage } from './format';
import { InputWarning, WarningCode } from './warnings';

/**
 * English texts for everything the calculation core reports as codes: warnings, verdicts, target notes and room
 * types. Templates use `{name}` placeholders filled from the code's parameters. Other languages get a file with the
 * same keys (`messages.pl.ts`); missing keys fall back to English.
 */
export const CORE_MESSAGES_EN = {
  'warning.dims.height_low':
    'The ceiling is only {height} m high. Check the height: most rooms are at least {limit} m.',
  'warning.dims.height_high':
    'The ceiling is {height} m high, more than the usual {limit} m. Check the height (a double-height space is fine).',
  'warning.dims.floor_small':
    'The floor is only {area} m². Check the dimensions and units (metres).',
  'warning.dims.floor_large':
    'The floor is {area} m², large for a single room. Check the dimensions and units; open-plan spaces may need an acoustic consultant.',
  'warning.shape.long_room':
    'The room is {ratio} times longer than it is wide. In long rooms sound does not spread evenly, so the estimate is less reliable.',
  'warning.shape.not_convex':
    'The room is L-shaped or has columns. Parts of it may behave like separate, coupled spaces, so the estimate is less reliable.',
  'warning.absorption.mean_very_low':
    'Almost nothing in the room absorbs sound (average α {alpha}). Check that the materials are right; furnishings will help a lot.',
  'warning.absorption.mean_very_high':
    'The room is very absorbent (average α {alpha}). Check the materials; such rooms can feel acoustically "dead".',
  'warning.absorption.extreme_material':
    '{count} surface(s) absorb almost all sound (α ≥ {limit} in most bands). Check that this material is right.',
  'warning.openings.none':
    'No windows or doors entered. Most rooms have at least one; glass reflects sound differently from walls.',
  'warning.model.low_frequency':
    "Below about {hz} Hz the room's own resonances (room modes) dominate. Bass behaviour is not covered by this estimate.",

  'roomType.living-room': 'Living room',
  'roomType.bedroom': 'Bedroom',
  'roomType.home-office': 'Home office',
  'roomType.kitchen-dining': 'Kitchen / dining',
  'roomType.small-office': 'Small office',
  'roomType.cafe': 'Café',
  'roomType.living-room.inSentence': 'living room',
  'roomType.bedroom.inSentence': 'bedroom',
  'roomType.home-office.inSentence': 'home office',
  'roomType.kitchen-dining.inSentence': 'kitchen and dining area',
  'roomType.small-office.inSentence': 'office',
  'roomType.cafe.inSentence': 'café',

  'verdict.headline.too_echoey': 'The {room} will sound echoey',
  'verdict.headline.slightly_echoey': 'The {room} will sound slightly echoey',
  'verdict.headline.comfortable': 'The {room} will sound comfortable',
  'verdict.headline.slightly_dry': 'The {room} will sound slightly dry',
  'verdict.headline.too_dry': 'The {room} will sound dry and muffled',
  'verdict.summary.inside': 'Reverberation {t} s, within the target of {min}–{max} s.',
  'verdict.summary.above': 'Reverberation {t} s, {percent} % above the target of {min}–{max} s.',
  'verdict.summary.below': 'Reverberation {t} s, {percent} % below the target of {min}–{max} s.',
  'verdict.fix.add':
    'About {area} m² of extra sound absorption (at 500 Hz–1 kHz) would bring it down to {target} s.',
  'verdict.fix.remove':
    'About {area} m² less sound absorption (at 500 Hz–1 kHz) would bring it up to {target} s.',
  'verdict.band.long': '{hz} Hz rings longer than the target allows ({t} s, up to {limit} s fits).',
  'verdict.band.short': '{hz} Hz is drier than the target allows ({t} s, at least {limit} s fits).',
  'verdict.band.allLong':
    'Every octave band rings longer than the target allows, from bass to treble: absorption that works across the range is needed.',
  'verdict.band.allShort': 'Every octave band is drier than the target allows.',
  'verdict.basis.guidance':
    'Guidance value: no standard sets a reverberation requirement for this room type.',
  'verdict.basis.adapted-from-standard':
    "Adapted from a standard's values for a similar room type. Not a compliance check.",
  'verdict.basis.standard':
    "From the standard's values for this room type. Not a compliance check.",
  'verdict.unchecked': 'Not yet checked against the printed source.',

  'target.volume_below_range':
    'The target formula is meant for rooms of at least {limit} m³; this room has {volume} m³, so the target for {limit} m³ is used.',
  'target.volume_above_range':
    'The target formula is meant for rooms of up to {limit} m³; this room has {volume} m³, so the target for {limit} m³ is used.',
} as const;

export type CoreMessageKey = keyof typeof CORE_MESSAGES_EN;

/** A language file for the core: same keys as English, any of them may be missing (English is used then). */
export type CoreMessages = Partial<Record<CoreMessageKey, string>>;

export function warningKey(code: WarningCode): CoreMessageKey {
  return `warning.${code}`;
}

/** English text of a warning (the UI uses the current language through `I18nService`). */
export function warningMessage(w: InputWarning): string {
  return formatMessage(CORE_MESSAGES_EN[warningKey(w.code)], w.params);
}
