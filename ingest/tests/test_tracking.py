"""Cell tracker on recorded storm-attribute data for the library cases (no network)."""

import gzip
import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from stormchaser_ingest.sources.cells import dedupe, normalize
from stormchaser_ingest.tracking import km, member_index, track_cells

FIX = Path(__file__).parent / "fixtures" / "cases"
CASES = sorted(p.name for p in FIX.iterdir() if (p / "cells.json.gz").exists())


def load(case: str) -> list[dict]:
    return json.loads(gzip.decompress((FIX / case / "cells.json.gz").read_bytes()))["cells"]


def t(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(UTC)


def passes_near(cell: dict, lat: float, lon: float, start: str, end: str, within_km=10.0) -> bool:
    return any(
        t(start) <= t(p["t"]) <= t(end) and km(lat, lon, p["lat"], p["lon"]) <= within_km
        for p in cell["track"]
    )


@pytest.fixture(scope="module")
def tracked() -> dict[str, list[dict]]:
    return {case: track_cells(load(case)) for case in CASES}


def test_every_case_has_a_cell_fixture():
    assert len(CASES) == 5


def test_normalize_iem_feature():
    f = {
        "geometry": {"type": "Point", "coordinates": [-97.5, 35.3]},
        "properties": {
            "nexrad": "TLX", "storm_id": "B7", "valid": "2013-05-20T20:01:00Z", "range": 12,
            "drct": 250, "sknt": 18, "max_dbz": 65, "max_dbz_height": 12.1, "top": 51.0, "vil": 70,
            "poh": 100, "posh": 90, "max_size": 2.5, "meso": "8", "tvs": "TVS",
        },
    }  # fmt: skip
    o = normalize(f)
    assert o is not None
    assert (o["radar"], o["storm_id"], o["lat"], o["lon"]) == ("TLX", "B7", 35.3, -97.5)
    assert (o["meso"], o["tvs"], o["max_hail_in"]) == ("8", "TVS", 2.5)
    none = normalize({**f, "properties": {**f["properties"], "meso": "NONE", "tvs": "NONE"}})
    assert none is not None and none["meso"] is None and none["tvs"] is None


def test_dedupe_keeps_one_observation_per_scan():
    o = {"radar": "TLX", "storm_id": "B7", "time": "2013-05-20T20:01:00Z"}
    assert len(dedupe([o, dict(o), {**o, "time": "2013-05-20T20:05:00Z"}])) == 2


def test_moore_supercell_is_one_cell_with_tornado_signatures(tracked):
    # The EF5 crossed Moore (35.33 N, 97.48 W) between ~20:10 and 20:30Z.
    moore = [
        c
        for c in tracked["2013-05-20-moore-ok"]
        if passes_near(c, 35.33, -97.48, "2013-05-20T20:05Z", "2013-05-20T20:35Z")
    ]
    assert moore, "no cell crossed Moore"
    best = max(moore, key=lambda c: c["summary"]["tvs_steps"])
    assert best["summary"]["tvs_steps"] >= 5
    assert best["summary"]["duration_min"] >= 60
    assert "TLX" in best["radars"]


def test_mayfield_cell_tracks_through_mayfield(tracked):
    # The quad-state supercell reached Mayfield (36.74 N, 88.64 W) at ~03:26Z.
    cells = [
        c
        for c in tracked["2021-12-10-mayfield-ky"]
        if passes_near(c, 36.74, -88.64, "2021-12-11T03:15Z", "2021-12-11T03:35Z")
    ]
    assert cells
    best = max(cells, key=lambda c: c["summary"]["path_km"])
    assert best["summary"]["path_km"] >= 100
    assert best["summary"]["tvs_steps"] >= 8


@pytest.mark.parametrize("case", CASES)
def test_ids_are_unique(case, tracked):
    ids = [c["id"] for c in tracked[case]]
    assert len(ids) == len(set(ids))


@pytest.mark.parametrize("case", CASES)
def test_tracks_move_at_storm_speeds(case, tracked):
    """No teleporting: consecutive points stay under ~100 kt apart (chained storms would not)."""
    for c in tracked[case][:25]:
        for a, b in zip(c["track"], c["track"][1:], strict=False):
            hours = (t(b["t"]) - t(a["t"])).total_seconds() / 3600
            assert km(a["lat"], a["lon"], b["lat"], b["lon"]) <= 15 + 185 * hours, (c["id"], a["t"])


def test_ids_survive_the_next_run():
    """A later run with a shifted window keeps the ids of cells it saw before."""
    obs = load("2013-05-20-moore-ok")
    first = track_cells([o for o in obs if o["time"] <= "2013-05-20T20:15:00Z"])
    second = track_cells(
        [o for o in obs if "2013-05-20T19:15:00Z" <= o["time"] <= "2013-05-20T20:45:00Z"],
        previous=member_index(first),
    )
    top = first[0]
    later = [c for c in second if set(c["members"]) & set(top["members"])]
    assert later and later[0]["id"] == top["id"]
