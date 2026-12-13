# Next iteration: Step 4, interactive furnishing and treatment swaps

Paste the "Prompt" section into a new Claude Code session on this repository. The rest of this file is context the
prompt points to.

## Prompt

> Read `docs/next-iteration.md`, `README.md` and `CHANGELOG.md` first. Then implement Step 4 as described under
> "Step 4 task" in `docs/next-iteration.md`, following the conventions listed there. Before adding furnishing or
> treatment data, show me the sources you intend to cite and what each one actually covers, and wait for my
> approval. Add tests for every calculation change, update `CHANGELOG.md`, and at the end rewrite
> `docs/next-iteration.md` for Step 5.

## Product in one paragraph

"Make the room sound as good as it looks": a fast acoustic comfort check plus a shortlist of good-looking fixes, for
interior architects working mainly on flats and small homes (sometimes small offices or cafés). Not a full simulation
suite. Flow: input the space, then review/correct the interpreted geometry, assign materials and furnishings, get a
plain-language verdict, try fixes interactively, and export a one-page client PDF. Results are design-guidance
estimates, never certified compliance; the model's limits are always shown (diffuse field; not for long/coupled
rooms, low-frequency modes or sound insulation between flats). Cheap to run (browser-side), free tier plus paid
features later (keep features separable, no billing yet), English first and structured for Polish.

Roadmap: 1 calculation core + cited materials (done) · 2 geometry review + warnings + demo (done) · 3 verdicts +
room-type targets (done) · **4 interactive furnishing/treatment swaps** · 5 one-page PDF report · 6 validation
harness (reference rooms with measured RT60 + script reporting error per band) · 7 imports (DXF first, then OBJ).

## Where things are

| What | Where |
|---|---|
| Calculation core (pure TS, no Angular) | `frontend/src/app/acoustics/`: `reverb.ts` (Sabine/Eyring, objects, contributions), `air.ts`, `surfaces.ts` (openings), `warnings.ts`, `targets.ts`, `verdict.ts`, `material-library.ts`, `estimator.ts` |
| Room-type targets (cited, per market) | `shared/targets/room-types.json`, loaded by `acoustics/targets.ts` (`targetFor`, `resolveTarget`) |
| Verdict | `acoustics/verdict.ts` (`roomVerdict`): level, offBy, bands, `absorption.toLimit` / `toCentre` (ΔA at mid frequencies) |
| Adapter from the editor's room document | `acoustics/from-room-doc.ts` (`analyseRoomDoc` = estimate + facts + warnings) |
| Live estimate card with verdict (editor and demo) | `frontend/src/app/editor/panels/reverb-card.component.ts` |
| Messages | Core codes: `acoustics/messages.en.ts` (+ `messages.pl.ts`); UI: `i18n/ui.en.ts` (+ `ui.pl.ts`); `i18n/i18n.service.ts` (`t(key, params)`, `lang` signal) |
| Room type | Demo: `demo/demo.store.ts` form; editor: `EditorStore.roomType`, saved by `RoomSessionService.setRoomType` (PATCH, room metadata); backend `Room.RoomType`, `Acoustics.Domain/Rooms/RoomTypes.cs` |
| Target market preference | `core/settings/settings.service.ts` (`targetsMarket`) |
| Demo page (no sign-in, localStorage) | `frontend/src/app/demo/` |
| Room geometry, validation, openings, furniture, quick room | `frontend/src/app/editor/room-model/` (mirrors backend rules), `backend/src/Acoustics.Domain/` |
| Material library (cited) | `shared/materials/library.json`, mirrored in `backend/.../Persistence/BuiltInMaterials.cs` |
| Hand-checked RT60 cases | `shared/reference-cases/rt60/*.json` (run by Vitest and xUnit) |
| Feature flags | `frontend/src/app/core/features.ts` (`detailedSimulation: false` hides the server solvers) |

## Conventions

- **Honesty about sources.** Every number that comes from a source cites it. Never invent edition, page, report
  numbers or values; if a source cannot be verified in the session, mark it (`checkedAgainstSource: false`) and say
  so. Ask the user before relying on a source whose content you cannot check. (In the Step 3 session the network
  blocked the standards' publishers and secondary sites, so nothing could be checked; ask the user to allow hosts
  or paste the relevant tables if that is still the case.)
- **Never silently guess.** Missing materials, impossible input, blocking geometry problems and an unset room type
  are reported to the user, not papered over with defaults.
- Calculation code stays separate from UI code and gets unit tests with hand-checked numbers. New shared data goes in
  `shared/` (both stacks can read it); the backend mirrors it when it needs it, guarded by a sync test.
- User-facing texts are codes plus parameters or message keys, never literals in components: add English to
  `messages.en.ts` (core) or `ui.en.ts` (UI) and use `I18nService.t`. Older editor panels still have literals;
  convert the ones you touch.
- Keep `CHANGELOG.md` updated per step. Format touched frontend files with Prettier (`npx prettier --write <files>`).

## Running tests in a fresh container

```bash
cd frontend && npm ci && npx ng test --watch=false
```

```bash
cd backend && dotnet test tests/Acoustics.Domain.Tests
```

The environment's setup script installs the .NET 10 SDK; if `dotnet` is missing, run
`apt-get update && apt-get install -y dotnet-sdk-10.0`. The API tests need Docker (Testcontainers starts Postgres).
If the Docker daemon is not running, start it in the background with `dockerd`, then run
`dotnet test tests/Acoustics.Api.Tests`. The solver tests take about 8 minutes. EF migrations:
`dotnet tool restore`, then `dotnet ef migrations add <Name> --project src/Acoustics.Infrastructure --startup-project src/Acoustics.Api`.

## Step 4 task

1. **Furnishing catalogue** `shared/furnishings/catalogue.json`: common residential and small-office items (sofa,
   armchair, bed, bookshelf full/empty, rug, curtains as a fix, upholstered chairs, acoustic panels, ceiling
   rafts, a person) with an **equivalent absorption area per object** per octave (m², ISO 354 for single objects)
   or, for flat items, an absorption coefficient and area. Cite each value; mark unchecked ones. Mirror on the
   backend only if the backend needs it (it currently does not run the estimate).
2. **Furniture boxes get a furnishing type** instead of a surface material (today a sofa is a box with a surface
   material, which is wrong). The core already supports objects (`AbsorbingObject` in `reverb.ts`); extend the
   adapter (`from-room-doc.ts`) to pass furnishings as objects. This is a geometry change: decide with the user
   whether it is a schema bump (v6) and how existing boxes migrate (never silently: flag boxes without a type).
3. **Fix suggestions** (pure, in `acoustics/`): from the verdict's `absorption.toLimit` / `toCentre` and the bands
   that stand out, propose a short ranked list of fixes from the catalogue (e.g. "add a 2 × 3 m rug and lined
   curtains", "add 4 m² of wall panels"), each with its effect on T_mid and the bands, and a note when a fix mainly
   helps high frequencies (rugs, curtains) while the problem is in the bass. Keep it deterministic and tested with
   hand-checked numbers.
4. **Interactive swaps in the UI**: try a fix with one click, see the verdict update live, undo it; compare
   before/after. Keep the fix list separable as a possible paid feature (a flag in `features.ts`).
5. **Curtains**: draped curtain coefficients apply to the flat area the curtain covers; explain that in the UI when
   curtains are offered as a fix.

## Open items from Step 3

- **Targets are unchecked.** Confirm against the printed standards: DIN 18041:2016-03 group A3 formula, its volume
  range (assumed 30–1000 m³), the tolerance band (the 4 kHz factors −35 %/+20 % are from memory), the group B3/B4
  A/V values and their height dependence above 2.5 m. Read PN-B-02151-4:2015 and add its office and restaurant
  requirements to the `pl` market. Read Díaz & Pedrero (2005) in full to refine the residential ranges.
- For small rooms (< 30 m³) the A3 formula is clamped and the card says so; the resulting home-office target
  (about 0.24–0.36 s) is strict for a furnished small room. Revisit once the standard has been checked.
- The café's upper limit ignores ceiling height (DIN's A/V value depends on it above 2.5 m).
- Polish message files are empty; there is no language switch in the UI yet (`I18nService.setLang` exists).
- Material names come from the library or the user's own materials and are not translated yet (library entries
  have a stable `key` for that).

## Known limitations to keep in mind

- Textbook material values are marked `checkedAgainstSource: false` until someone confirms edition and page.
- The UI is still the dark engineering style; a designer-friendly visual refresh is not scheduled yet.
- Dragging part of a wall (slice) keeps windows on the longest piece with their old offsets.
