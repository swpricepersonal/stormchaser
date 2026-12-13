"""State highway camera lists the API worker can't parse itself.

Virginia's 511 camera layer is a 1.5 MB GeoJSON file: parsing it takes longer than a free
Cloudflare Worker may spend per request, so live runs trim it here (id, name, position and
still-image link) and publish ``cameras/va.json`` for the worker to read.
"""

import httpx

VA_CAMS_URL = "https://511.vdot.virginia.gov/services/511/map/layers/map/cams"
# The layer's image_url redirects here; linking the final address saves a hop.
VA_IMAGE = "https://snapshot.vdotcameras.com/{name}.png"


def trim_virginia(geojson: dict) -> list[list]:
    """``[id, title, lat, lon, image]`` for each working camera."""
    out = []
    for f in geojson.get("features") or []:
        p = f.get("properties") or {}
        coords = (f.get("geometry") or {}).get("coordinates") or []
        name = p.get("name")
        if not p.get("active") or p.get("problem_stream") or not name or len(coords) < 2:
            continue
        lon, lat = coords[0], coords[1]
        if not isinstance(lat, int | float) or not isinstance(lon, int | float):
            continue
        out.append(
            [
                str(p.get("id") or name),
                (p.get("description") or "Highway camera").strip(),
                round(lat, 5),
                round(lon, 5),
                VA_IMAGE.format(name=name),
            ]
        )
    return out


def fetch_virginia(http: httpx.Client) -> list[list]:
    r = http.get(VA_CAMS_URL, timeout=60)
    r.raise_for_status()
    return trim_virginia(r.json())
