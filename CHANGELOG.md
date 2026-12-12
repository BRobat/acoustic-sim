# Changelog

Short notes per shippable step. Newest first.

## Unreleased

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
