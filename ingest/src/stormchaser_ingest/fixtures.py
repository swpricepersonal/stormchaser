"""Record small, committed test fixtures for each case in data/cases.json (spike 0.7).

For every case: warnings valid at the peak time, all local storm reports in the case window,
and a manifest of the Level II volumes nearest the peak for each radar. Radar volumes are NOT
committed (8-12 MB each); tests download them on demand into ingest/.cache/.

    python -m uv run python -m stormchaser_ingest.fixtures [case-id ...]
"""

import gzip
import json
import re
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx

from .http import client
from .sources.cells import fetch_cells
from .sources.reports import fetch_reports
from .sources.warnings import fetch_warnings
from .timeutil import iso, parse_valid_time

ROOT = Path(__file__).resolve().parents[3]
CASES = ROOT / "data" / "cases.json"
FIXTURES = ROOT / "ingest" / "tests" / "fixtures" / "cases"
L2_BUCKET = "https://unidata-nexrad-level2.s3.amazonaws.com"
_KEY_RE = re.compile(r"<Key>([^<]+)</Key>.*?<Size>(\d+)</Size>", re.S)


def list_level2(http: httpx.Client, radar: str, day: datetime) -> list[tuple[str, int]]:
    keys: list[tuple[str, int]] = []
    token = None
    while True:
        params = {"list-type": "2", "prefix": f"{day:%Y/%m/%d}/{radar}/"}
        if token:
            params["continuation-token"] = token
        r = http.get(L2_BUCKET + "/", params=params)
        r.raise_for_status()
        keys += [(k, int(s)) for k, s in _KEY_RE.findall(r.text) if not k.endswith("_MDM")]
        m = re.search(r"<NextContinuationToken>([^<]+)</NextContinuationToken>", r.text)
        if not m:
            return keys
        token = m.group(1)


def volume_time(key: str) -> datetime | None:
    m = re.search(r"(\d{8})_(\d{6})", key)
    return datetime.strptime("".join(m.groups()), "%Y%m%d%H%M%S").replace(tzinfo=UTC) if m else None


def nearest_volumes(http: httpx.Client, radar: str, peak: datetime, n: int = 3) -> list[dict]:
    days = {peak.date(), (peak - timedelta(hours=1)).date(), (peak + timedelta(hours=1)).date()}
    keys = []
    for d in sorted(days):
        keys += list_level2(http, radar, datetime(d.year, d.month, d.day, tzinfo=UTC))
    timed = [(volume_time(k), k, s) for k, s in keys]
    timed = [t for t in timed if t[0]]
    timed.sort(key=lambda t: abs((t[0] - peak).total_seconds()))
    return [
        {"key": k, "time": iso(t), "bytes": s, "url": f"{L2_BUCKET}/{k}"} for t, k, s in timed[:n]
    ]


def record(case: dict, http: httpx.Client) -> dict:
    peak = parse_valid_time(case["peak"])
    start, end = parse_valid_time(case["start"]), parse_valid_time(case["end"])
    out = FIXTURES / case["id"]
    out.mkdir(parents=True, exist_ok=True)

    warnings = fetch_warnings(http, peak)
    (out / "warnings_at_peak.json").write_text(
        json.dumps({"valid_time": iso(peak), "warnings": warnings}, separators=(",", ":"))
    )
    reports = fetch_reports(http, start, end, case["states"])
    (out / "reports.json").write_text(json.dumps(reports, indent=1))
    # Radar storm cells for peak ± 1 h around the case area (tracker tests, spike for Phase 2).
    west, south, east, north = case["bbox"]
    pad = 1.5
    c_start, c_end = peak - timedelta(hours=1), peak + timedelta(hours=1)
    cells = fetch_cells(http, c_start, c_end, (west - pad, south - pad, east + pad, north + pad))
    payload = {"start": iso(c_start), "end": iso(c_end), "cells": cells}
    (out / "cells.json.gz").write_bytes(
        gzip.compress(json.dumps(payload, separators=(",", ":")).encode(), 9, mtime=0)
    )
    radar = {r: nearest_volumes(http, r, peak) for r in case["radars"]}
    (out / "level2_manifest.json").write_text(json.dumps(radar, indent=2))

    return {
        "case": case["id"],
        "warnings": len(warnings),
        "tornado_warnings": sum(w["event"] == "Tornado Warning" for w in warnings),
        "reports": len(reports),
        "tornado_reports": sum(r["type"] == "TORNADO" for r in reports),
        "radars_with_data": [r for r, v in radar.items() if v],
        "cell_observations": len(cells),
    }


def main(argv: list[str] | None = None) -> int:
    wanted = set(argv if argv is not None else sys.argv[1:])
    cases = json.loads(CASES.read_text())["cases"]
    with client() as http:
        for case in cases:
            if wanted and case["id"] not in wanted:
                continue
            print(json.dumps(record(case, http)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
