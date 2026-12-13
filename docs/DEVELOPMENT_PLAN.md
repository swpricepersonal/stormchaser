# Stormchaser — Development Plan

*Drafted 2026-12-12. Living document: update it as decisions change. Phase 0 status: see §11.*

Stormchaser is a web app (responsive PWA) for following the biggest storms on Earth in real time. It gathers satellite, radar, warnings, surface observations, webcams, live streams, lightning and specialty data around each storm, and presents them on a 3D globe you can spin, tilt and zoom, with a "mission control" interface.

---

## 1. Decisions so far

| Area | Decision |
|---|---|
| Platform | Web + mobile, as one responsive PWA codebase |
| Storm types | Severe convective storms (**MVP**), then tropical cyclones (phase 6) |
| Severe coverage | **US only** (NEXRAD / NWS / SPC) |
| Audience | Weather enthusiasts: technical depth, real products, real units |
| Project goal | Personal / portfolio. Polish matters more than scale |
| Budget | **$0/month**: free tiers and open data only |
| Accounts | None. Favorites and settings stay in `localStorage` |
| Build mode | Mostly AI-assisted, so work is planned as discrete, testable tasks |
| Core data layers | Satellite, radar, warnings & forecasts, surface stations |
| Experience layers | Public webcams, live streams / chasers, lightning, recon & specialty |
| Time model | Live, plus **full storm history** (replay a storm's whole life) |
| Featuring | Automatic intensity ranking, plus curated picks by the owner |
| Visual style | **Dark mission control** |
| Storm panel | **Hybrid**: a right-hand drawer, plus pins on the globe at each source's real location |
| Convective storm model | **Nested**: an Event (outbreak) contains tracked Cells |
| Wow features | Animated cloud layer, 3D volumetric radar, animated wind field, cinematic fly-to and tour mode |
| Mobile | Full feature parity, with heavy effects scaled down by device tier |

### Timing note
Today is mid-December, the quietest part of the US severe weather season. Two things follow:
1. **Replay mode is built from day one.** Most development and testing runs against archived outbreaks. This also provides the "full storm history" feature.
2. **Target: Phases 0–3 done by early March 2027**, so the live MVP is ready for the spring peak (April–June).

---

## 2. Architecture ($0 budget)

```
                       ┌──────────────────────────────────────────┐
                       │  Public open data (no cost)              │
                       │  NOAA on AWS: NEXRAD L2/L3, MRMS, GOES,  │
                       │  HRRR/GFS · NASA GIBS · api.weather.gov  │
                       │  SPC · IEM · NDBC · Windy · YouTube      │
                       └───────┬─────────────────────┬────────────┘
                               │ scheduled pulls     │ live, on-demand
                ┌──────────────▼──────────┐          │
                │ Ingest (Python)         │          │
                │ GitHub Actions cron     │          │
                │ every 5–10 min          │          │
                │ - storm/cell tracking   │          │
                │ - ranking               │          │
                │ - history snapshots     │          │
                │ - wind field tiles      │          │
                │ - lightning (GLM)       │          │
                └──────────────┬──────────┘          │
                   writes JSON │ / PNG               │
                ┌──────────────▼──────────┐   ┌──────▼──────────────────┐
                │ Cloudflare R2 (10 GB)   │   │ Cloudflare Worker       │
                │ + D1 (SQLite, 5 GB)     │◄──┤ - thin API over R2/D1   │
                │ storms, tracks, history │   │ - CORS proxy + caching  │
                └─────────────────────────┘   │ - hides API keys        │
                                              └──────┬──────────────────┘
                                                     │
                                  ┌──────────────────▼─────────────────┐
                                  │ Web app: Cloudflare Pages (PWA)    │
                                  │ Vite + React + TS + CesiumJS       │
                                  │ Web Workers: radar decode, particles│
                                  └────────────────────────────────────┘
```

### Key choices and why

| Choice | Why |
|---|---|
| **CesiumJS** for the globe | True 3D globe with terrain, time-dynamic data (its clock and timeline match our scrubber), WMTS imagery (GIBS), and custom primitives for volumetric radar. deck.gl/MapLibre is lighter but weaker for real 3D volumes and time. |
| **React + TypeScript + Vite**, **Zustand** for state, **TanStack Query** for data fetching | Mainstream and well supported, which suits AI-assisted development. |
| **uPlot** for charts | Very fast and tiny. Good for many station time series at once. |
| **Python for ingestion** | MetPy, Py-ART/xradar, xarray and numpy are the right tools for radar, GRIB and netCDF. Nothing comparable exists in JavaScript. |
| **GitHub Actions cron** as the ingest runner | Free compute. A **public repo** gets unlimited minutes; a private repo is capped at 2,000 min/month, which forces a ~15–20 min cadence. Cron can drift 5–15 min, which is acceptable for history and tracking. Truly live layers are fetched directly by the client. |
| **Cloudflare Pages + Workers + R2 + D1** | Generous free tiers, and **R2 has zero egress fees**, so serving imagery tiles and JSON costs nothing. |
| **History stores metadata, not imagery** | Snapshots hold tracks, warnings, reports, station series and ranking. Imagery for replay is *referenced* from public archives that already keep it: GIBS time dimension, IEM radar archive tiles, NEXRAD/GOES on AWS. This keeps storage within the 10 GB free tier. |
| **Shared JSON Schema** (`packages/schema`) | One definition generates both TS types and Pydantic models, so ingest and the front end cannot drift apart. |

### Design principle: everything is time-parameterized
Every ingest job and every client data fetch takes a `valid_time`. "Live" is simply `valid_time = now`. Replay, history and offline testing against archived outbreaks then come at no extra cost.

### Repo layout

```
stormchaser/
  apps/web/             Vite + React + TS + Cesium PWA
    src/globe/          Cesium viewer, layers, pins, camera/tour
    src/panels/         drawer, storm list, monitor wall
    src/layers/         one module per data layer (registry pattern)
    src/workers/        Web Workers (NEXRAD decode, wind particles)
    src/time/           global clock, scrubber, live/replay state
  workers/api/          Cloudflare Worker (API + proxy)
  ingest/               Python (uv), one job per source + tracker + ranker
    tests/fixtures/     recorded raw data from archived cases
  packages/schema/      JSON Schema → TS types + Pydantic models
  data/featured.json    curated picks (edit → commit → Actions publishes)
  .github/workflows/    ingest cron, deploy, tests
  docs/
```

---

## 3. Data sources

All free. ⚠ marks sources whose terms, CORS or limits need checking during the Phase 0 spikes.

### 3.1 Core layers (US severe MVP)

| Layer | Source | Use |
|---|---|---|
| **Radar, 2D** | IEM NEXRAD composite tile service (archive back to the 1990s) | Base reflectivity mosaic on the globe, live and replay |
| **Radar, single site** | NEXRAD Level III on AWS (`unidata-nexrad-level3`, CORS ok) | Per-site reflectivity/velocity, **storm tracking products** (NST storm track, NHI hail, NMD mesocyclone, NTV TVS) |
| **Radar, 3D volume** | NEXRAD Level II on AWS (`unidata-nexrad-level2` archive; the old `noaa-nexrad-level2` now returns 403) and `unidata-nexrad-level2-chunks` (real-time) | Full volume scans for 3D volumetric radar, decoded in a Web Worker |
| **Radar, derived** | MRMS on AWS (`noaa-mrms-pds`) | Composite reflectivity, MESH (hail), rotation tracks (AzShear), echo tops. Feeds the cell tracker and ranking |
| **Satellite** | NASA GIBS WMTS (GOES-East/West, ~10-min cadence, time dimension). ⚠ **~90-day retention only** | Globe-draped satellite layer: GeoColor/visible, clean IR, water vapor. Older replay renders from GOES ABI on AWS (see `docs/data-access.md`) |
| **Satellite, high-res** | GOES on AWS (`noaa-goes19` / `noaa-goes18`), meso sectors at 1-min | Close-up loops of storm tops in the drawer. Rendered by ingest for featured events only |
| **Warnings** | `api.weather.gov/alerts` (GeoJSON, CORS) | Live warning and watch polygons, tornado/severe/flash flood, PDS and emergency tags |
| **Warnings, history** | IEM warnings archive (VTEC) | Warning polygons for replay |
| **Outlooks & reports** | SPC: convective outlooks (GeoJSON), mesoscale discussions, watches, storm reports (CSV) | Outlook shading, MD polygons, tornado/hail/wind report icons |
| **Stations** | `api.weather.gov` observations, IEM ASOS (incl. 1-min), NDBC buoys | Wind, gust, pressure, temp/dewpoint, precip. Pins and charts |
| **Stations, mesonet** | ⚠ Synoptic Data open tier / state mesonets (license varies) | Denser networks. Optional, phase 3+ |

### 3.2 Experience layers

| Layer | Source | Notes |
|---|---|---|
| **Webcams** | Windy Webcams API v3 (free tier) ⚠ | Free tier: low-res images, URLs expire (~10 min), attribution required. Proxy and refresh through the Worker. |
| **Webcams, extra** | State DOT 511 traffic cams (many open), HPWREN | Per-state adapters. Add the states in Tornado Alley/Dixie Alley first. |
| **Live streams** | YouTube Data API v3 ⚠ quota: 10k units/day, `search` costs 100 | Ingest keeps a **curated list of chaser channels** and checks live status cheaply (RSS feed plus `videos.list` at 1 unit), with a few keyword searches per active event. Embedded via the YouTube iframe player. |
| **Chaser positions** | ⚠ Spotter Network (membership/API terms) | Stretch goal. Only if the terms allow it. |
| **Lightning** | GOES GLM L2 (AWS) → ingest → GeoJSON flashes and flash-rate time series | Primary source, fully open. ⚠ Blitzortung/LightningMaps restrict reuse, so leave them out unless permission is granted. |
| **Specialty (severe)** | MRMS rotation tracks and MESH swaths, SPC mesoanalysis images, RAOB soundings (IEM), HRRR fields | Enthusiast "expert" tab: tracks, swaths, a skew-T of the nearest sounding |
| **Wind field** | HRRR (AWS `noaa-hrrr-bdp-pds`, hourly, 3 km) for CONUS; GFS (NOMADS) for global | Ingest writes u/v as PNG-encoded textures to R2 for the particle shader |
| **Recon & tropical** (phase 6) | NHC `CurrentStorms.json`, GIS cones/tracks, ATCF a/b-decks (ensemble spaghetti), NHC recon HDOBs/dropsondes, JTWC, IBTrACS | Tropical phase |

### Attribution
Every layer has an attribution string in the layer registry, shown in an "ⓘ Sources" footer and on each card. Windy, YouTube and NASA GIBS all require this.

---

## 4. Storm model

### 4.1 Entities (in `packages/schema`)

```
Event                      e.g. "Central Plains outbreak — 2027-04-27"
  id, kind: "convective" | "tropical"
  name, status: active | decaying | ended
  start, end?, bbox, centroid_track[]
  score, score_breakdown{}, featured: bool, curator_note?
  cells: Cell[]            (convective only)
  warnings[], reports[], sources[]

Cell                       one radar-tracked storm
  id, event_id, parent_radar_ids[]
  track[]: { t, lat, lon, motion_dir, motion_kt,
             max_dbz, echo_top_kft, mesh_in, azshear, rotation_flag,
             tvs_flag, lightning_rate }
  status, score

Source                     anything you can look at
  id, type: webcam | stream | station | radar_site | sat_sector | sounding
  lat, lon, distance_km, bearing, title, url/embed, attribution
  live: bool, last_update

Snapshot                   history record, one per ingest run per active event
  event_id, valid_time, compact state (cells, warnings, top stations)
```

### 4.2 Cell tracking (US severe)
1. **MVP:** merge **NEXRAD Level III NST storm-track products** across radars. NST cell IDs are per radar ("A3"), so ingest stitches them into global cells by matching position and motion between overlapping radars. Hail (NHI), mesocyclone (NMD) and TVS flags are added to each cell.
2. **Upgrade (phase 4+):** our own tracker on MRMS composite reflectivity: threshold → connected components → centroid matching between frames (SCIT/TITAN-style). It runs on our ingest cadence and gives consistent cross-radar IDs.

### 4.3 Event clustering
Cells, warnings and reports are grouped into an Event by a space-time window (DBSCAN-style clustering on position and time, e.g. 300 km / 3 h). The event is named automatically from the region (state or Plains/Midwest/Southeast) and date. The owner can override the name in `featured.json`.

### 4.4 Ranking ("biggest storms")
Each component is normalized to 0–1, then weighted. The breakdown is shown in the drawer, because enthusiasts will want to see it.

| Component (convective) | Signal |
|---|---|
| Warning severity | Tornado emergency > PDS tornado > tornado (observed) > tornado (radar indicated) > destructive severe > severe |
| Rotation | Max MRMS AzShear, TVS / mesocyclone count |
| Hail | Max MESH |
| Reports | SPC tornado/hail/wind reports, weighted by type |
| Lightning | GLM flash rate (with jump detection) |
| Breadth | Number of active cells and warnings |

Tropical scoring (phase 6): Vmax, minimum pressure, ACE to date, wind-radii size, and landfall threat.

**Curated picks:** `data/featured.json` holds `{event_id, pin: true, note, rename}`. You edit it on GitHub (or in a Claude session) and commit, and the next ingest run publishes it. No admin UI or accounts needed.

---

## 5. User interface

### 5.1 Visual language: dark mission control
- **Palette:** background `#06080B`; panels are translucent `rgba(14,18,24,0.72)` with backdrop blur and 1 px hairline borders `#1E2A36`; primary accent **cyan `#3DE0FF`**; secondary accent amber `#FFB020`.
- **Hazard colors follow NWS conventions**, so they read instantly: tornado red, severe thunderstorm orange/yellow, flash flood green, PDS/emergency magenta. Radar uses standard NWS dBZ ramps, with an optional alternate palette.
- **Type:** Inter (UI) plus JetBrains Mono (all numbers, readouts, timestamps, UTC clock).
- **Motion:** quick 150–250 ms panel transitions, a pulsing ring on LIVE items, and a radar-sweep shimmer on loading states. Respect `prefers-reduced-motion`.
- **Units:** kt / mph / km/h, mb / inHg, °F / °C, chosen in settings and stored in localStorage. The enthusiast default is kt / mb / °F.

### 5.2 Layout (desktop)

```
┌──────────────────────────────────────────────────────────────────────────┐
│ STORMCHASER   ● LIVE  21:47:03Z   [search storms/places]   ⚙  ⓘ         │ top bar
├────────┬───────────────────────────────────────────────┬─────────────────┤
│ TOP    │                                               │ CENTRAL PLAINS  │
│ STORMS │      (cam)          (stn 58kt)                │ OUTBREAK  ★     │
│ ▲ 0.94 │           ⟋ cell A7 ▸ 45kt                    │ score 0.94 ▾    │
│ Plains │    (live)    ◉◉◉  TOR                         │─────────────────│
│ ~~~~~~ │           ◉◉◉◉◉                               │ ▸ Overview      │
│ ▲ 0.71 │    (cam)        (stn)     (cam)               │ ▸ Cells (12)    │
│ Dixie  │                                               │ ▸ Radar         │
│ ~~~~~~ │                  GLOBE                        │ ▸ Satellite     │
│────────│                                               │ ▸ Sources (34)  │
│ LAYERS │                                               │ ▸ Alerts (9)    │
│ ☑ Sat  │                                               │ ▸ Expert        │
│ ☑ Radar│                                               │                 │
│ ☐ Wind │  ◀ ▶ ⏸  ├──▲──▲───▲▲────────────●┤ 1x 4x LIVE │ [Monitor Wall ⊞]│
└────────┴───────────────────────────────────────────────┴─────────────────┘
          time scrubber with event markers (▲ = tornado warnings / reports)
```

- **Left rail:** a "Top storms now" list (score, a sparkline of score over time, ★ featured), then layer toggles with opacity sliders. It can collapse.
- **Globe:** the hero. Event outlines, cells (motion arrow, ID, intensity ring that pulses for rotation or TVS), warnings, reports, and **source pins**:
  - 📷 webcam (thumbnail on hover) · 🔴 LIVE stream (pulsing) · station glyph (wind barb plus value) · 🎈 sounding · radar site.
  - **Hover → preview card. Click → the drawer jumps to that source.**
  - Pins cluster when zoomed out, and pins out of range fade.
- **Right drawer** (collapsible sections, not tabs, so you can see several at once):
  - **Overview:** score breakdown, key stats (max gust, MESH, reports, active warnings), auto summary, curator note.
  - **Cells:** sortable table. Click a cell to fly to it, follow it, and see its track history chart.
  - **Radar:** site picker (nearest first), product (REF/VEL/SRV), tilt, 2D/3D toggle.
  - **Satellite:** band picker, meso-sector loop.
  - **Sources:** cams / streams / stations, sorted by distance from the selected cell, with filter chips.
  - **Alerts:** warning text, tags, polygons (hover highlights them on the globe).
  - **Expert:** rotation tracks, MESH swaths, nearest sounding skew-T, mesoanalysis.
- **Time scrubber:** spans the event's whole life in replay, or the last 6 h when live. Markers show warnings and reports. Play speeds 1x/4x/16x. A **LIVE** button snaps back to now. One global clock drives every layer.
- **Monitor Wall ⊞:** a full-screen grid (2×2 or 3×3) where you pin any mix of cams, streams, radar, satellite loop, station charts and a mini globe. The "experience and monitor" mode. The layout is saved in localStorage.
- **Keyboard:** `space` play/pause, `←/→` step, `L` live, `F` follow cell, `T` tour mode, `M` monitor wall, `1–9` toggle layers, `/` search.

### 5.3 Mobile (full parity, adaptive)
- The drawer becomes a **bottom sheet** with three snap points (peek / half / full). The left rail becomes a top-left "Storms" button that opens a sheet.
- The scrubber sits above the sheet. One-finger rotate, two-finger tilt and zoom. Long-press a pin to preview, tap to open.
- The Monitor Wall becomes a swipeable stack, 1–2 tiles visible at a time.
- **Performance tiers:** detected at startup (GPU renderer, device memory, a quick benchmark frame), with a manual override in settings:
  - *High:* 3D radar, 64k wind particles, terrain, full animation.
  - *Medium:* 3D radar on demand, 16k particles.
  - *Low:* 2D radar only, 4k particles or static streamlines, no terrain.

### 5.4 Signature "wow" features
1. **Animated cloud layer:** GIBS GOES frames preloaded into a Cesium time-dynamic imagery layer and cross-faded, so storms visibly bubble and spread. Day/night terminator, plus IR at night.
2. **3D volumetric radar:** Level II volume decoded in a Web Worker, then rendered as instanced voxels / point sprites. Upgrade path: a ray-marched 3D texture via a Cesium custom primitive. You can tilt to see the hook echo, the BWER and the anvil, and slice by altitude or reflectivity threshold.
3. **Animated wind field:** GPU particle system (WebGL2, ping-pong textures) advected by HRRR u/v at selectable levels (10 m, 850 mb, 500 mb, 250 mb). Shown on the globe as glowing trails.
4. **Cinematic fly-to and Tour mode:** eased camera arcs to an event, then to a cell. Tour mode (`T`) cycles through the top-ranked events every N seconds, showing each from a dramatic tilted angle with a lower-third caption. Doubles as an idle screensaver.

---

## 6. Phased roadmap

Each task is sized for one focused AI-assisted session and ends in something testable. **Acceptance** = what has to be shown to call it done.

### Phase 0 — Foundations and spikes (week 1)
| # | Task | Acceptance |
|---|---|---|
| 0.1 | Monorepo scaffold (npm workspaces, Vite/React/TS, ESLint/Prettier, Vitest, Playwright; `ingest/` with uv, ruff, pytest) | `pnpm dev` shows a blank app; CI runs lint and tests |
| 0.2 | Cesium globe with dark theme, GIBS base imagery, terrain, no default Cesium widgets | Smooth globe at 60 fps on desktop |
| 0.3 | Deploy pipeline to Cloudflare Pages, Worker skeleton, R2 bucket and D1 database | Public preview URL; Worker `/health` responds |
| 0.4 | **Spike: CORS/access matrix.** Test every source in §3 from a browser and from the Worker | `docs/data-access.md` table: direct / proxy / ingest-only for each source |
| 0.5 | **Spike: NEXRAD Level II decode in the browser** (Web Worker) | One volume of a known case decoded; time and memory measured |
| 0.6 | **Spike: GitHub Actions → R2 ingest** (hello-world job writing JSON on a cron) | Cron runs; observed drift measured; repo visibility decision made |
| 0.7 | Pick 3–4 **archived test cases** and record fixtures (e.g. 2011-04-27 Southeast, 2013-05-20 Moore, a 2024 or 2025 Plains event, a derecho) | Fixtures in `ingest/tests/fixtures/`; case catalog in docs |

### Phase 1 — Globe and live 2D layers (weeks 2–3)
| # | Task | Acceptance |
|---|---|---|
| 1.1 | **Layer registry** (id, kind, time support, attribution, z-order, tier requirements) plus layer toggle UI | Layers added by config; toggles and opacity work |
| 1.2 | **Global clock and time scrubber** (live/replay, play speeds, LIVE snap) | All layers follow the clock; URL holds the time (`?t=`) |
| 1.3 | GIBS GOES satellite layer (time-aware, band picker) | Scrubbing updates imagery |
| 1.4 | IEM NEXRAD mosaic layer (time-aware) | Matches IEM imagery for a test timestamp |
| 1.5 | NWS alerts polygons (live) + IEM warnings (replay), hazard color styling | Polygons correct for a test case; hover shows details |
| 1.6 | SPC outlooks, MDs, watches, storm reports | Report icons appear at the correct times when scrubbing |
| 1.7 | Mission control UI shell: top bar, left rail, empty drawer, design tokens | Matches §5 layout on desktop and mobile breakpoints |

### Phase 2 — Storm model, ingest and history (weeks 4–6)
| # | Task | Acceptance |
|---|---|---|
| 2.1 | `packages/schema` with codegen to TS and Pydantic | Both sides compile against the same schema |
| 2.2 | Ingest: NWS warnings, SPC reports, Level III NST/NHI/NMD/NTV parse | pytest against fixtures passes |
| 2.3 | Cell stitching across radars plus event clustering | Test case yields sensible events and cells (checked manually against known storms) |
| 2.4 | Ranking with score breakdown, plus `featured.json` merge | Rank order is plausible for test cases |
| 2.5 | Snapshots → D1/R2, retention policy, Worker API (`/events`, `/events/:id`, `/events/:id/snapshots?t=`) | Replay of a full test case served from the API |
| 2.6 | Front end: storm list, event/cell rendering on the globe, cell motion vectors, follow-cell | Live and replay both work end to end |
| 2.7 | **Replay mode for the archived case catalog** ("Case library" menu) | Any catalog case plays start to finish |

### Phase 3 — Storm panel and sources (weeks 7–10) → **MVP**
| # | Task | Acceptance |
|---|---|---|
| 3.1 | Drawer sections (Overview, Cells, Alerts) | Data matches the API |
| 3.2 | Stations: NWS/IEM ASOS + NDBC, pins with wind barbs, uPlot charts | Charts for the nearest 10 stations; replay shows past values |
| 3.3 | Webcams: Windy via Worker proxy + 2–3 state DOT adapters, hover previews | Cams near a live event show and refresh |
| 3.4 | Live streams: curated chaser channel list + live check in ingest, embedded player | A known live stream appears on a test day; quota use logged |
| 3.5 | Lightning: GOES GLM ingest → flashes layer + flash-rate chart per cell | Flash rate shows up in the cell chart |
| 3.6 | Source pins: clustering, hover cards, click → drawer, distance/bearing from the selected cell | Smooth with 200+ pins |
| 3.7 | Monitor Wall (grid, pin from anywhere, saved layout) | 3×3 wall with mixed sources stays usable |
| 3.8 | PWA basics: manifest, app shell caching, install prompt | Installable on Android and iOS |

**MVP milestone (target: early March 2027):** live US severe weather on a globe, with ranked events and cells, warnings, reports, satellite, 2D radar, stations, cams, streams, lightning, a monitor wall, and replay of any event's history.

### Phase 4 — Wow (weeks 11–14)
| # | Task | Acceptance |
|---|---|---|
| 4.1 | Animated cloud layer (preloading, cross-fade, day/night) | Smooth loop at 30+ fps on desktop |
| 4.2 | HRRR/GFS wind ingest → u/v textures in R2 | Textures published hourly |
| 4.3 | GPU wind particle layer, level picker | 64k particles at 60 fps (high tier) |
| 4.4 | 3D volumetric radar v1 (point-sprite voxels, threshold and altitude slicing) | A hook echo is recognizable in a test case |
| 4.5 | Cinematic fly-to + Tour mode + lower-third captions | Tour cycles the top 5 events |
| 4.6 | Expert tab: MRMS rotation tracks, MESH swaths, sounding skew-T | Visible for test cases |
| 4.7 | Own MRMS cell tracker (replaces or augments NST stitching) | Cell IDs consistent across radars |

### Phase 5 — Mobile and polish (weeks 15–16)
Performance tiers and auto-detect, bottom sheet gestures, touch tuning on the globe, accessibility pass (keyboard navigation, contrast, reduced motion, screen-reader labels for panels), error and empty states ("no active storms" leads into the case library), Lighthouse budget.

### Phase 6 — Tropical cyclones (summer 2027, before peak season)
NHC/JTWC ingest, cones and forecast tracks, ATCF spaghetti, recon passes and dropsondes, IBTrACS history, tropical scoring, global satellite emphasis (Himawari and Meteosat via GIBS), tropical-specific drawer sections. The event model gains `kind: "tropical"` with no cells (or rainband features later).

### Later / parking lot
Global severe weather best-effort (GLM plus overshooting tops), European severe weather, alerts or push notifications (deliberately left out for now), shareable deep links with camera state (cheap, and could come earlier), chaser positions, 3D radar v2 (ray-marched), AI-generated event summaries.

---

## 7. Testing strategy
- **Ingest:** pytest against recorded fixtures for every parser, tracker and ranker. Golden-file outputs for test cases.
- **Front end:** Vitest for stores, time logic and layer registry. **Playwright visual snapshots** of key screens in replay mode at fixed timestamps (deterministic, because replay is time-parameterized).
- **Performance:** an FPS and memory harness page per tier. Track bundle size (Cesium is large, so lazy-load heavy layers).
- **Data health:** ingest writes `status.json` (last success per source). The UI shows a small source-health indicator, and stale layers are greyed out with a "last updated" time.

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| GitHub Actions cron drift or missed runs | Truly live layers come straight from the client; ingest is for tracking and history. Idempotent jobs that catch up from `last_valid_time`. |
| Private repo minutes cap | Make the repo public (recommended), or run ingest every 15–20 min. |
| Source CORS blocks | Phase 0 access matrix; Worker proxy with edge caching. |
| Windy/YouTube free-tier limits or terms change | Isolate each source behind an adapter; degrade gracefully (hide the layer, show a notice). |
| R2 10 GB / D1 5 GB limits | Store metadata, not imagery; compact snapshots (delta-encode, gzip); retention policy (e.g. full detail 90 days, then downsampled). |
| Level II decode too heavy on mobile | Tier gating; downsample in the worker; 3D radar on demand only. |
| Off-season, nothing live to test | Case library and replay mode from day one. |
| Cesium bundle size / mobile load time | Code-split, lazy-load layers, cache Cesium assets via the service worker. |
| Licensing on community data (Blitzortung, mesonets, Spotter Network) | Leave them out unless terms explicitly allow; prefer NOAA/NASA open data. |

## 9. Open questions (no blockers — defaults in brackets)
1. Public or private GitHub repo? [public, for unlimited Actions minutes]
2. Domain name, or the `*.pages.dev` subdomain? [pages.dev for now]
3. Which state DOT camera networks first? [OK, KS, TX, NE, AL, MS]
4. Seed list of chaser YouTube channels for live streams? [ingest starts with a small, owner-editable `data/chasers.json`]
5. History retention window? [full detail 90 days, downsampled forever, within free limits]
6. Cesium ion free (community) token for terrain, or fully ion-free? [ion community token; personal use is allowed]

---

## 10. Next step
Start **Phase 0**, tasks 0.1 → 0.7. The spikes (0.4–0.6) come first after scaffolding, because their results may change the data-access and ingest details above. Update this document with what they find.

---

## 11. Phase 0 status (2026-12-12)

| # | Task | Status | Notes |
|---|---|---|---|
| 0.1 | Monorepo scaffold | ✅ Done | npm workspaces (pnpm not installed; corepack needs admin). TypeScript 7 for typechecking, TS 6 under typescript-eslint. Python via uv on system Python 3.14. CI in `.github/workflows/ci.yml`. |
| 0.2 | Dark Cesium globe + GIBS | ✅ Done | GOES-East/West GeoColor and IR, split at 106°W with `cutoutRectangle` (`rectangle` gave white tiles). City lights on the night side. Terrain only with `VITE_CESIUM_ION_TOKEN`. North cap above ~85° is empty (Web Mercator); switch the base layer to EPSG:4326 in Phase 1. |
| 0.3 | Deploy pipeline, Worker, R2, D1 | ✅ Deployed | API at `stormchaser-api.swprice22.workers.dev`, site at `stormchaser-25e.pages.dev`. Manual `deploy.yml`; CORS allows the site and its preview deploys. |
| 0.4 | Data access matrix | ✅ Done | `docs/data-access.md`. Almost everything is direct-CORS. Proxy needed only for NDBC, NHC and keyed APIs. **Findings:** NEXRAD archive bucket moved; GIBS keeps GOES for ~90 days only. |
| 0.5 | NEXRAD Level II in-browser decode | ✅ Done | `docs/spikes/0.5-nexrad-decode.md`. 0.6–2.5 s per volume in a worker (production build); 0.3–0.8 M points ≥ 20 dBZ for strong storms. 3D radar stays client-side. |
| 0.6 | GitHub Actions → R2 ingest | 🟡 Running, drift not measured yet | `ingest/` + `.github/workflows/ingest.yml` (10-min cron). Writes `status.json` and a cron-drift log (`ops/cron-drift.json`). Runs locally (writes to `ingest/.out/`) for live and archive times. Live since 2026-12-12 on a 10-min schedule. **Remaining:** read `/data/ops/cron-drift.json` after ~1 day. |
| 0.7 | Archived test cases + fixtures | ✅ Done | `data/cases.json` (5 cases, peak times checked against IEM reports) and `ingest/tests/fixtures/cases/` (440 KB: warnings at peak, storm reports, Level II manifests). Radar volumes download on demand, never committed. |

### Decisions taken during Phase 0
- **Satellite replay:** GIBS for < 90 days; ingest saves GIBS frames to R2 for featured events before they expire;
  GOES ABI on AWS for older cases (2017+); pre-2017 cases are radar-only.
- **Radar decode:** client-side in a Web Worker with `nexrad-level-2-data` (see the spike notes for the two Vite/worker
  gotchas and their fixes).
- **Judge performance only on production builds.** The dev server was ~10× slower for radar decoding.

## 12. Phase 1 status (2026-12-12)

| # | Task | Status | Notes |
|---|---|---|---|
| 1.1 | Layer registry + toggles | ✅ Done | `apps/web/src/layers/registry.ts`: one entry per layer (group, z-order, defaults, attribution, exclusive group). A layer exists in Cesium only while on. On/off and opacity persist in localStorage. Status line per layer (ready / loading / unavailable / error). |
| 1.2 | Global clock + scrubber | ✅ Done | `time/clockStore.ts` drives every layer and Cesium's clock. Live = last 6 h, pinned to now; replay = a case's window. Play 1x/4x/16x (5/20/80 data-min per second), step ±5 min (Shift ±30), LIVE snap. URL holds `?case=&t=`. Warning and report markers on the track. |
| 1.3 | GIBS GOES layer (time-aware) | ✅ Done | GeoColor, clean IR, air mass (radio group). Frame list from GIBS DescribeDomains (frames come ~30 min late and some are missing). Never shows a future frame; live keeps the newest frame up to 75 min. Older than ~90 days shows "unavailable". |
| 1.4 | IEM NEXRAD mosaic (time-aware) | ✅ Done | 5-min `USCOMP-N0Q` frames; checked against the Moore case at 20:00Z. |
| 1.5 | Warnings | ✅ Done | Polygons from IEM `api/1/vtec/sbw_interval` (includes every update; `sbw.geojson` only has the original polygon, so warnings vanished at their first update). Tags (tornado observed, damage threat, PDS/emergency) from `sbw.geojson`. Hover card shows details. |
| 1.6 | Outlooks, MDs, watches, reports | ✅ Done | Day 1 categorical outlook picks the cycle in force at the clock time; watches sampled hourly; MDs; LSRs coloured tornado/hail/wind and kept on the globe after they happen. |
| 1.7 | UI shell | ✅ Done | Top bar (LIVE / REPLAY badge, case library, data time), collapsible left rail (Top storms placeholder + layers), empty storm drawer, scrubber, hover card. Phones: layers as a top sheet, drawer as a bottom sheet. Keys: space, ←/→, L, 1–9. |

### Decisions taken during Phase 1
- **One source for live and replay hazards (IEM)**, instead of api.weather.gov for live: IEM has near-real-time data
  with CORS *and* history, so the live 6 h scrubber can show past warnings too.
- **Base imagery in EPSG:4326** (GIBS 288° level-0 tiles) so the poles are covered; time-aware overlays stay in Web
  Mercator.
- **Entity `availability`** does the show/hide for vector layers: a layer fetches its whole window once and Cesium
  filters by the clock, so scrubbing and playback cost no requests.

## 13. Phase 2 plan (started 2026-12-12)

**Finding that changes 2.2:** IEM serves the NEXRAD storm attribute table (the parsed NST, hail, mesocyclone and TVS
products) as GeoJSON for every US radar: `mesonet.agron.iastate.edu/geojson/nexrad_attr.geojson?valid=<ISO>` returns
each radar's latest scan in the ~15 min before `valid` (no `valid` = live, ~2 min behind). It goes back to at least
2011 and allows CORS. The raw Level III bucket only starts in mid-2024 and lacks TVS/hail files, so ingest uses IEM and
skips Level III decoding entirely.

Build order:
1. **Cell attributes source** (`ingest/sources/cells.py`): fetch snapshots across a window, keep the region of
   interest, normalise to observations (radar, storm id, time, position, motion, dBZ, top, VIL, hail, meso, TVS).
2. **Tracker** (`ingest/tracking.py`, pure and unit-tested on the Moore case): per-radar tracks by storm id, then
   stitch tracks from different radars that follow the same storm into one global cell. Stable cell ids carry over
   between runs via the previous run's output.
3. **Events + ranking**: cluster cells, warnings and reports (~300 km / 3 h), name by region and date, score with
   a breakdown; merge `data/featured.json`.
4. **Publish + API**: `live/events.json`, per-event detail and snapshots in R2 (D1 index), Worker routes `/events`,
   `/events/:id`, `/events/:id/snapshots?t=`.
5. **Front end**: Top storms list, cells and tracks on the globe, motion arrows, follow-cell, drawer Overview/Cells.
6. **Case replay through the same pipeline** (backfill each library case into R2).

### Phase 2 progress
| Step | Status | Notes |
|---|---|---|
| 1. Cell attributes source | ✅ Done | `sources/cells.py`; recordings for all five cases (peak ± 1 h, 840 KB gzipped). |
| 2. Tracker | ✅ Done | Scan-by-scan association across radars; matches the Moore and Mayfield tornado paths. Only observations within 120 nm of their radar are used. Mesocyclone ranks 1–4 are treated as weak (NWS convention: 5+ is a mesocyclone). |
| 3. Events + ranking | ✅ Done | `events.py`: single-linkage clustering (80 km at the same time, ±10 min; was 150 km / 3 h, see §14), warnings and reports attached within 60 km / 45 min of a cell track, score = 0.30 warnings + 0.25 rotation + 0.20 reports + 0.15 breadth + 0.10 hail, named by region and date. `data/featured.json` pins, renames and annotates. Lightning joins the score in Phase 3. |
| Ingest job | ✅ Done | Each run tracks 90 min of national cells (ids carried over in `state.json`) and publishes `events.json`; ~5 s live, ~9 s for a busy archive time. |
| 4. History + API | ✅ Done | Every run is kept at `runs/YYYYMMDD/HHMMZ.json` with a day index (`index/YYYYMMDD.json`, scores per run). Worker: `GET /events[?t=]`, `/events/:id[?t=]`, `/events/:id/history?from=&to=`. Uses R2 only; D1 is not needed yet. |
| 5. Front end | ✅ Done | Top storms list, storm drawer (score breakdown, stats, cells), **Storm cells** layer (position, path, 30-min projection, colour by threat over the last 15 min of scans), click to select, fly-to, Follow cell. Replay shows the run in force at the clock time (runs are 10 min apart). |
| 6. Case backfill | ✅ Done | `stormchaser-ingest --case <id>` (or `--from/--to`) runs every 10 min over a window in order; the **Backfill cases** workflow runs all five cases in parallel. Ids carry across midnight UTC. |

## 14. Phase 3 progress (started 2026-12-12)

| Step | Status | Notes |
|---|---|---|
| 3.1 Drawer: Overview, Cells, Alerts | ✅ Done | Ingest attaches an `alerts` summary per event (office, areas, times, impact tags, level, full-text link). Active warnings first, expired dimmed. |
| 3.2 Stations | ✅ Done | IEM ASOS, browser-side (CORS): the 10 stations nearest the selected cell (or event centre) within 200 km, from the event's states. Globe: wind barbs + temperature at the clock time. Drawer: latest reading, distance/bearing, 3-h charts (temp/dew, wind/gust, pressure) and the raw METAR. Small SVG charts instead of uPlot. **NDBC buoys and coastal stations** (added 2026-12-13): Worker `/buoys?lat&lon&radius` (stations with weather sensors, from `activestations.xml`, cached a day) and `/buoys/:id/obs?from&to` (reads only the first KB of `realtime2/{id}.txt` with a Range request, converted to kt/°F; cached 5 min). Merged into the nearest 10 with ASOS; rows tagged buoy/coastal, wave-height chart and water temperature when reported. NDBC keeps ~45 days, so buoys show live and in recent replays, not in the library cases. ASOS networks are picked by distance (each state's ASOS extent within 200 km, `stations/states.ts`) plus the event's states, so offshore events and border storms get airport stations too. |
| 3.5 Lightning | ✅ Done | GLM L2 flashes from NOAA's AWS buckets (East: G16→G19, West: G17→G18; East keeps flashes east of 105°W). Each run fetches 10–15 min (~3 s), grids to 0.05° × 5-min bins, keeps 100 min of bins in state, and sets each track point's `lightning_rate_fpm` (flashes/min within 15 km). Score gains a `lightning` component (weight 0.10, 1−e^(−peak/25)); without GLM data (before 2017) the weights are rescaled. Worker `GET /lightning[?t=]`; globe layer (point primitives, newest two bins); flash-rate chart for the selected cell. |
| 3.7 Monitor wall | ✅ Done (v1) | Full-screen grid (1–3 columns) of pinned Storm, Cell and Station panels; Pin buttons in the drawer; reorder/remove; saved in localStorage (max 12); `W` toggles. Panels follow the clock. Webcam and stream panels plug in with 3.3/3.4. |
| 3.8 PWA | ✅ Done | Manifest + icons (`scripts/make-icons.mjs`), service worker (offline shell, build-time precache + version via `vite/sw-precache.ts`; data/tiles/API never cached), install button, iOS Home Screen hint, "new version — Reload" banner. Verified offline load and update flow on a production build; the install prompt itself was not exercised. |
| 3.3 Webcams | ✅ Done | Worker `/webcams?lat&lon&radius` calls Windy v3 `nearby` with the `WINDY_API_KEY` secret (key never reaches the browser), trims the response, edge-caches 5 min. Web: camera pins (Observations group), drawer Webcams grid, viewer with still/24 h timelapse and "Open on Windy", wall panels. Image links expire ~10 min (free tier) so lists refresh every 8 min while visible and on image error (max once/min). Windy terms: images linked to Windy, credit line shown, no stretching. Webcams are live-only (replay shows a note). Verified live with the real API (Moore replay: 24–50 webcams, images load). |
| 3.6 Source pins | ✅ Done | Station and webcam pins cluster into count badges when they overlap (Cesium `EntityCluster`, `layers/vector/clusters.ts`); cluster hover lists members, click zooms in. Webcam hover cards show the thumbnail (preloaded). Station pin click opens its row (charts) in the drawer; webcam pin click opens the viewer. Webcam list shows distance/bearing from the selected cell (else storm centre), up to 50 per storm. Stress test: 260 pins, no measurable frame-time change (33 ms either way in the preview pane). |
| 3.4 Streams | ⏸ Skipped for now | Needs a YouTube Data API key; user chose to skip. |

## 15. Phase 4 progress (started 2026-12-13)

| Task | Status | Notes |
|---|---|---|
| 4.1 Animated clouds | ✅ Done | Satellite products (GeoColor, IR, air mass) now animate as one fixed-time layer per frame (`FrameStack`) instead of a time-dynamic layer: the next 1–4 frames (more at faster playback) load at alpha 0 (Cesium loads but doesn't draw them), and each new frame fades in over the previous one in 400 ms once the clock reaches it (never early). While playing, a frame whose tiles are still loading is held back (up to 1.5 s) so the loop never flashes blank tiles. Reduced motion: no fade. Day/night comes from GeoColor itself (true colour by day, IR + city lights at night) over the sun-lit globe. Checked on live data at 4x: every 10-min frame shown in order, no blank frames; frame time is the same with the layer on or off (the hidden test pane caps at 30 fps, so 60 fps is unmeasured here). |
| 5.1 Boundaries | ✅ Done | A **Boundaries** layer (new Map group, on by default) for orientation: country borders and coastlines (Natural Earth 50m via world-atlas, simplified ~2 km) and US state lines (Census via us-atlas) always; county lines when the camera is below 1,500 km. `scripts/build-boundaries.mjs` writes delta-encoded line files to `public/boundaries` before dev/build (gzip: countries 92 kB, states 9 kB, counties 99 kB, counties fetched only on first zoom-in). Drawn as plain polylines at sea level: draped ground polylines made 10–20% of frames slow while moving; plain lines measured 0% (same as off). With `depthTestAgainstTerrain` off Cesium draws them over terrain and hides the far side. |
| 4.7 Own cell tracker | ✅ Done (v1) | `ingest/.../celltrack.py`: cells found on the MRMS CONUS composite reflectivity mosaic (`MergedReflectivityQCComposite`, 0.01°) every 4 min. **Detect:** ≥ 45 dBZ areas, split recursively into separate cores at 50/55/60 dBZ (each ≥ 20 grid cells; a single core is looked into too, since neighbouring supercells often share a 50 dBZ area); position = centroid weighted by (dBZ − 40)², which follows the core. Each area is processed in its own bounding box (0.13 s a frame; whole-grid statistics took 9 s). **Track:** TITAN-style: last frame's cell footprints are moved along each track's velocity and the new cell overlapping most continues it; predicted-position distance is the fallback; the radars' own storm labels (`KTLX:R9`, seen in the last 15 min) count as a continuity hint (bonus, and a 1.5× longer search). Velocity is smoothed; cells unseen 10 min end. **Annotate:** mesocyclone, TVS, hail, echo top and VIL from radar storm attributes within 10 km / 4 min; motion from the track. Incremental: each run processes only new frames and keeps open tracks in `state.json` (`mrms`: ~160 kB gzip); the previous frame is re-detected to recover footprints; no state or a > 20 min gap restarts from 40 min back. Output has the old shape, so events, scoring and the app are unchanged; ids start with `M`. Before October 2020 (no MRMS on AWS) or if MRMS fails, the radar-track stitcher (`tracking.py`) is used. Checked on 7 May 2024 01:30–03:20Z: the Bartlesville and Oklahoma City tornadic supercells each keep one id for the full 88 min (18 and 13 TVS scans), same 7 events as before; ~5 s more per run. Known limits: storms whose echoes merge in the composite become one cell (the larger keeps the id); embedded line segments can still break into pieces. Switching over gives every live cell and event a new id once. |
| 5.2 City labels | ✅ Done | A **City labels** layer (Map group, on by default): GeoNames places via `all-the-cities` (every US place of 1000+, Canada/Mexico 10k+, elsewhere 50k+, all capitals). `scripts/build-cities.mjs` ranks them (population, capitals ×8, state/province capitals ×2) and gives each a level: the zoom step where it first appears, placed so cities of level ≤ z are ≥ 1600 km / 2^z apart (3D distances). Levels 0–5 load with the page (5.6k cities, 76 kB gzip); 6–9 (17k, 220 kB) on the first close zoom. On each camera move the client shows the levels that fit the current scale, in view, most important first, then drops any label that would overlap one already placed or that sits near the globe's edge (max 350). Labels are hidden during picking (`globe/unpickable.ts`) so they never block a storm or tooltip, and draw above overlays but under storm markers. No slow frames while panning or zooming. |
| 5 Mobile and polish | ✅ Done (v1) | **Tiers:** `perf/tier.ts` picks Low / Medium / High from WebGL 2 float support, software GPU, memory, cores and touch/screen size (phones are Medium at best); Display → Auto/Low/Medium/High in the layer panel overrides it. A tier sets render resolution (High: device pixels up to 2x; Low: 0.8x), tile detail, ground atmosphere/FXAA, wind particles (9k / 26k / 64k), 3D radar points (150k / 300k / 600k) and satellite preloading. **Phone layout:** the details sheet has peek / half / full stops and drags by its header (flicks snap onward); picking a storm or a case folds the layer menu away and raises the sheet to half; the time bar rides on top of the half sheet and hides at full; Esc folds menu then sheet; the top bar and case menu fit a 375 px screen; timeline labels adapt to the track width. **Globe touch:** taps pick within ~22 px; all gestures go to Cesium (no pull-to-refresh). **Accessibility:** visible keyboard focus, drawer sections are headings, the time bar is a landmark, a polite live region announces the selected storm; text colours ≥ 4.5:1 on panels (dim text raised, panels a bit more opaque); Playwright + axe test (desktop and phone) fails on any violation above minor. **Empty/error states:** “no storms” links straight to the case library; the storm list says when the API can't be reached, retries every 30 s and offers Retry now; an offline banner; stale “Phase 3” placeholders removed. **Budget:** Cesium and other libraries are separate chunks; `npm run budget` (in CI) checks gzip sizes (Cesium 1324/1500 kB, libraries 66/100, app 50/120, CSS 11/20, total 1470/1750); `_headers` caches hashed assets for a year (they were `max-age=0`). **Frame rate:** `?bench` (or `?bench=low|medium|high`) runs four scenes with continuous rendering and an orbit and reports median/p95: on an Intel UHD laptop GPU at High, every scene held 16.7 ms median / 17 ms p95 (60 fps), including wind + satellite + radar playing. Local production load: FCP 0.36 s, LCP 0.43 s, CLS 0.008, ~46 ms blocking (no throttling). Not yet: a full Lighthouse run (blocked here), auto-downgrade when frames drop, real-phone testing. |
| 4.2/4.3 Wind particles | ✅ Done (v1) | **Ingest:** on the first run of each hour, `sources/wind.py` reads the GFS 0.25° `.idx` on AWS (`noaa-gfs-bdp-pds`, newest cycle that has the hour within f000–f018), Range-downloads only the u/v messages for 10 m, 850, 500 and 250 hPa, decodes them with `eccodes` (binary from `eccodeslib` on Linux), keeps every second point (0.5°, 720×361) and writes one RGB PNG per level (R = u, G = v, scaled to ± the level's max rounded up to 5 m/s) plus `wind/YYYYMMDD/HHZ.json` (cycle, forecast hour, scale, max speed); ~2–3 s, ~1 MB an hour. The GFS archive on AWS starts in 2021, so Mayfield and the 2024 case have wind and older cases don't. Worker: `GET /wind?t=` (newest hour ≤ 3 h old); PNGs via `/data/wind/...` (cached a day). **Globe:** layer "Wind (GFS)" (Observations, off by default) with a Surface / 850 / 500 / Jet 250 picker. 64k particles (16k on touch/narrow) live in a float texture; each frame a GPU pass (Cesium `ComputeCommand`) moves them along the wind and respawns old or off-screen ones over the visible part of the globe, and a second pass draws each as a short streak coloured by speed. Motion and streak length are sized in screen pixels, so it reads the same at any zoom. Reduced motion: frozen streaks. Needs WebGL 2 with float render targets (else the layer says so). Checked: live and 7 May 2024 03Z (the 850 hPa low-level jet into Oklahoma/Kansas). The hidden test pane caps at 30 fps and held 33 ms frames with the layer on, so 60 fps is unmeasured here. Not yet: HRRR (3 km) for CONUS, interpolating between hours. |
| 4.4 3D radar | ✅ Done (v1) | Layer "3D radar volume" (Radar group, off by default). For the selected storm it finds the nearest NEXRAD (within 230 km), lists that day's Level II files on the public Unidata S3 bucket, picks the volume in force (≤15 min old) and decodes it in a Web Worker (`nexrad-level-2-data`). Gates within 150 km of the storm become point sprites in radar-relative ENU metres (Earth curvature corrected), coloured on the NWS ramp and sized to the beam footprint. Sliders: min dBZ, floor and ceiling (km), plus "Tilt to 3D view". Point budget 600k (250k on touch/narrow): weak echoes are dropped first up to 30 dBZ, then points are thinned evenly. Moore 20 May 2013: the hook echo shows in the 0–3 km slice; a new volume loads in ~2.5 s (9 MB) in the production build; 60 fps while moving with ~200k points. Not yet: velocity, smoothing/isosurfaces, animation across volumes. |
| 4.6 Expert tab | ✅ Done (v1) | **Swaths:** each ingest run crops the MRMS rotation track (0–2 km azimuthal shear, 0.005°) and MESH max (hail, 0.01°) for the top 12 events to their box (+0.3°), using the shortest window (30 min–24 h) that covers the event's life (2 h+ windows are only written every 30 min, so they are maxed with the current 30-min file), and writes coloured transparent PNGs (`swaths/YYYYMMDD/HHMMZ/<event>-rot|mesh.png`, max 1500 px, max-pooled) plus `runs/.../HHMMZ.swaths.json` (rect, file time, peak). A small GRIB2 reader (templates 3.0 + 5.41 PNG) with Pillow decodes the files; ~1.3 s per run. Worker: `GET /swaths?t=`; images via `/data/swaths/...` (cached a day). Globe: new **Expert** layer group with Rotation tracks and Hail swaths (off by default). MRMS on AWS starts mid-October 2020, so the 2011, 2013 and 2020 derecho cases have none. **Drawer → Expert:** swath peaks for the selected storm, and the nearest observed sounding (IEM RAOB JSON, 94 open US sites, newest 6-hourly launch within 18 h, ≤ 500 km) as a skew-T with temperature, dewpoint, surface parcel and wind barbs, plus SBCAPE/CIN, LCL and 0–1/0–6 km bulk shear. Checked on 7 May 2024 03Z: the Barnsdall–Bartlesville EF4 rotation track stands out; KOUN 00Z CAPE ≈ 3600 J/kg, 0–6 km shear 54 kt. Not yet: model (RAP) soundings for between launches, hover readout of swath values. |
| 4.5 Tour mode | ✅ Done | `T` or the Tour button visits the top 5 storms (by score; ended ones last), 14 s each: tilted fly-in (3.5 s, framed to the storm's box), then a slow orbit, with a lower-third caption (name, place, status, score, up to four notable facts, curator note) and prev/pause/next/end controls. Any click, drag or wheel on the globe, Esc, or picking another storm ends it. Reduced motion: no flight or orbit. Checked on the 7 May 2024 replay (desktop and narrow). |


Event chaining fixed (2026-12-13): single-linkage at 150 km / 3 h chained separate systems across states (Moore took in KS/MO/TX; 7 May 2024 ran from IA to OK, 12.5° of latitude). Cells now link only when within 80 km of each other at the same time (scans ≤ 10 min apart, every scan compared). Checked on national cells at all five case peaks: Moore → OK/TX; 7 May 2024 → a KS/OK event and a separate IA/KS/NE event; Mayfield's storm (AR/MO/TN/KY) is its own event; 27 Apr 2011's Mid-South core stays one event.
