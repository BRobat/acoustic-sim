# Acoustic comfort check

"Make the room sound as good as it looks." A fast acoustic comfort check for interior architects and designers,
mainly for residential interiors: describe the room, review the model, pick materials and furnishings, and get a
plain-language verdict with good-looking fixes.

Results are **design-guidance estimates, not certified acoustic compliance**. The model assumes a diffuse sound
field. It is not reliable for long or coupled rooms or low-frequency room modes, and it does not cover sound
insulation between flats or neighbour noise.

## Repository layout

| Path | What |
|---|---|
| `frontend/` | Angular app. `src/app/acoustics/` is the calculation core (pure TypeScript, runs in the browser). |
| `backend/` | .NET 10 API (rooms, materials, sign-in) and the detailed solvers (currently hidden in the UI). |
| `shared/materials/library.json` | Built-in material library with a citation for every entry. |
| `shared/reference-cases/rt60/` | Hand-checked RT60 cases, run by both the frontend and backend tests. |
| `shared/targets/room-types.json` | Room-type targets for the verdict, per market, with sources and what they cover. |
| `frontend/src/app/i18n/` | Runtime translations (English filled, Polish ready to fill). |
| `CHANGELOG.md` | What changed, per step. |

## Running

For the demo with precomputed results, start the frontend and open <http://localhost:4200/demo>.

The demo opens a furnished living room or your last local edit. Switch between **Empty**,
**Furnished** and **Improved** below the model. **Improvements** starts with a suggested 6 m²
rug. Adjust the rug area, choose window coverage or try wall panels. The proposal stays available
while switching views and resets on reload. Room edits are saved separately in this browser.
**Edit room** also offers custom setup and recovery of an earlier demo room.

Select **Acoustics & PDF** to review and export the current view. The improved report compares
the proposal against the furnished design. Unrated typed furnishings displace air but contribute
no absorption. Check the material assumptions and placement before specifying products.

The living room opens above the sofa with both speaker paths visible. Expand **Music clarity**
to toggle the lines to the armchair. Press **F** to restore the opening view.
Select a speaker and drag to reposition it. Empty and Furnished have precomputed C80
values for the original layouts. Other layouts show live distances and furniture obstructions.

To enable **Recalculate C80** for edits and treatment previews, run these commands from
the repository root and open `/demo` at the address printed by the .NET server.

```sh
(cd frontend && npm run build)
dotnet run --project backend/tools/ListeningDemo -c Release -- --serve
```

This optional demo server serves the built frontend and runs one calculation at a time.
Only requesting a calculation sends the acoustic model to the solver. It does not save rooms.

Use the room selector to open **Listening room**. Compare **Room divider** and **Along wall**
with the same speaker and seat, then try the other channel. The green marker represents ear
height. Expand **How to read this** for all six C80 bands and the simulation assumptions.
These are fixed, precomputed comparisons. See [the calculation notes](docs/listening-room.md)
for how to regenerate them. The living room stays editable and retains its proposal.

In the living room, select a wall or item of furniture, then drag. Walls stop at the last
clear grid position. Furniture stops at the first contact with a wall or another item.
Alt-drag adjusts height. Corner drags, numeric edits, rotations and resizing still rely on
the existing geometry checks. Empty is a view of the same room, so the furniture in the
furnished design still limits wall movement.

```bash
cd frontend && npm ci && npm start
```

Whole app without a backend (mock data in the browser):

```bash
cd frontend && npm ci && npm run start:mock
```

Tests:

```bash
cd frontend && npx ng test --watch=false
cd backend && dotnet test   # the API tests need Docker (Testcontainers starts Postgres)
```

## Trying acoustic treatments

Choose a room type in the demo or editor. Choose a treatment below the 3D model to compare
the verdict and six octave bands. **Original** returns to the current room. Changes to the room also reset
the preview. Suggestions are temporary and depend on the target and available surfaces. Check installation
conditions and physical fit separately.

Select an individual furniture box to assign its type. If you have a test report, enter its source and six
equivalent absorption areas per item in m² from 125 Hz through 4 kHz. A typed item without a measurement
is flagged and excluded from absorption. Unassigned boxes retain the original surface estimate.

## Downloading a client report

In the demo or editor, select a room type and choose **Download PDF** on the estimate card.
For a comparison, choose a treatment below the model first. The download includes the current
design and the proposal. **Original** returns to the current design alone. Fix any blocking
geometry issues or missing materials before exporting.

The browser builds one A4 page locally using jsPDF and the bundled Lato fonts
([SIL Open Font License](frontend/public/fonts/OFL.txt)). The room name and the names of unrated
items can appear in the report. Review the PDF before sharing it with a client.

## Adding a material

1. Add it to `shared/materials/library.json` with a `source` (reference key and the item's name in that source).
2. Mirror it in `backend/src/Acoustics.Infrastructure/Persistence/BuiltInMaterials.cs` and add an EF migration
   (`dotnet ef migrations add <Name> --project src/Acoustics.Infrastructure --startup-project src/Acoustics.Api`).
3. Tests check that the library is well-formed and that the backend seed matches it.

## Changing a target or adding a market

Targets live in `shared/targets/room-types.json`. Each entry says what kind of number it is (`basis`: `guidance`,
`adapted-from-standard` or `standard`), cites its sources (`references`, each with what it actually `covers`) and
stays `checkedAgainstSource: false` until someone has compared it with the printed source. A market can `extend`
another and override only some room types. Tests check the file's shape; the backend checks the room-type ids.

## Translating

Core texts (warnings, verdicts, room types) are in `frontend/src/app/acoustics/messages.en.ts`, UI texts in
`frontend/src/app/i18n/ui.en.ts`. Fill the matching `*.pl.ts` files; missing keys fall back to English, and a test
fails if a translation uses a key or `{placeholder}` the English file does not have.

## Adding a reference case

Drop a JSON file into `shared/reference-cases/rt60/` (copy an existing one) with the hand calculation written out in
`handCalculation`. Both test suites pick it up automatically.
