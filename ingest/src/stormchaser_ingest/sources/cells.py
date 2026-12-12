"""Radar storm cells from the NEXRAD storm attribute table, via IEM.

``/geojson/nexrad_attr.geojson?valid=T`` returns, for every US radar, the cells from its latest
scan in the ~15 min before T: the parsed Level III storm tracking (NST), hail (NHI),
mesocyclone (NMD) and TVS products. Each radar numbers its own cells ("R9", "V9"), and the
ids are reused, so the tracker (``tracking.py``) turns these into global cells.

Sampling every 5 min across a window and de-duplicating by (radar, storm id, scan time)
yields every scan: radars scan every 4-6 min in severe weather, and each sample covers ~15 min.
"""

from collections.abc import Iterable
from datetime import datetime, timedelta

import httpx

from ..timeutil import iso

URL = "https://mesonet.agron.iastate.edu/geojson/nexrad_attr.geojson"

Bbox = tuple[float, float, float, float]  # west, south, east, north


def _num(v, default=None):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def normalize(feature: dict) -> dict | None:
    """One IEM feature -> one observation in our own field names (units in the keys)."""
    p = feature.get("properties") or {}
    geom = feature.get("geometry") or {}
    if geom.get("type") != "Point" or not p.get("nexrad") or not p.get("storm_id"):
        return None
    lon, lat = geom["coordinates"][:2]
    meso = p.get("meso") or "NONE"
    tvs = p.get("tvs") or "NONE"
    return {
        "radar": p["nexrad"],
        "storm_id": p["storm_id"],
        "time": p["valid"],
        "lat": round(lat, 4),
        "lon": round(lon, 4),
        "range_nm": _num(p.get("range")),
        # Motion is the direction the storm comes FROM (meteorological), like a wind.
        "motion_from_deg": _num(p.get("drct")),
        "motion_kt": _num(p.get("sknt")),
        "max_dbz": _num(p.get("max_dbz")),
        "max_dbz_height_kft": _num(p.get("max_dbz_height")),
        "echo_top_kft": _num(p.get("top")),
        "vil": _num(p.get("vil")),
        "poh": _num(p.get("poh"), 0.0),
        "posh": _num(p.get("posh"), 0.0),
        "max_hail_in": _num(p.get("max_size"), 0.0),
        # Mesocyclone strength rank (1 = weakest) or None; TVS: "TVS" / "ETVS" or None.
        "meso": None if meso == "NONE" else meso,
        "tvs": None if tvs == "NONE" else tvs,
    }


def in_bbox(o: dict, bbox: Bbox | None) -> bool:
    if bbox is None:
        return True
    w, s, e, n = bbox
    return w <= o["lon"] <= e and s <= o["lat"] <= n


def dedupe(observations: Iterable[dict]) -> list[dict]:
    seen: dict[tuple, dict] = {}
    for o in observations:
        seen.setdefault((o["radar"], o["storm_id"], o["time"]), o)
    return sorted(seen.values(), key=lambda o: (o["time"], o["radar"], o["storm_id"]))


def fetch_snapshot(http: httpx.Client, valid: datetime | None) -> list[dict]:
    r = http.get(URL, params={"valid": iso(valid)} if valid else None)
    r.raise_for_status()
    return [o for f in r.json().get("features", []) if (o := normalize(f))]


def fetch_cells(
    http: httpx.Client,
    start: datetime,
    end: datetime,
    bbox: Bbox | None = None,
    step: timedelta = timedelta(minutes=5),
) -> list[dict]:
    """Every scan's cells between ``start`` and ``end`` (optionally inside ``bbox``)."""
    out: list[dict] = []
    t = end
    while t >= start:
        out += [
            o
            for o in fetch_snapshot(http, t)
            if in_bbox(o, bbox) and iso(start - timedelta(minutes=15)) <= o["time"] <= iso(end)
        ]
        t -= step
    return dedupe(out)
