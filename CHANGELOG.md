# Changelog

Short notes per shippable step. Newest first.

## Unreleased

### Step 2: demo page, geometry review, windows and doors, input warnings
- **Demo page at `/demo`, no sign-in.** Describe a rectangular room (room type, length × width × height, floor/wall/
  ceiling materials, windows and doors per wall), then review the 3D model the app built and correct anything:
  materials, sizes, wall positions (L-shapes too), window and door sizes and positions. The estimate updates on
  every edit. Saved in this browser only (localStorage); makes no backend requests. Linked from the sign-in page.
- **Windows and doors (room schema v5)**, frontend and backend: a rectangle in an outer wall with its own material,
  replacing that part of the wall's area. Validation: must fit inside the wall, no overlaps, outer walls only, known
  material. Drawn on the walls in 3D; edited in the wall's side panel. Walls without openings serialize exactly as
  before. Backend fixes found by the new tests: the API now loads opening materials before validating, and reversing
  a clockwise outline mirrors opening offsets so they stay in place.
- **Input warnings** (`frontend/src/app/acoustics/warnings.ts`): implausible ceiling height or floor area, long rooms
  (length/width > 3), L-shaped rooms or rooms with columns, extreme absorption (very low or very high average, or
  materials absorbing almost everything), no windows or doors, and a note on the low-frequency limit. They never
  block; codes plus parameters, with English texts in `messages.en.ts` (ready for Polish). Blocking geometry problems
  pause the estimate with a list of what to fix.
- **Quick room generator** (`editor/room-model/quick-room.ts`) with a test showing it reproduces reference case 03.
- Editor: 1 cm snap step option; sound sources, receivers, background-noise and heatmap settings hidden with the
  detailed simulation.
- Known limitation: dragging part of a wall (slice) keeps windows on the longest piece with their old offsets; if one
  no longer fits, it is flagged red for the user to fix.

### Step 1: calculation core and cited material library
- New browser-side calculation core in `frontend/src/app/acoustics/` (pure TypeScript, no Angular):
  Sabine and Eyring per octave band (125 Hz – 4 kHz) with ISO 9613-1 air absorption, absorbing objects
  (equivalent absorption area per object), windows/doors as openings in a surface, per-element contributions,
  Schroeder frequency. Behind a small `ReverbEstimator` interface so a more detailed estimator can be added later.
- Hand-checked reference cases in `shared/reference-cases/rt60/`, run by both the frontend (Vitest) and the backend
  (xUnit) so the two implementations cannot drift apart.
- Material library moved to `shared/materials/library.json` with a citation per entry (textbook sources for now,
  each marked `checkedAgainstSource: false` until edition and page are confirmed). Added 10 residential materials:
  plaster on masonry, painted brick, concrete floor, vinyl/linoleum/cork, wood floor, carpet on underlay, heavy
  glass, light and medium curtains, glazed tile. Backend seed mirrors it (migration `AddResidentialMaterials`);
  a test fails if they differ.
- Mock-mode materials now use the library (they had different values from the backend before).
- Default room is now a typical flat: plastered masonry walls and ceiling, parquet floor (was US-style plasterboard
  on studs).
- Live "Reverberation (estimate)" card in the editor, recalculated on every edit, with the model's limits and the
  "design guidance, not certified compliance" note always visible.
- Missing materials are never guessed (the mock results used to fall back silently to α = 0.1).
- Detailed simulation (ray tracing, wave solver, heatmaps) hidden behind `FEATURES.detailedSimulation` in
  `frontend/src/app/core/features.ts`. The code is unchanged.
- Backend: `ReverbFormulas` gained overloads that take raw volume and absorption areas (plus objects).
