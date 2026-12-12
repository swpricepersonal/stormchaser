"""Local storm reports (tornado / hail / wind). Archive and live via the IEM LSR GeoJSON service."""

from datetime import datetime

import httpx


def fetch_reports(
    http: httpx.Client, start: datetime, end: datetime, states: list[str] | None = None
) -> list[dict]:
    params = {"sts": start.strftime("%Y%m%d%H%M"), "ets": end.strftime("%Y%m%d%H%M")}
    if states:  # default: the whole country
        params["states"] = ",".join(states)
    r = http.get("https://mesonet.agron.iastate.edu/geojson/lsr.geojson", params=params)
    r.raise_for_status()
    out = []
    for f in r.json().get("features", []):
        p = f["properties"]
        lon, lat = f["geometry"]["coordinates"][:2]
        out.append(
            {
                "time": p.get("valid"),
                "type": p.get("typetext"),
                "magnitude": p.get("magnitude"),
                "unit": p.get("unit"),
                "city": p.get("city"),
                "county": p.get("county"),
                "state": p.get("st") or p.get("state"),
                "lat": lat,
                "lon": lon,
                "remark": (p.get("remark") or "")[:280],
            }
        )
    return sorted(out, key=lambda x: x["time"] or "")
