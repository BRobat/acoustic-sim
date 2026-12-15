# Changelog

Short notes per shippable step. Newest first.

## Unreleased

### Listening room and contact during drags

- Compare simulated music clarity for three layouts, two speakers and two listening positions.
  The living-room design and proposal survive room switches.
- Stop furniture and group drags at walls or other furniture. Check moving walls and their
  neighbours against furniture at each snap step.

### Living room comparisons

- Switch between Empty, Furnished and Improved without changing the camera or undo history.
- Combine treatments and change rug size and window coverage. Export the visible comparison.
- Render groups of two or three 600 × 1200 × 50 mm panels on suitable rectangular walls.
  The estimate uses their actual face area. Placement avoids openings and nearby tall furniture.
- Recheck coverage after edits and pause invalid proposals. Placement remains illustrative.

### Designer demo

- Open directly into a furnished 3D living room with original procedural furniture, oak flooring and shadows.
- Use floating controls for room editing, treatment comparisons and PDF export.
- Save edits under `acoustics.showcase.v1` and preserve earlier rooms under `acoustics.demo.v1`.
- Flag unrated furniture in the viewport. The acoustic model and coefficient library are unchanged.

### Treatment previews in the standard editor

- Choose a treatment below the model to see the estimated time, target and covered surfaces together.
  Select Original to reset. The sidebar, PDF and model share the same selection.
- Rugs follow the floor, curtains cover the selected window area and panels spread across walls with the
  same finish. Placement is illustrative. Check fit, furniture clearance and mounting separately.


### Step 5 · Client PDF

- Added **Download PDF** to the shared estimate card for valid rooms with a selected room type.
  The one-page A4 report shows the plan, dimensions, room verdict, six Eyring estimates and their target ranges.
- An active preview adds the proposed changes, installation notes and a comparison with the current design.
  The report flags omitted furnishings, model limits and unverified data.
- The browser loads jsPDF and the local Lato fonts on demand. Set `FEATURES.clientPdf` to false to hide export.


### Step 4 · Furnishing types and interactive treatment previews

- The demo and editor rank up to three treatment options by remaining absorption deficit, octave deviations
  and proximity to the target centre. Preview one, compare six bands, then undo. Editing the room cancels
  the preview. The feature switch is `FEATURES.treatmentPreviews`.
- Treatments replace covered area. The catalogue links to existing unchecked material entries for carpet,
  draped velour and rigid-backed fibre panels. The rug estimate uses heavy carpet on underlay. Check fit separately.
- Schema v6 saves furnishing types and optional sourced equivalent areas per object. Unassigned boxes retain
  their original face materials and show a warning. A typed item with no measurements contributes no absorption
  and appears in the list of omissions. No per-object defaults were assumed. Older documents remain readable.
- The API accepts v6 in existing room geometry JSON. Deploy the backend before saving typed rooms.


### Step 3: plain-language verdicts and room-type targets
- **Room-type targets** in `shared/targets/room-types.json`: per room type and market, a target for T_mid (mean of
  500 Hz and 1 kHz, Eyring), fixed or volume-dependent, an optional per-octave tolerance, the cited sources with
  what each one actually covers, a rationale, and what kind of number it is (`basis`): residential targets are
  **guidance** (no norm sets a reverberation requirement for homes; living room and kitchen/dining 0.4–0.6 s,
  bedroom 0.3–0.5 s, from measured furnished dwellings and the T0 = 0.5 s dwelling convention of ISO 16283-1);
  home office and small office use the DIN 18041:2016 group A3 formula T = 0.32·lg V − 0.17 s ± 20 %; café uses
  DIN 18041 group B3 (A/V ≥ 0.20 → T ≤ 0.8 s) with the app's own 0.4 s lower limit. **None of the standards could
  be read in full in this step, so every target is marked `checkedAgainstSource: false`** and the app says so.
  The `pl` market inherits the defaults until the PN-B-02151-4:2015 requirements are read and added.
- **Verdict engine** (`frontend/src/app/acoustics/verdict.ts`, pure): level (very echoey, slightly echoey,
  comfortable, slightly dry, very dry; thresholds in the targets file), how far off (s and %), bands outside the
  tolerance, and the absorption change at mid frequencies to reach the nearest limit and the middle of the range
  (ΔA = 0.161·V / T_target − A_now, with A_now = 0.161·V / T_mid). Hand-checked tests.
- **Plain-language verdict on the estimate card** (editor and demo): room-type picker, a headline such as "The living
  room will sound echoey", the absorption needed, the bands that stand out, what kind of target it is and whether it
  has been checked, the sources on demand (citation, item, what the source covers), a market picker, and the band
  table with the range that fits per band. Without a room type the card asks for one instead of guessing.
- **Localisation**: a small signal-based runtime dictionary (`frontend/src/app/i18n/`, no new dependency). Core texts
  (warnings, verdicts, target notes, room types) in `acoustics/messages.en.ts`, demo and card texts in
  `i18n/ui.en.ts`; empty `messages.pl.ts` and `ui.pl.ts` ready to fill (missing keys fall back to English; numbers
  use the language's format). Angular's build-time `$localize` was not chosen: the core builds texts from codes in
  plain TypeScript without Angular, and `$localize` needs one build per language.
- **Room type for signed-in rooms is room metadata**, not geometry: `rooms.room_type` column (migration
  `AddRoomType`), returned by `GET /api/rooms` and `GET /api/rooms/{id}`, settable on create and with
  `PATCH /api/rooms/{id}` (`{ "roomType": "bedroom" }`; the name and room type can each be left out). Unknown types
  return 422 `room.unknown_type`. Changing it saves right away and creates no new version. The ids are checked
  against the targets file by a backend test.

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
