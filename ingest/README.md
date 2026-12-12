# stormchaser-ingest

Python jobs that pull open weather data, build the storm model and publish JSON to Cloudflare R2. They run on a
GitHub Actions cron (`.github/workflows/ingest.yml`).

```powershell
cd ingest
python -m uv sync                     # create .venv and install deps
python -m uv run stormchaser-ingest   # one run; writes to ingest/.out/ when no R2 credentials are set
python -m uv run pytest
python -m uv run python -m stormchaser_ingest.codegen   # regenerate models.py from the shared schema
```

Every job takes a `valid_time` (default: now), so it can be re-run for archived cases:
`python -m uv run stormchaser-ingest --valid-time 2013-05-20T20:00Z`.

R2 credentials (env vars, from a Cloudflare R2 API token): `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
`R2_SECRET_ACCESS_KEY`, `R2_BUCKET` (default `stormchaser-data`).
