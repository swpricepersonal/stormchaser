"""Global wind from NOAA GFS 0.25° on AWS (``s3://noaa-gfs-bdp-pds``), as small PNG textures.

For each valid hour we take u/v wind at four heights from the newest GFS cycle that has that
hour (cycles every 6 h, files ~4 h after the cycle; forecast hour = valid - cycle). Only the
eight GRIB2 messages we need are downloaded, by byte range, using the ``.idx`` files.

Each level becomes a 720 x 361 RGB PNG (0.5°; row 0 = 90°N, column 0 = 0°E): red = u,
green = v, scaled from [-scale, +scale] m/s to 0-255. The web app's particle layer reads them
as textures. The archive on AWS starts in 2021.
"""

import io
import math
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import httpx
import numpy as np
from PIL import Image

BUCKET = "https://noaa-gfs-bdp-pds.s3.amazonaws.com"
GFS_START = datetime(2021, 3, 1, tzinfo=UTC)
LEVELS = {
    "sfc": "10 m above ground",
    "850": "850 mb",
    "500": "500 mb",
    "250": "250 mb",
}
STRIDE = 2  # 0.25° -> 0.5°
MAX_FORECAST_H = 18  # how far back a cycle may be (live: the newest one is ~4-6 h old)


class NoWindData(Exception):
    """No GFS file for this hour (before 2021, or not published yet)."""


@dataclass
class WindLevel:
    u: np.ndarray  # m/s, rows 90°N -> 90°S, columns 0°E eastward
    v: np.ndarray


def file_url(cycle: datetime, fhour: int) -> str:
    return f"{BUCKET}/gfs.{cycle:%Y%m%d}/{cycle:%H}/atmos/gfs.t{cycle:%H}z.pgrb2.0p25.f{fhour:03d}"


def cycles_for(valid: datetime) -> list[tuple[datetime, int]]:
    """(cycle, forecast hour) candidates for a valid hour, newest cycle first."""
    first = valid.replace(hour=valid.hour // 6 * 6, minute=0, second=0, microsecond=0)
    out = []
    c = first
    while (valid - c) <= timedelta(hours=MAX_FORECAST_H):
        out.append((c, int((valid - c).total_seconds() // 3600)))
        c -= timedelta(hours=6)
    return out


def byte_ranges(idx: str, wanted: dict[str, str]) -> dict[tuple[str, str], tuple[int, int | None]]:
    """(var, level key) -> (first byte, last byte or None for end of file) from a .idx file."""
    lines = [ln.split(":") for ln in idx.strip().splitlines()]
    out: dict[tuple[str, str], tuple[int, int | None]] = {}
    for i, parts in enumerate(lines):
        if len(parts) < 5 or parts[3] not in ("UGRD", "VGRD"):
            continue
        for key, level in wanted.items():
            if parts[4] == level:
                end = int(lines[i + 1][1]) - 1 if i + 1 < len(lines) else None
                out[(parts[3], key)] = (int(parts[1]), end)
    return out


def decode_field(message: bytes) -> np.ndarray:
    import eccodes  # imported lazily: native library, only needed when wind is fetched

    gid = eccodes.codes_new_from_message(message)
    try:
        ni = eccodes.codes_get(gid, "Ni")
        nj = eccodes.codes_get(gid, "Nj")
        if eccodes.codes_get(gid, "latitudeOfFirstGridPointInDegrees") < 0:
            raise ValueError("expected rows from north to south")
        return eccodes.codes_get_values(gid).reshape(nj, ni).astype(np.float32)
    finally:
        eccodes.codes_release(gid)


def fetch_wind(http: httpx.Client, valid: datetime) -> tuple[datetime, int, dict[str, WindLevel]]:
    """Wind at LEVELS for ``valid`` (whole hour) from the newest cycle that has it."""
    if valid < GFS_START:
        raise NoWindData("GFS wind on AWS starts in 2021")
    for cycle, fh in cycles_for(valid):
        url = file_url(cycle, fh)
        r = http.get(url + ".idx")
        if r.status_code in (403, 404):
            continue  # not published (yet)
        r.raise_for_status()
        ranges = byte_ranges(r.text, LEVELS)
        if len(ranges) < 2 * len(LEVELS):
            continue
        fields: dict[tuple[str, str], np.ndarray] = {}
        for k, (a, b) in ranges.items():
            rng = f"bytes={a}-{b if b is not None else ''}"
            part = http.get(url, headers={"Range": rng})
            part.raise_for_status()
            fields[k] = decode_field(part.content)[::STRIDE, ::STRIDE]
        levels = {lv: WindLevel(fields[("UGRD", lv)], fields[("VGRD", lv)]) for lv in LEVELS}
        return cycle, fh, levels
    raise NoWindData(f"no GFS cycle has {valid:%Y-%m-%d %H}Z yet")


def scale_for(level: WindLevel) -> float:
    """Symmetric range for the 8-bit encoding: the largest |u| or |v|, rounded up to 5 m/s."""
    m = float(max(np.abs(level.u).max(), np.abs(level.v).max()))
    return max(5.0, math.ceil(m / 5) * 5)


def encode(level: WindLevel, scale: float) -> bytes:
    def to_byte(x: np.ndarray) -> np.ndarray:
        return np.clip(np.rint((x / scale + 1) * 127.5), 0, 255).astype(np.uint8)

    rgb = np.stack([to_byte(level.u), to_byte(level.v), np.zeros_like(level.u, np.uint8)], -1)
    buf = io.BytesIO()
    Image.fromarray(rgb, "RGB").save(buf, "PNG", optimize=True)
    return buf.getvalue()


def wind_keys(valid: datetime) -> tuple[str, str]:
    """R2 prefix for an hour's PNGs and its metadata key."""
    base = f"wind/{valid:%Y%m%d}/{valid:%H}Z"
    return base, base + ".json"


def build_wind(http: httpx.Client, valid: datetime) -> tuple[dict, dict[str, bytes]]:
    """(metadata, {R2 key: PNG}) for one valid hour."""
    valid = valid.replace(minute=0, second=0, microsecond=0)
    cycle, fh, levels = fetch_wind(http, valid)
    prefix, _ = wind_keys(valid)
    images: dict[str, bytes] = {}
    meta_levels: dict[str, dict] = {}
    for lv, w in levels.items():
        scale = scale_for(w)
        key = f"{prefix}-{lv}.png"
        images[key] = encode(w, scale)
        meta_levels[lv] = {
            "key": key,
            "scale": scale,
            "max_speed": round(float(np.hypot(w.u, w.v).max()), 1),
        }
    ny, nx = next(iter(levels.values())).u.shape
    meta = {
        "valid_time": valid.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "cycle": cycle.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "forecast_hour": fh,
        "grid": {"nx": nx, "ny": ny, "lon0": 0.0, "lat0": 90.0, "step": 0.25 * STRIDE},
        "levels": meta_levels,
    }
    return meta, images
