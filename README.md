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
| `CHANGELOG.md` | What changed, per step. |

## Running

The demo needs no backend at all: start the frontend and open <http://localhost:4200/demo>.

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

## Adding a material

1. Add it to `shared/materials/library.json` with a `source` (reference key and the item's name in that source).
2. Mirror it in `backend/src/Acoustics.Infrastructure/Persistence/BuiltInMaterials.cs` and add an EF migration
   (`dotnet ef migrations add <Name> --project src/Acoustics.Infrastructure --startup-project src/Acoustics.Api`).
3. Tests check that the library is well-formed and that the backend seed matches it.

## Adding a reference case

Drop a JSON file into `shared/reference-cases/rt60/` (copy an existing one) with the hand calculation written out in
`handCalculation`. Both test suites pick it up automatically.
