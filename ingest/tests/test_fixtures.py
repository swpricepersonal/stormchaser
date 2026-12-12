"""Sanity checks on recorded case fixtures (no network)."""

import json
from datetime import datetime
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
FIX = Path(__file__).parent / "fixtures" / "cases"
CASES = json.loads((ROOT / "data" / "cases.json").read_text())["cases"]


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_fixture_files_exist(case):
    d = FIX / case["id"]
    for name in ("warnings_at_peak.json", "reports.json", "level2_manifest.json"):
        assert (d / name).exists(), f"run `python -m stormchaser_ingest.fixtures {case['id']}`"


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_reports_fall_inside_case_window(case):
    reports = json.loads((FIX / case["id"] / "reports.json").read_text())
    assert reports, "every case should have storm reports"
    start = datetime.fromisoformat(case["start"])
    end = datetime.fromisoformat(case["end"])
    for r in reports:
        t = datetime.fromisoformat(r["time"].replace("Z", "+00:00"))
        assert start <= t <= end


def test_moore_tornado_warning_present_at_peak():
    w = json.loads((FIX / "2013-05-20-moore-ok" / "warnings_at_peak.json").read_text())
    ids = {x["id"] for x in w["warnings"]}
    assert "OUN.TO.24.2013" in ids  # Moore tornado warning, issued 19:40Z


def test_nearest_ktlx_volume_is_within_five_minutes_of_moore_peak():
    m = json.loads((FIX / "2013-05-20-moore-ok" / "level2_manifest.json").read_text())
    first = m["KTLX"][0]
    t = datetime.fromisoformat(first["time"].replace("Z", "+00:00"))
    peak = datetime.fromisoformat("2013-05-20T20:00:00+00:00")
    assert abs((t - peak).total_seconds()) <= 300
