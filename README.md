# Stormchaser

Follow the biggest storms on Earth in real time on a 3D globe: satellite, radar, warnings, stations, webcams, live
streams and lightning around each storm. Personal project; open data only.

- Plan: [docs/DEVELOPMENT_PLAN.md](docs/DEVELOPMENT_PLAN.md) (Phase 0 status in §11)
- Account setup and deploy: [docs/SETUP.md](docs/SETUP.md)
- Data sources and how to reach them: [docs/data-access.md](docs/data-access.md)
- Spike notes: [docs/spikes/](docs/spikes/)
- Archived test cases: [data/cases.json](data/cases.json)

## Layout

| Path | What |
|---|---|
| `apps/web` | Vite + React + TypeScript + CesiumJS PWA |
| `workers/api` | Cloudflare Worker: API over R2/D1, allowlisted CORS proxy |
| `packages/schema` | Shared JSON Schema → TS types (`npm run build -w packages/schema`) and Pydantic models |
| `ingest` | Python ingest jobs (uv), run by GitHub Actions cron |
| `data` | Curated data: `cases.json` now; `featured.json` and `chasers.json` later |

## Develop (Windows / PowerShell)

```powershell
npm install
npm run dev                 # web app on http://localhost:5173
npm run worker:dev          # API Worker on http://localhost:8787 (simulated R2/D1)
```

```powershell
npm run lint; npm run typecheck; npm test; npm run build
```

```powershell
cd ingest; python -m uv sync; python -m uv run pytest; python -m uv run stormchaser-ingest
```

Spike pages (dev server): `/spikes/data-access.html` (needs the Worker too) and `/spikes/nexrad.html`.

Optional env: copy `apps/web/.env.example` to `apps/web/.env.local` (Cesium ion token for terrain) and
`workers/api/.dev.vars.example` to `workers/api/.dev.vars` (API keys).

## Attribution
Imagery from NASA GIBS / NOAA GOES; radar from NOAA NEXRAD via Unidata/AWS Open Data and the Iowa Environmental
Mesonet; warnings from the National Weather Service and IEM; outlooks and reports from the Storm Prediction Center.
