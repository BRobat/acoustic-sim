# Next iteration · Step 6 · Validate against measured rooms

Read the README and changelog, then implement the validation harness below.

## Product in one paragraph

"Make the room sound as good as it looks": a fast acoustic comfort check plus a shortlist of good-looking fixes, for
interior architects working mainly on flats and small homes (sometimes small offices or cafés). Not a full simulation
suite. Flow: input the space, then review/correct the interpreted geometry, assign materials and furnishings, get a
plain-language verdict, try fixes interactively, and export a one-page client PDF. Results are design-guidance
estimates, never certified compliance; the model's limits are always shown (diffuse field; not for long/coupled
rooms, low-frequency modes or sound insulation between flats). Cheap to run (browser-side), free tier plus paid
features later (keep features separable, no billing yet), English first and structured for Polish.

Roadmap: 1 calculation core + cited materials (done) · 2 geometry review + warnings + demo (done) · 3 verdicts +
room-type targets (done) · 4 treatment previews and furnishing types (done, object values pending) · 5 one-page PDF report (done) · **6 validation
harness (reference rooms with measured RT60 + script reporting error per band)** · 7 imports (DXF first, then OBJ).

## Where things are

| What | Where |
|---|---|
| Calculation core (pure TS, no Angular) | `frontend/src/app/acoustics/`: `reverb.ts` (Sabine/Eyring, objects, contributions), `air.ts`, `surfaces.ts` (openings), `warnings.ts`, `targets.ts`, `verdict.ts`, `material-library.ts`, `estimator.ts` |
| Client PDF | `frontend/src/app/report/client-report.ts` maps the live estimate and preview. `download.ts` draws a single A4 page. |
| Treatment data and previews | `shared/furnishings/catalogue.json`, `acoustics/furnishings.ts`, `acoustics/fixes.ts` |
| Object measurements and types | `editor/panels/furniture-panel.component.ts`, `editor/room-model/serialize.ts`, backend `Geometry/Furniture.cs` |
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

## Step 6 task

- Collect reference rooms with traceable measured reverberation times and documented geometry, finishes,
  furnishings, occupancy and measurement conditions. Keep these separate from the hand-calculated formula tests.
- Run the same browser estimator against each room. Report measured and estimated seconds, signed differences
  and absolute errors per octave band. Mark missing bands and unverified inputs explicitly.
- Test the error calculations with synthetic fixtures. Clearly separate these from empirical results.
  Document how to run the comparison and update the changelog and Step 7 handoff.

## PDF review

- Compare current and preview exports in the demo and editor. Check page fit with long names, warnings,
  a combined treatment and Polish number formatting. Long titles are shortened to fit.
- The report uses the larger of the two Schroeder frequencies for the caution about bass.
  The plan is schematic. The proposed treatment areas do not imply a particular position.

## Step 4 limitations to preserve in reports

- The approved flat treatments reference existing unchecked library rows. Heavy carpet on underlay is a proxy
  for a heavy rug with underlay. Window area is the projected coverage of the drape. Areas can span several
  surfaces and do not guarantee a physical fit. The preview resets on edits and is never saved as geometry.
- No verified per-object values were supplied. A typed box keeps its displacement but contributes absorption only
  with a designer-entered source and six equivalent areas. Unassigned boxes keep the legacy surface calculation.
  Before adding object defaults, review the actual test reports and obtain source approval.
- Detailed solvers still use box materials. The new ratings apply to the browser estimate only.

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
