"""Event clustering and ranking on the library cases plus small synthetic cases (no network)."""

import gzip
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from stormchaser_ingest.events import MIN_SCORE, build_events, event_index, region_of
from stormchaser_ingest.models import StormEvent
from stormchaser_ingest.tracking import track_cells

ROOT = Path(__file__).resolve().parents[2]
FIX = Path(__file__).parent / "fixtures" / "cases"
CASES = {c["id"]: c for c in json.loads((ROOT / "data" / "cases.json").read_text())["cases"]}


def peak(case: str) -> datetime:
    return datetime.fromisoformat(CASES[case]["peak"].replace("Z", "+00:00"))


def events_for(case: str) -> list[dict]:
    d = FIX / case
    cells = track_cells(json.loads(gzip.decompress((d / "cells.json.gz").read_bytes()))["cells"])
    warnings = json.loads((d / "warnings_at_peak.json").read_text())["warnings"]
    reports = json.loads((d / "reports.json").read_text())
    return build_events(cells, warnings, reports, peak(case))


@pytest.fixture(scope="module")
def all_events() -> dict[str, list[dict]]:
    return {case: events_for(case) for case in CASES}


@pytest.mark.parametrize("case", list(CASES))
def test_every_case_is_a_high_ranked_tornadic_event(case, all_events):
    top = all_events[case][0]
    assert top["score"] >= 0.7
    assert top["stats"]["rotating_cells"] >= 10
    assert set(top["score_breakdown"]) == {"warnings", "rotation", "reports", "hail", "breadth"}


@pytest.mark.parametrize("case", list(CASES))
def test_events_match_the_shared_schema(case, all_events):
    for e in all_events[case]:
        StormEvent.model_validate(e)


def test_events_cover_the_case_area(all_events):
    """The top event's box overlaps the library case's box and touches its states."""
    for case, events in all_events.items():
        w, s, e, n = CASES[case]["bbox"]
        ew, es, ee, en = events[0]["bbox"]
        assert ew <= e and ee >= w and es <= n and en >= s, case
        assert set(CASES[case]["states"]) & set(events[0]["states"]), case


def test_moore_event_contains_the_moore_cell(all_events):
    ev = all_events["2013-05-20-moore-ok"][0]
    assert ev["name"].startswith("Southern Plains tornadic storms")
    best = ev["cells"][0]
    assert best["summary"]["tvs_steps"] >= 5
    assert best["track"][0]["motion_dir_deg"] is not None


# ------------------------------------------------------------------ synthetic


T0 = datetime(2026, 5, 1, 20, tzinfo=UTC)


def cell(
    cid: str, lat: float, lon: float, *, tvs=0, meso=0, hail=0.0, dbz=60.0, steps=8, start=T0
) -> dict:
    track = []
    for i in range(steps):
        t = start + timedelta(minutes=5 * i)
        track.append(
            {
                "t": t.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "lat": lat + 0.02 * i,
                "lon": lon + 0.04 * i,
                "radar": "TLX",
                "motion_from_deg": 240.0,
                "motion_kt": 30.0,
                "max_dbz": dbz,
                "echo_top_kft": 45.0,
                "vil": 50.0,
                "max_hail_in": hail,
                "posh": 0.0,
                "meso": 6 if i < meso else 0,
                "tvs": i < tvs,
            }
        )
    return {
        "id": cid,
        "radars": ["TLX"],
        "members": [f"TLX:{cid}"],
        "start": track[0]["t"],
        "end": track[-1]["t"],
        "track": track,
        "summary": {
            "duration_min": 5 * (steps - 1),
            "path_km": 30.0,
            "max_dbz": dbz,
            "max_echo_top_kft": 45.0,
            "max_vil": 50.0,
            "max_hail_in": hail,
            "meso_steps": meso,
            "strong_meso_steps": meso,
            "tvs_steps": tvs,
        },
    }


NOW = T0 + timedelta(minutes=40)


def test_distant_storms_form_separate_events_ranked_by_severity():
    cells = [
        cell("Ca", 35.3, -97.5, tvs=6, meso=8, hail=2.5),  # Oklahoma tornadic supercell
        cell("Cb", 35.6, -97.2, meso=4, hail=1.5),  # its neighbour
        cell("Cc", 33.5, -84.4, meso=4, hail=2.5),  # Georgia hailstorm, ~1200 km away
    ]
    events = build_events(cells, [], [], NOW)
    assert len(events) == 2
    assert [c["id"] for c in events[0]["cells"]] == ["Ca", "Cb"]
    assert events[0]["score"] > events[1]["score"]
    assert events[0]["status"] == "active"


def test_nearby_concurrent_storms_join_one_event():
    # ~55 km apart at the same time
    cells = [cell("Ca", 35.3, -97.5, meso=6, hail=1.5), cell("Cb", 35.6, -97.0, meso=6, hail=1.5)]
    assert len(build_events(cells, [], [], NOW)) == 1


def test_storms_100_km_apart_stay_separate():
    # ~100 km apart at the same time (each passes the other's earlier spots, which must not count)
    cells = [cell("Ca", 35.3, -97.5, meso=6, hail=1.5), cell("Cb", 35.3, -96.4, meso=6, hail=1.5)]
    assert len(build_events(cells, [], [], NOW)) == 2


def test_later_storm_over_the_same_ground_is_a_new_event():
    """No chaining through time: a storm 2 h later along an earlier storm's path stays apart."""
    later = T0 + timedelta(hours=2)
    cells = [
        cell("Ca", 35.3, -97.5, meso=6, hail=1.5),
        cell("Cb", 35.4, -97.3, meso=6, hail=1.5, start=later),
    ]
    events = build_events(cells, [], [], later + timedelta(minutes=40))
    assert len(events) == 2


def test_weak_storms_are_not_events():
    assert build_events([cell("Cw", 40.0, -90.0, dbz=48.0)], [], [], NOW) == []


def faint(cid: str, lon: float, hail: float = 1.0, **kw) -> dict:
    """Significant (hail) but scoring below MIN_SCORE."""
    return cell(cid, 33.0, lon, hail=hail, **kw)


def test_quiet_day_lists_the_best_active_storms_as_minor():
    cells = [faint("Ca", -112, 1.0), faint("Cb", -106, 1.2), faint("Cc", -100, 1.1)]
    events = build_events([*cells, faint("Cd", -94, 1.3)], [], [], NOW)
    assert [e["cells"][0]["id"] for e in events] == ["Cd", "Cb", "Cc"]
    for e in events:
        assert e["minor"] is True and e["score"] < MIN_SCORE
        StormEvent.model_validate(e)


def test_minor_storms_only_fill_up_the_list():
    major = [cell(f"C{i}", 40.0, -100.0 + 6 * i, tvs=6, meso=8, hail=2.5) for i in range(3)]
    minor = [faint("Ca", -112), faint("Cb", -106)]
    two = build_events(major[:2] + minor, [], [], NOW)
    assert [bool(e.get("minor")) for e in two] == [False, False, True]
    three = build_events(major + minor, [], [], NOW)
    assert len(three) == 3 and not any("minor" in e for e in three)


def test_minor_storms_must_be_active():
    assert build_events([faint("Ca", -112)], [], [], NOW + timedelta(minutes=30)) == []


def test_minor_storm_does_not_take_a_listed_storms_id():
    """A storm splits: the strong part keeps the event id even if the faint part came first."""
    cells = [faint("Ca", -112), cell("Cb", 40.0, -100.0, tvs=6, meso=8, hail=2.5)]
    events = build_events(cells, [], [], NOW, previous_ids={"Ca": "E1", "Cb": "E1"})
    assert [e["id"] for e in events][0] == "E1"
    assert events[1]["minor"] and events[1]["id"] != "E1"


def test_event_ids_and_featured_picks_carry_over():
    cells = [cell("Ca", 35.3, -97.5, tvs=6, meso=8, hail=2.5)]
    first = build_events(cells, [], [], NOW)
    eid = first[0]["id"]
    later = build_events(
        cells + [cell("Cn", 35.5, -97.3, meso=4, hail=1.0)],
        [],
        [],
        NOW,
        featured=[
            {"event_id": eid, "pin": True, "note": "Watch this one", "rename": "OKC supercell"}
        ],
        previous_ids=event_index(first),
    )
    assert later[0]["id"] == eid
    assert later[0]["featured"] is True
    assert later[0]["name"] == "OKC supercell"
    assert later[0]["curator_note"] == "Watch this one"


def test_old_events_are_marked_ended():
    events = build_events([cell("Ca", 35.3, -97.5, tvs=6)], [], [], NOW + timedelta(hours=3))
    assert events[0]["status"] == "ended"


@pytest.mark.parametrize(
    ("lat", "lon", "region"),
    [(35.3, -97.5, "Southern Plains"), (36.7, -88.6, "Mid-South"), (42.0, -92.0, "Upper Midwest")],
)
def test_regions(lat, lon, region):
    assert region_of(lat, lon) == region


def test_alert_summaries_rank_dedupe_and_link():
    from stormchaser_ingest.events import alert_summaries
    from stormchaser_ingest.sources.warnings import nws_extra

    ws = [
        {
            "id": "a",
            "event": "Severe Thunderstorm Warning",
            "issued": "2013-05-20T20:00:00Z",
            "expires": "2013-05-20T21:00:00Z",
            "office": "OUN",
        },
        {
            "id": "b",
            "event": "Tornado Warning",
            "issued": "2013-05-20T19:40:00Z",
            "expires": "2013-05-20T20:15:00Z",
            "tags": {"emergency": True},
        },
        {
            "id": "b",
            "event": "Tornado Warning",
            "issued": "2013-05-20T19:40:00Z",
            "expires": "2013-05-20T20:15:00Z",
        },
        {"id": "c", "event": "Tornado Warning", "issued": None, "expires": None},
    ]
    out = alert_summaries(ws)
    assert [a["id"] for a in out] == ["b", "a"]
    assert out[0]["level"] == 1.0 and out[0]["tags"] == {"emergency": True}
    assert out[1]["office"] == "OUN"

    extra = nws_extra(
        {
            "areaDesc": "Cleveland, OK; McClain, OK",
            "parameters": {"VTEC": ["/O.NEW.KOUN.TO.W.0025.130520T1942Z-130520T2015Z/"]},
        }
    )
    assert extra["office"] == "OUN"
    assert extra["areas"] == "Cleveland, OK; McClain, OK"
    assert extra["link"].endswith("year=2013&wfo=KOUN&phenomena=TO&significance=W&eventid=0025")
