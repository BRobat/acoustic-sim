# Next iteration: Step 3, plain-language verdicts and room-type targets

Paste the "Prompt" section into a new Claude Code session on this repository. The rest of this file is context the
prompt points to.

## Prompt

> Read `docs/next-iteration.md`, `README.md` and `CHANGELOG.md` first. Then implement Step 3 as described under
> "Step 3 task" in `docs/next-iteration.md`, following the conventions listed there. Before writing target values,
> show me the sources you intend to cite and what each one actually covers, and wait for my approval. Add tests for
> every calculation change, update `CHANGELOG.md`, and at the end rewrite `docs/next-iteration.md` for Step 4.

## Product in one paragraph

"Make the room sound as good as it looks": a fast acoustic comfort check plus a shortlist of good-looking fixes, for
interior architects working mainly on flats and small homes (sometimes small offices or cafés). Not a full simulation
suite. Flow: input the space, then review/correct the interpreted geometry, assign materials and furnishings, get a
plain-language verdict, try fixes interactively, and export a one-page client PDF. Results are design-guidance
estimates, never certified compliance; the model's limits are always shown (diffuse field; not for long/coupled
rooms, low-frequency modes or sound insulation between flats). Cheap to run (browser-side), free tier plus paid
features later (keep features separable, no billing yet), English first and structured for Polish.

Roadmap: 1 calculation core + cited materials (done) · 2 geometry review + warnings + demo (done) · **3 verdicts +
room-type targets** · 4 interactive furnishing/treatment swaps · 5 one-page PDF report · 6 validation harness
(reference rooms with measured RT60 + script reporting error per band) · 7 imports (DXF first, then OBJ).

## Where things are

| What | Where |
|---|---|
| Calculation core (pure TS, no Angular) | `frontend/src/app/acoustics/`: `reverb.ts` (Sabine/Eyring, objects, contributions), `air.ts`, `surfaces.ts` (openings), `warnings.ts` + `messages.en.ts`, `material-library.ts`, `estimator.ts` |
| Adapter from the editor's room document | `frontend/src/app/acoustics/from-room-doc.ts` (`analyseRoomDoc` = estimate + facts + warnings) |
| Live estimate card (editor and demo) | `frontend/src/app/editor/panels/reverb-card.component.ts` |
| Demo page (no sign-in, localStorage) | `frontend/src/app/demo/` (`demo.store.ts` holds `ROOM_TYPES` and the form, including the room type) |
| Room geometry, validation, openings, quick room | `frontend/src/app/editor/room-model/` (mirrors backend rules), `backend/src/Acoustics.Domain/` |
| Material library (cited) | `shared/materials/library.json`, mirrored in `backend/.../Persistence/BuiltInMaterials.cs` |
| Hand-checked RT60 cases | `shared/reference-cases/rt60/*.json` (run by Vitest and xUnit) |
| Feature flags | `frontend/src/app/core/features.ts` (`detailedSimulation: false` hides the server solvers) |

## Conventions

- **Honesty about sources.** Every number that comes from a source cites it. Never invent edition, page, report
  numbers or values; if a source cannot be verified in the session, mark it (`checkedAgainstSource: false`) and say
  so. Ask the user before relying on a source whose content you cannot check.
- **Never silently guess.** Missing materials, impossible input and blocking geometry problems are reported to the
  user, not papered over with defaults.
- Calculation code stays separate from UI code and gets unit tests with hand-checked numbers. New shared data goes in
  `shared/` (both stacks can read it); the backend mirrors it when it needs it, guarded by a sync test.
- User-facing texts produced by the core are codes plus parameters, with language files (`messages.en.ts`); a Polish
  file will follow the same shape.
- Keep `CHANGELOG.md` updated per step. Format touched frontend files with Prettier (`npx prettier --write <files>`).

## Running tests in a fresh container

```bash
cd frontend && npm ci && npx ng test --watch=false
```

```bash
apt-get update && apt-get install -y dotnet-sdk-10.0
```

```bash
cd backend && dotnet test tests/Acoustics.Domain.Tests
```

The API tests need Docker (Testcontainers starts Postgres). If the Docker daemon is not running, start it in the
background with `dockerd`, then run `dotnet test tests/Acoustics.Api.Tests`. The solver tests take about 8 minutes.

## Step 3 task

1. **Targets config** `shared/targets/room-types.json`, one entry per room type in `ROOM_TYPES` (living room,
   bedroom, home office, kitchen/dining, small office, café): a target range for T_mid (mean of 500 Hz and 1 kHz,
   Eyring), optionally depending on volume, an optional tolerance band per octave, the cited source, what the source
   actually covers, and `checkedAgainstSource`. Make it adjustable per market (e.g. a `market` key or one file per
   market). Candidate sources to evaluate: DIN 18041:2016 (rooms of groups A and B), PN-B-02151-4:2015 (Polish
   requirements for reverberation in rooms of public and office buildings), and guidance literature for dwellings.
   **Caveat:** most norms set no reverberation requirement for living rooms and bedrooms. Residential targets will
   probably be guidance values, and the app must say so instead of presenting them as requirements. Show the user the
   proposed sources and values before committing them.
2. **Verdict engine** (pure, in `acoustics/`): compare the estimate with the target and return a level (for example
   too echoey, slightly echoey, comfortable, slightly dry, too dry), how far off it is, the frequency bands that stand
   out, and the extra absorption area needed at mid frequencies to reach the target
   (ΔA = 0.161·V / T_target − A_now, Sabine), which Step 4 will turn into fixes. Output codes plus parameters only;
   hand-checked unit tests.
3. **Plain-language verdict in the UI**: the room type (already in the demo form) drives a short headline such as
   "The living room will sound echoey", with the band table on demand and the target's source visible. The disclaimer
   and the model's limits stay visible.
4. **Localisation structure**: pick a lightweight approach (recommendation: a small signal-based runtime dictionary,
   no new dependency, since many texts are built from codes and parameters in TypeScript), move the user-facing
   strings of the demo flow and the estimate card into English message files, and leave the Polish file ready to
   fill. Mention the alternative (Angular's build-time `$localize`) and why it was not chosen, or ask the user.
5. **Where the room type lives for signed-in rooms**: today it exists only in the demo form. Decide with the user
   whether it belongs in the geometry document (a schema bump, like v5 for openings) or as room metadata on the
   backend's Room entity (recommended: metadata, since it is not geometry).

## Known limitations to keep in mind

- Furniture boxes still take a surface material, which is wrong for sofas, beds and shelves. The core already
  supports objects with an absorption area per object; Step 4 adds a furnishing catalogue with cited per-object
  values.
- Draped curtain coefficients apply to the flat area the curtain covers; explain that when curtains become a fix.
- Textbook material values are marked `checkedAgainstSource: false` until someone confirms edition and page.
- The UI is still the dark engineering style; a designer-friendly visual refresh is not scheduled yet.
