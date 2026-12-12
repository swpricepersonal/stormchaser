"""Tornado / severe thunderstorm warning polygons.

Live: api.weather.gov active alerts. Archive: IEM storm-based warnings valid at a time.
"""

import re
from datetime import datetime

import httpx

from ..timeutil import is_live

SEVERE_EVENTS = {"Tornado Warning", "Severe Thunderstorm Warning", "Flash Flood Warning"}
IEM_PHENOMENA = {
    "TO": "Tornado Warning",
    "SV": "Severe Thunderstorm Warning",
    "FF": "Flash Flood Warning",
}


def _first(params: dict, key: str):
    v = params.get(key)
    return v[0] if isinstance(v, list) and v else v


def nws_tags(params: dict) -> dict:
    """Impact tags from api.weather.gov alert ``parameters`` (used for ranking)."""
    headline = " ".join(params.get("NWSheadline") or []).upper()
    tags = {
        "tornado": _first(params, "tornadoDetection"),
        "damage": _first(params, "tornadoDamageThreat")
        or _first(params, "thunderstormDamageThreat")
        or _first(params, "flashFloodDamageThreat"),
        "hail": _first(params, "maxHailSize"),
        "wind": _first(params, "maxWindGust"),
        "emergency": "EMERGENCY" in headline,
        "pds": "PARTICULARLY DANGEROUS SITUATION" in headline,
    }
    return {k: v for k, v in tags.items() if v}


def iem_tags(p: dict) -> dict:
    tags = {
        "tornado": p.get("tornadotag"),
        "damage": p.get("damagetag"),
        "hail": p.get("hailtag"),
        "wind": p.get("windtag"),
        "emergency": bool(p.get("is_emergency")),
        "pds": bool(p.get("is_pds")),
    }
    return {k: v for k, v in tags.items() if v}


_VTEC = re.compile(r"/[OTEX]\.\w+\.K?(\w{3,4})\.(\w\w)\.([WAY])\.(\d{4})\.(\d\d)(\d\d)")


def vtec_link(office: str, phenomena: str, eventid: int | str, year: int | str) -> str:
    """IEM page with the warning's full text and history."""
    return (
        f"https://mesonet.agron.iastate.edu/vtec/?year={year}&wfo=K{office[-3:]}"
        f"&phenomena={phenomena}&significance=W&eventid={int(eventid):04d}"
    )


def nws_extra(props: dict) -> dict:
    """Office, areas and a full-text link for an api.weather.gov alert."""
    params = props.get("parameters") or {}
    out: dict = {"areas": props.get("areaDesc")}
    vtec = _first(params, "VTEC") or ""
    m = _VTEC.match(vtec)
    if m:
        office, ph, _sig, eventid, yy = (
            m.group(1)[-3:],
            m.group(2),
            m.group(3),
            m.group(4),
            m.group(5),
        )
        out["office"] = office
        out["link"] = vtec_link(office, ph, eventid, f"20{yy}")
    else:
        awips = _first(params, "AWIPSidentifier") or ""
        if len(awips) >= 6:
            out["office"] = awips[-3:]
    return {k: v for k, v in out.items() if v}


def fetch_warnings(http: httpx.Client, valid_time: datetime) -> list[dict]:
    """Return a normalized list: ``{id, event, issued, expires, geometry, tags}``."""
    if is_live(valid_time):
        r = http.get(
            "https://api.weather.gov/alerts/active",
            params={"event": ",".join(sorted(SEVERE_EVENTS))},
            headers={"Accept": "application/geo+json"},
        )
        r.raise_for_status()
        return [
            {
                "id": f["properties"]["id"],
                "event": f["properties"]["event"],
                "issued": f["properties"].get("sent"),
                "expires": f["properties"].get("expires"),
                "geometry": f.get("geometry"),
                "tags": nws_tags(f["properties"].get("parameters") or {}),
                **nws_extra(f["properties"]),
            }
            for f in r.json().get("features", [])
            if f["properties"].get("event") in SEVERE_EVENTS
        ]

    ts = valid_time.strftime("%Y-%m-%dT%H:%MZ")
    r = http.get("https://mesonet.agron.iastate.edu/geojson/sbw.geojson", params={"ts": ts})
    r.raise_for_status()
    out = []
    for f in r.json().get("features", []):
        p = f["properties"]
        event = IEM_PHENOMENA.get(p.get("phenomena"))
        if not event or p.get("significance") != "W":
            continue
        out.append(
            {
                "id": f"{p.get('wfo')}.{p.get('phenomena')}.{p.get('eventid')}.{p.get('year', '')}",
                "event": event,
                "issued": p.get("issue"),
                "expires": p.get("expire"),
                "geometry": f.get("geometry"),
                "tags": iem_tags(p),
                "office": p.get("wfo"),
                "link": p.get("href"),
            }
        )
    return out
