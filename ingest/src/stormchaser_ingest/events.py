"""Group tracked cells, warnings and reports into storm events, then score and name them.

Plan §4.3-4.4. An event is a set of significant cells linked by space and time (single
linkage: two cells join when they are within ``LINK_KM`` of each other at the same time,
scans up to ``LINK_TIME`` apart), plus the warnings and storm reports in their area. Each
score component is 0..1 and the breakdown is published, so the drawer can show why an event
ranks where it does.
"""

import math
import re
from collections import defaultdict
from datetime import datetime, timedelta

from .timeutil import iso, parse_valid_time
from .tracking import km, roughly_within

# Tuned on the five library cases with national cells (2026-12-13): 150 km / 3 h chained
# separate systems across several states (Moore took in KS/MO/TX; 7 May 2024 ran IA→OK).
# Cells must be close at the same time (10 min allows for unsynchronised radar scans).
LINK_KM = 80.0
LINK_TIME = timedelta(minutes=10)
ATTACH_KM = 60.0  # reports/warnings this close to a cell track belong to its event
ATTACH_TIME = timedelta(minutes=45)
ACTIVE_WITHIN = timedelta(minutes=20)
DECAYING_WITHIN = timedelta(minutes=90)
MIN_SCORE = 0.08
# On quiet days, fill the list up to this many with the best active storms below MIN_SCORE,
# marked "minor".
MIN_LISTED = 3

WEIGHTS = {
    "warnings": 0.27,
    "rotation": 0.23,
    "reports": 0.18,
    "breadth": 0.13,
    "lightning": 0.10,
    "hail": 0.09,
}
# Lightning only counts where GLM data exists (2017 on); otherwise the other weights are
# rescaled so older cases are not penalised.


# ------------------------------------------------------------------ helpers


def significant(cell: dict) -> bool:
    s = cell["summary"]
    return (
        s["tvs_steps"] > 0
        or s["strong_meso_steps"] >= 2
        or s["max_hail_in"] >= 1.0
        or (s["max_dbz"] >= 55 and s["duration_min"] >= 20)
    )


def _t(s: str) -> datetime:
    return parse_valid_time(s)


def _geom_points(geom: dict | None) -> list[tuple[float, float]]:
    """All (lat, lon) vertices of a Polygon/MultiPolygon."""
    if not geom:
        return []
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom.get("coordinates", [])
    return [(lat, lon) for poly in polys for ring in poly for lon, lat in ring]


def _centroid(points: list[tuple[float, float]]) -> tuple[float, float]:
    return (
        sum(p[0] for p in points) / len(points),
        sum(p[1] for p in points) / len(points),
    )


def _near_track(cells: list[dict], lat: float, lon: float, t: datetime) -> bool:
    for c in cells:
        for p in c["track"]:
            if abs(_t(p["t"]) - t) <= ATTACH_TIME and km(lat, lon, p["lat"], p["lon"]) <= ATTACH_KM:
                return True
    return False


# Rough US regions for naming (first match wins).
# Two-letter state codes only: marine and offshore reports carry blanks or zone names.
_US_STATE = re.compile(r"^[A-Z]{2}$")

REGIONS = [
    ("Hawaii", (-161, 18, -154, 23)),
    ("Alaska", (-180, 51, -129, 72)),
    ("Puerto Rico", (-68, 17.5, -65, 19)),
    ("Northern Plains", (-106, 40, -95.5, 49.5)),
    ("Southern Plains", (-106, 25.5, -94, 40)),
    ("Upper Midwest", (-95.5, 40, -82, 49.5)),
    ("Mid-South", (-94, 33.5, -85, 40)),
    ("Deep South", (-94, 25, -80, 33.5)),
    ("Ohio Valley", (-89, 36, -80, 42)),
    ("Northeast", (-80, 37, -66, 48)),
    ("Southeast", (-85, 25, -75, 37)),
    ("West", (-125, 30, -106, 49.5)),
]


def region_of(lat: float, lon: float) -> str:
    for name, (w, s, e, n) in REGIONS:
        if w <= lon <= e and s <= lat <= n:
            return name
    return "US"


# ------------------------------------------------------------------ scoring


def warning_level(w: dict) -> float:
    tags = w.get("tags") or {}
    event = w.get("event", "")
    if event == "Tornado Warning":
        if tags.get("emergency"):
            return 1.0
        if tags.get("pds"):
            return 0.9
        if str(tags.get("tornado", "")).upper() == "OBSERVED":
            return 0.8
        return 0.65
    if event == "Severe Thunderstorm Warning":
        damage = str(tags.get("damage", "")).upper()
        return 0.5 if damage in {"DESTRUCTIVE", "CONSIDERABLE"} else 0.3
    if event == "Flash Flood Warning":
        return 0.6 if tags.get("emergency") else 0.2
    return 0.0


ALERT_FIELDS = ("office", "areas", "link")
MAX_ALERTS = 40


def alert_summaries(warnings: list[dict]) -> list[dict]:
    """Compact warning list for the drawer: most severe first, then newest; one per id."""
    seen: dict[str, dict] = {}
    for w in warnings:
        if not (w.get("issued") and w.get("expires")):
            continue
        a = {
            "id": w["id"],
            "event": w["event"],
            "issued": w["issued"],
            "expires": w["expires"],
            "level": warning_level(w),
            **{k: w[k] for k in ALERT_FIELDS if w.get(k)},
        }
        if w.get("tags"):
            a["tags"] = w["tags"]
        if w["id"] not in seen or a["level"] > seen[w["id"]]["level"]:
            seen[w["id"]] = a
    out = sorted(seen.values(), key=lambda a: a["issued"], reverse=True)
    out.sort(key=lambda a: a["level"], reverse=True)
    return out[:MAX_ALERTS]


def report_kind(r: dict) -> str | None:
    t = (r.get("type") or "").upper()
    if t in {"TORNADO", "WATERSPOUT"}:
        return "tornado"
    if t == "HAIL":
        return "hail"
    if ("WND" in t or "WIND" in t) and "NON-TSTM" not in t:
        return "wind"
    return None


def _num(v) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def score(cells: list[dict], warnings: list[dict], reports: list[dict]) -> dict[str, float]:
    rates = [c["summary"].get("max_flash_rate") for c in cells]
    flash = max((r for r in rates if r is not None), default=None)
    tvs_cells = sum(1 for c in cells if c["summary"]["tvs_steps"] >= 2)
    meso_cells = sum(1 for c in cells if c["summary"]["strong_meso_steps"] >= 3)
    hail_in = max([c["summary"]["max_hail_in"] for c in cells] + [0])
    hail_in = max(
        [hail_in] + [_num(r.get("magnitude")) for r in reports if report_kind(r) == "hail"]
    )
    rep = 0.0
    for r in reports:
        k = report_kind(r)
        if k == "tornado":
            rep += 3
        elif k == "hail":
            rep += 1 if _num(r.get("magnitude")) >= 2 else 0.3
        elif k == "wind":
            rep += 1 if _num(r.get("magnitude")) >= 75 else 0.5
    return {
        "warnings": round(max([warning_level(w) for w in warnings] + [0]), 3),
        "rotation": round(1 - math.exp(-(tvs_cells / 2 + meso_cells / 8)), 3),
        "reports": round(1 - math.exp(-rep / 15), 3),
        "hail": round(min(1.0, hail_in / 3), 3),
        "breadth": round(1 - math.exp(-(len(cells) / 30 + len(warnings) / 40)), 3),
        **({"lightning": round(1 - math.exp(-flash / 25), 3)} if flash is not None else {}),
    }


def cell_score(s: dict) -> float:
    """0..1 for one cell: tornado signatures, then strong rotation, hail and reflectivity."""
    return (
        0.5 * min(1.0, s["tvs_steps"] / 6)
        + 0.25 * min(1.0, s["strong_meso_steps"] / 12)
        + 0.15 * min(1.0, s["max_hail_in"] / 3)
        + 0.10 * min(1.0, max(0.0, s["max_dbz"] - 50) / 20)
    )


def total(breakdown: dict[str, float]) -> float:
    used = [k for k in breakdown if k in WEIGHTS]
    weight = sum(WEIGHTS[k] for k in used)
    return round(sum(WEIGHTS[k] * breakdown[k] for k in used) / weight, 3) if weight else 0.0


# ------------------------------------------------------------------ clustering


def cluster(cells: list[dict]) -> list[list[dict]]:
    """Single-linkage groups of cells (union-find over cell pairs)."""
    parent = list(range(len(cells)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    # Every scan: positions are compared at (nearly) the same time, and scans from different
    # radars are not synchronised, so coarse samples would miss concurrent near-passes.
    samples = [c["track"] for c in cells]
    pad = LINK_KM / 111.0
    boxes = [
        (
            min(p["lat"] for p in s) - pad,
            max(p["lat"] for p in s) + pad,
            min(p["lon"] for p in s) - 2 * pad,
            max(p["lon"] for p in s) + 2 * pad,
        )
        for s in samples
    ]
    for i in range(len(cells)):
        for j in range(i + 1, len(cells)):
            bi, bj = boxes[i], boxes[j]
            if bi[0] > bj[1] or bj[0] > bi[1] or bi[2] > bj[3] or bj[2] > bi[3]:
                continue
            if find(i) == find(j):
                continue
            if any(
                abs(_t(a["t"]) - _t(b["t"])) <= LINK_TIME
                and roughly_within(a["lat"], a["lon"], b["lat"], b["lon"], LINK_KM)
                and km(a["lat"], a["lon"], b["lat"], b["lon"]) <= LINK_KM
                for a in samples[i]
                for b in samples[j]
            ):
                parent[find(j)] = find(i)
    groups: dict[int, list[dict]] = defaultdict(list)
    for i, c in enumerate(cells):
        groups[find(i)].append(c)
    return list(groups.values())


# ------------------------------------------------------------------ public


def _status(end: datetime, valid: datetime) -> str:
    if valid - end <= ACTIVE_WITHIN:
        return "active"
    if valid - end <= DECAYING_WITHIN:
        return "decaying"
    return "ended"


def _schema_track_point(p: dict) -> dict:
    out = {
        "t": p["t"],
        "lat": p["lat"],
        "lon": p["lon"],
        "max_dbz": p["max_dbz"],
        "echo_top_kft": p["echo_top_kft"],
        "mesh_in": p["max_hail_in"],
        "vil": p["vil"],
        "meso_rank": int(p["meso"] or 0),
        "rotation_flag": bool(p["meso"]),
        "tvs_flag": bool(p["tvs"]),
        "radar": p["radar"],
    }
    if p.get("flash_rate") is not None:
        out["lightning_rate_fpm"] = p["flash_rate"]
    if p.get("motion_from_deg") is not None and p.get("motion_kt"):
        out["motion_dir_deg"] = (p["motion_from_deg"] + 180) % 360
        out["motion_kt"] = p["motion_kt"]
    return out


def build_events(
    cells: list[dict],
    warnings: list[dict],
    reports: list[dict],
    valid_time: datetime,
    featured: list[dict] | None = None,
    previous_ids: dict[str, str] | None = None,
) -> list[dict]:
    """Events (schema ``StormEvent``), best first.

    ``previous_ids`` maps cell id -> event id from the last run, so an event keeps its id
    while its cells live on. ``featured`` entries: ``{event_id, pin, note, rename}``.
    When fewer than ``MIN_LISTED`` groups reach ``MIN_SCORE``, the best active ones below it
    fill the list, with ``minor`` set.
    """
    previous_ids = previous_ids or {}
    featured_by_id = {f["event_id"]: f for f in featured or []}
    sig = [c for c in cells if significant(c)]
    listed, below = [], []
    for group in cluster(sig):
        group.sort(key=lambda c: c["start"])
        start = min(_t(c["start"]) for c in group)
        end = max(_t(c["end"]) for c in group)

        ev_warnings = []
        for w in warnings:
            vs = _geom_points(w.get("geometry"))
            if not vs:
                continue
            lat, lon = _centroid(vs)
            issued = _t(w["issued"]) if w.get("issued") else valid_time
            if _near_track(group, lat, lon, issued):
                ev_warnings.append(w)
        ev_reports = [
            r
            for r in reports
            if report_kind(r)
            and r.get("time")
            and _near_track(group, r["lat"], r["lon"], _t(r["time"]))
        ]

        breakdown = score(group, ev_warnings, ev_reports)
        s = total(breakdown)
        candidate = (group, start, end, ev_warnings, ev_reports, breakdown, s)
        if s >= MIN_SCORE:
            listed.append(candidate)
        elif _status(end, valid_time) == "active":
            below.append(candidate)
    below.sort(key=lambda c: c[-1], reverse=True)
    # Minor storms come last, so they never take over a listed storm's id.
    listed += below[: max(0, MIN_LISTED - len(listed))]

    events = []
    used: set[str] = set()
    for group, start, end, ev_warnings, ev_reports, breakdown, s in listed:
        pts = [(p["lat"], p["lon"]) for c in group for p in c["track"]]
        # Stable id: reuse a member cell's previous event id, else derive one from the first cell.
        eid = (
            next(
                (
                    previous_ids[c["id"]]
                    for c in group
                    if previous_ids.get(c["id"]) not in (None, *used)
                ),
                None,
            )
            or f"E{start:%Y%m%d}-{group[0]['id'][1:]}"
        )
        used.add(eid)

        lats, lons = [p[0] for p in pts], [p[1] for p in pts]
        clat, clon = _centroid(pts)
        region = region_of(clat, clon)
        states = sorted({r["state"] for r in ev_reports if _US_STATE.match(r.get("state") or "")})
        tornadic = any(report_kind(r) == "tornado" for r in ev_reports) or any(
            w["event"] == "Tornado Warning" for w in ev_warnings
        )
        kind_word = "tornadic storms" if tornadic else "storms"
        name = f"{region} {kind_word} · {start.day} {start:%b %Y}"

        # Centroid track: mean position per 15 minutes.
        buckets: dict[datetime, list[tuple[float, float]]] = defaultdict(list)
        for c in group:
            for p in c["track"]:
                t = _t(p["t"])
                buckets[t.replace(minute=t.minute // 15 * 15, second=0)].append(
                    (p["lat"], p["lon"])
                )
        centroid_track = [
            {"lat": round(la, 3), "lon": round(lo, 3)}
            for la, lo in (_centroid(v) for _, v in sorted(buckets.items()))
        ]

        status = _status(end, valid_time)
        ev_cells = [
            {
                "id": c["id"],
                "event_id": eid,
                "parent_radar_ids": c["radars"],
                "status": _status(_t(c["end"]), valid_time),
                "start": c["start"],
                "end": c["end"],
                "summary": c["summary"],
                "score": round(
                    min(1.0, cell_score(c["summary"])),
                    3,
                ),
                "track": [_schema_track_point(p) for p in c["track"]],
            }
            for c in sorted(group, key=lambda c: cell_score(c["summary"]), reverse=True)
        ]
        kinds = [report_kind(r) for r in ev_reports]
        event = {
            "id": eid,
            "kind": "convective",
            "name": name,
            "region": region,
            "states": states,
            "status": status,
            "start": iso(start),
            "end": iso(end),
            "updated": iso(valid_time),
            "bbox": [
                round(min(lons), 3),
                round(min(lats), 3),
                round(max(lons), 3),
                round(max(lats), 3),
            ],
            "centroid_track": centroid_track,
            "score": s,
            "score_breakdown": breakdown,
            "featured": False,
            "stats": {
                "cells": len(group),
                "rotating_cells": sum(
                    1
                    for c in group
                    if c["summary"]["strong_meso_steps"] or c["summary"]["tvs_steps"]
                ),
                "warnings": len(ev_warnings),
                "tornado_warnings": sum(1 for w in ev_warnings if w["event"] == "Tornado Warning"),
                "tornado_reports": kinds.count("tornado"),
                "hail_reports": kinds.count("hail"),
                "wind_reports": kinds.count("wind"),
                "max_hail_in": max([c["summary"]["max_hail_in"] for c in group] + [0]),
                "max_dbz": max(c["summary"]["max_dbz"] for c in group),
                "max_flash_rate": max(
                    (r for c in group if (r := c["summary"].get("max_flash_rate")) is not None),
                    default=None,
                ),
            },
            "warning_ids": sorted(w["id"] for w in ev_warnings),
            "alerts": alert_summaries(ev_warnings),
            "cells": ev_cells,
        }
        if s < MIN_SCORE:
            event["minor"] = True
        f = featured_by_id.get(eid)
        if f:
            event["featured"] = bool(f.get("pin", True))
            if f.get("note"):
                event["curator_note"] = f["note"]
            if f.get("rename"):
                event["name"] = f["rename"]
        events.append(event)

    # Featured first, then by score.
    events.sort(key=lambda e: (e["featured"], e["score"]), reverse=True)
    return events


def event_index(events: list[dict]) -> dict[str, str]:
    """For the next run's ``previous_ids``: cell id -> event id."""
    return {c["id"]: e["id"] for e in events for c in e["cells"]}
