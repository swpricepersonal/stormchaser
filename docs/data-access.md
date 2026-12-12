# Data access matrix (spike 0.4)

*Measured 2026-12-12 from a browser at `http://localhost:5173`. Re-run anytime: start `web` and `api`, then open
`http://localhost:5173/spikes/data-access.html`.*

**Direct** = the browser can `fetch()` it cross-origin, with no proxy. **Proxy** = it needs the Worker's `/proxy`
(no CORS headers). **Key** = needs an API key, so it always goes through the Worker to keep the key secret.

| Source | Endpoint | Access | Notes |
|---|---|---|---|
| NWS alerts | `api.weather.gov/alerts/active` | **Direct** | ~2 s latency. NWS asks for a User-Agent; browsers send their own, and the Worker adds one when proxying. |
| NWS station obs | `api.weather.gov/stations/{id}/observations` | **Direct** | |
| SPC outlooks | `spc.noaa.gov/products/outlook/day1otlk_cat.nolyr.geojson` | **Direct** | |
| SPC storm reports | `spc.noaa.gov/climo/reports/today.csv` (also `yymmdd_rpts.csv`) | **Direct** | Header-only in December (no reports). |
| IEM NEXRAD mosaic tiles, live | `mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/{z}/{x}/{y}.png` | **Direct** | |
| IEM NEXRAD mosaic tiles, archive | `…/tile.py/1.0.0/ridge::USCOMP-N0Q-YYYYMMDDHHMI/{z}/{x}/{y}.png` | **Direct** | Works for 2013, so radar replay of archived cases is free. |
| IEM storm-based warnings | `mesonet.agron.iastate.edu/geojson/sbw.geojson?ts=2013-05-20T20:00Z` | **Direct** | `ts` must be **ISO-8601**; `YYYYMMDDHHMI` returns 422. Also accepts `sts`/`ets` windows. |
| IEM local storm reports | `…/geojson/lsr.geojson?sts=YYYYMMDDHHMI&ets=…&states=OK` | **Direct** | |
| IEM ASOS currents | `…/api/1/currents.json?network=OK_ASOS` | **Direct** | One call per state network. |
| IEM soundings | `…/json/raob.py?ts=YYYYMMDDHHMI&station=OUN` | **Direct** | Use the 3-letter station ID (`OUN`, not `KOUN`). |
| NEXRAD Level II archive | `unidata-nexrad-level2.s3.amazonaws.com` | **Direct** (`ACAO: *`) | ⚠ **The archive moved here.** The old `noaa-nexrad-level2` bucket now returns **403**. Range requests work (206). Volumes are ~8 MB gzipped (2013, KTLX). |
| NEXRAD Level II real-time chunks | `unidata-nexrad-level2-chunks.s3.amazonaws.com` | **Direct** | Key layout `KTLX/{volume}/{yyyymmdd-hhmmss-chunk-type}`. |
| NEXRAD Level III | `unidata-nexrad-level3.s3.amazonaws.com` | **Direct** | Flat keys like `TLX_N0B_2026_12_12_…`. Storm-track products (NST/NHI/NMD/NTV) to be confirmed in Phase 2. |
| MRMS | `noaa-mrms-pds.s3.amazonaws.com/CONUS/…` | **Direct** | GRIB2.gz, so it is decoded in ingest (Python). |
| GOES-19 ABI / GLM | `noaa-goes19.s3.amazonaws.com` | **Direct** | netCDF, so ingest only. GOES-19 is GOES-East. |
| HRRR | `noaa-hrrr-bdp-pds.s3.amazonaws.com` | **Direct** | GRIB2, so ingest only. Use `.idx` files plus byte ranges to fetch single fields. |
| NASA GIBS (GOES imagery) | `gibs.earthdata.nasa.gov/wmts/epsg3857/best/…` | **Direct** | ⚠ **Only ~90-day rolling retention for GOES layers.** 2026-10-01 works, 2026-09-01 returns 404. See "Impact" below. |
| NDBC buoys | `ndbc.noaa.gov/data/latest_obs/latest_obs.txt` | **Proxy** | No CORS. |
| NHC | `nhc.noaa.gov/CurrentStorms.json` | **Proxy** | No CORS. Empty in December. |
| Windy Webcams v3 | `api.windy.com/webcams/api/v3/…` | **Key** (Worker) | Needs the `x-windy-api-key` header. Not tested with a key yet. |
| YouTube Data v3 | `googleapis.com/youtube/v3/…` | **Key** (Worker or ingest) | CORS is fine, but the key must stay server-side. Returns 403 without a key. |

## Impact on the plan

1. **Satellite replay for archived cases cannot come from GIBS.** GIBS keeps only the last ~90 days of GOES imagery.
   - *Live and recent events (< 90 days):* GIBS directly.
   - *Featured events:* before they age out, ingest saves low-zoom GIBS frames for the event's bounding box to R2.
     That is about 10-minute frames over the event's life at z3–z6, a few hundred MB per big event, so it has to be
     budgeted against the 10 GB R2 free tier.
   - *Older archived cases (the test case library):* ingest renders frames from raw GOES ABI on AWS (available
     since 2017). Cases from before 2017 (e.g. 2011-04-27, 2013-05-20) have **no GOES-R satellite data**. Their
     replay is radar-first, with satellite either missing or from GOES-13 (legacy archive, not open on AWS) → treat
     as missing.
2. **Radar replay is free and deep.** The IEM archive tiles plus Level II on AWS go back decades.
3. **The Worker proxy is needed only for NDBC, NHC and key-bearing APIs.** Everything else is direct, which keeps
   Worker request counts (100k/day free) low.
4. **Fix the plan's bucket name:** `noaa-nexrad-level2` → `unidata-nexrad-level2`.
