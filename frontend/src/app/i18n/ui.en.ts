/**
 * English texts of the demo flow and the estimate card. Templates use `{name}` placeholders. Other languages get a
 * file with the same keys (`ui.pl.ts`); missing keys fall back to English.
 */
export const UI_MESSAGES_EN = {
  'app.title': 'Acoustic comfort check',
  'app.disclaimer': 'Results are design-guidance estimates, not certified acoustic compliance.',

  'demo.badge': 'Demo · saved in this browser only',
  'demo.steps': 'Steps',
  'demo.step.describe': '1 Describe the room',
  'demo.step.review': '2 Review and adjust',
  'demo.undo': 'Undo (Ctrl/Cmd+Z)',
  'demo.redo': 'Redo (Shift+Ctrl/Cmd+Z)',
  'demo.backToForm': '← Room details',
  'demo.startOver': 'Start over',
  'demo.signIn': 'Sign in',
  'demo.roomName': 'Demo room',
  'demo.confirm.backToForm':
    'Going back rebuilds the room from the form. Changes made in the 3D review will be lost.',
  'demo.confirm.startOver':
    'Start over with a new room? This clears the demo room saved in this browser.',
  'demo.describe.title': 'Describe the room',
  'demo.describe.intro':
    "A rectangular room in a few fields. Next you'll see the model and can correct anything, including L-shapes.",
  'demo.field.roomType': 'Room type',
  'demo.field.length': 'Length (m)',
  'demo.field.width': 'Width (m)',
  'demo.field.height': 'Ceiling height (m)',
  'demo.surfaces': 'Surfaces',
  'demo.field.floor': 'Floor',
  'demo.field.walls': 'Walls',
  'demo.field.ceiling': 'Ceiling',
  'demo.openings': 'Windows and doors',
  'demo.opening.window': 'Window',
  'demo.opening.door': 'Door',
  'demo.field.wall': 'Wall',
  'demo.field.openingWidth': 'Width (m)',
  'demo.field.openingHeight': 'Height (m)',
  'demo.field.material': 'Material',
  'demo.wallOption': '{wall} ({length} m)',
  'demo.remove': 'Remove',
  'demo.openings.none': 'No windows or doors yet. Most rooms have at least one.',
  'demo.addWindow': '+ Window',
  'demo.addDoor': '+ Door',
  'demo.openings.help':
    'Walls 1 and 3 run along the length, walls 2 and 4 along the width. Windows start 0.9 m above the floor; you can move them in the next step.',
  'demo.build': 'Build the room →',
  'demo.review.help':
    'Check the model. Click a wall, the floor or the ceiling to correct its material, windows and doors; drag walls and corners to change the shape.',
  'demo.review.controls': 'Drag: orbit · Right-drag: pan · Wheel: zoom · F: frame room',
  'demo.properties': 'Properties',

  'card.title': 'Reverberation (estimate)',
  'card.roomType': 'Room type',
  'card.roomType.choose': 'Choose…',
  'card.roomType.needed': 'Choose the room type to see whether the room will sound right.',
  'card.tMid': 'RT60 at 500–1000 Hz:',
  'card.eyring': '(Eyring)',
  'card.bandsOut': 'Frequencies that stand out',
  'card.showDetails': 'Show octave bands',
  'card.hideDetails': 'Hide octave bands',
  'card.col.hz': 'Hz',
  'card.col.sabine': 'Sabine',
  'card.col.eyring': 'Eyring',
  'card.col.target': 'Fits',
  'card.seconds': '{t} s',
  'card.range': '{min}–{max} s',
  'card.lowFrequency':
    'Below about {hz} Hz, room modes dominate and the estimate is less reliable.',
  'card.target': 'Target',
  'card.targetMarket': 'Targets for',
  'card.showSource': 'Where the target comes from',
  'card.hideSource': 'Hide the source',
  'card.coversLabel': 'What the source covers:',
  'card.pending': 'Being added for this market: {refs}.',
  'card.warnings': 'Input warnings',
  'card.invalid': 'Fix the highlighted problems first:',
  'card.missing': 'Choose materials for every surface first. Missing: {names}.',
  'card.unknownMaterial': 'unknown material',
  'card.error': "Can't estimate yet: {message}",
  'card.loading': 'Loading materials…',
  'card.disclaimer':
    'Design-guidance estimate, not certified acoustic compliance. Assumes a diffuse sound field. Not reliable for long or coupled rooms or low-frequency room modes, and does not cover sound insulation between flats or neighbour noise. Ask an acoustic consultant for those.',
} as const;

export type UiMessageKey = keyof typeof UI_MESSAGES_EN;

export type UiMessages = Partial<Record<UiMessageKey, string>>;
