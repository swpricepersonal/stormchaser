"""MRMS rotation tracks and hail (MESH) swaths, cropped to each storm event.

NOAA's Multi-Radar Multi-Sensor products are on AWS (``s3://noaa-mrms-pds``) from mid-October
2020, a CONUS file every 2 minutes per product:
``CONUS/<Product>_00.50/YYYYMMDD/MRMS_<Product>_00.50_YYYYMMDD-HHMMSS.grib2.gz``.

- ``RotationTrack<W>min``: the largest 0-2 km azimuthal shear over the last W minutes
  (0.005° grid, units of 0.001 s⁻¹). Tornadoes and mesocyclones leave long streaks.
- ``MESH_Max_<W>min``: the largest Maximum Estimated Size of Hail over the last W minutes
  (0.01° grid, mm).

For each event we take the shortest window that covers its life so far, crop the grid to the
event's box and write a coloured, transparent PNG. Older cases have no data (the files before
October 2020 were never put on AWS).
"""

import gzip
import io
import math
import re
import struct
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import httpx
import numpy as np
from PIL import Image

BUCKET = "https://noaa-mrms-pds.s3.amazonaws.com/"
MRMS_START = datetime(2020, 10, 15, tzinfo=UTC)
WINDOWS = (30, 60, 120, 240, 360, 1440)  # minutes; the products that exist on AWS
MAX_FILE_AGE = timedelta(minutes=12)
# Windows of 2 h and longer are only written every 30 minutes (30 and 60 min every 2 minutes).
# Those are topped up with the current 30-minute file, so the swath reaches the clock time.
SPARSE_FROM = 120
SPARSE_MAX_AGE = timedelta(minutes=32)
FRESH_WINDOW = 30
PAD_DEG = 0.3  # around the event box: swaths reach a bit past the cells' tracked positions
MAX_PX = 1500  # longest side of an output image; bigger crops are max-pooled
MAX_EVENTS = 12
EPS = 1e-6  # in grid cells: keeps float noise from adding a row or column
# CONUS grid bounds (both products): events outside are skipped.
GRID_LAT = (20.0, 55.0)
GRID_LON = (-130.0, -60.0)

PRODUCTS = {
    "rot": "RotationTrack{w}min_00.50",
    "mesh": "MESH_Max_{w}min_00.50",
}

# Colour stops: value -> RGBA. Below the first stop is transparent.
# Rotation in 0.001 s⁻¹; MESH in mm (12.7 mm = 0.5 in).
COLORS = {
    "rot": [
        (8, (130, 170, 205, 130)),
        (11, (255, 225, 0, 205)),
        (15, (255, 140, 0, 225)),
        (20, (235, 25, 25, 240)),
        (30, (255, 0, 210, 250)),
        (45, (255, 235, 255, 255)),
    ],
    "mesh": [
        (12.7, (0, 190, 90, 170)),
        (25.4, (255, 225, 0, 205)),
        (38.1, (255, 140, 0, 225)),
        (50.8, (235, 25, 25, 240)),
        (63.5, (230, 0, 200, 250)),
        (76.2, (255, 225, 255, 255)),
    ],
}

_STAMP = re.compile(r"_(\d{8})-(\d{6})\.grib2\.gz$")


class NoMrmsData(Exception):
    """No MRMS files for this time (before October 2020, or a data gap)."""


@dataclass
class Grid:
    raw: np.ndarray  # packed integers, rows north to south (scaled lazily: CONUS is ~100M cells)
    scale: tuple[float, int, int]  # GRIB2 reference value R, binary scale E, decimal scale D
    lat0: float  # centre of the first (northernmost) row
    lon0: float  # centre of the first column, -180..180
    step: float  # degrees per cell (same both ways)

    def values(self, rows: slice, cols: slice) -> np.ndarray:
        ref, e, d = self.scale
        x = self.raw[rows, cols].astype(np.float32)
        return (np.float32(ref) + x * np.float32(2.0**e)) / np.float32(10.0**d)


def window_for(age: timedelta) -> int:
    """Shortest product window that covers an event's life so far (plus one scan of slack)."""
    need = age.total_seconds() / 60 + 10
    return next((w for w in WINDOWS if w >= need), WINDOWS[-1])


def file_time(key: str) -> datetime | None:
    m = _STAMP.search(key)
    return datetime.strptime("".join(m.groups()), "%Y%m%d%H%M%S").replace(tzinfo=UTC) if m else None


def _list(http: httpx.Client, product: str, day: datetime, after: str | None) -> list[str]:
    prefix = f"CONUS/{product}/{day:%Y%m%d}/"
    params = {"list-type": "2", "prefix": prefix}
    if after:
        params["start-after"] = after
    r = http.get(BUCKET, params=params)
    r.raise_for_status()
    return re.findall(r"<Key>([^<]+)</Key>", r.text)


def latest_key(
    http: httpx.Client, product: str, t: datetime, max_age: timedelta = MAX_FILE_AGE
) -> str:
    """The newest file at or before ``t`` (at most ``max_age`` old)."""
    earliest = t - max_age
    keys: list[str] = []
    for day in sorted({earliest.date(), t.date()}):
        d = datetime(day.year, day.month, day.day, tzinfo=UTC)
        after = (
            f"CONUS/{product}/{d:%Y%m%d}/MRMS_{product}_{earliest:%Y%m%d-%H%M%S}"
            if earliest.date() == day
            else None
        )
        keys += _list(http, product, d, after)
    ok = [(ft, k) for k in keys if (ft := file_time(k)) and earliest <= ft <= t]
    if not ok:
        raise NoMrmsData(f"no {product} file in the {max_age} before {t:%Y-%m-%d %H:%MZ}")
    return max(ok)[1]


def _signed16(raw: bytes) -> int:
    v = struct.unpack(">H", raw)[0]
    return -(v & 0x7FFF) if v & 0x8000 else v


def decode(data: bytes) -> Grid:
    """Minimal GRIB2 reader for MRMS: a lat/lon grid (template 3.0) with PNG packing (5.41)."""
    if data[:2] == b"\x1f\x8b":
        data = gzip.decompress(data)
    if data[:4] != b"GRIB" or data[7] != 2:
        raise ValueError("not a GRIB2 message")
    pos = 16
    grid = None
    scale = None
    while pos < len(data) - 4:
        if data[pos : pos + 4] == b"7777":
            break
        length, num = struct.unpack(">IB", data[pos : pos + 5])
        sec = data[pos : pos + length]
        if num == 3:
            if struct.unpack(">H", sec[12:14])[0] != 0:
                raise ValueError("unsupported grid template")
            ni, nj = struct.unpack(">II", sec[30:38])
            la1, lo1 = struct.unpack(">ii", sec[46:54])
            di = struct.unpack(">I", sec[63:67])[0]
            grid = (ni, nj, la1 / 1e6, lo1 / 1e6, di / 1e6)
        elif num == 5:
            if struct.unpack(">H", sec[9:11])[0] != 41:
                raise ValueError("unsupported packing (want PNG, template 5.41)")
            ref = struct.unpack(">f", sec[11:15])[0]
            scale = (ref, _signed16(sec[15:17]), _signed16(sec[17:19]))
        elif num == 6 and sec[5] != 255:
            raise ValueError("bitmaps are not supported")
        elif num == 7:
            if grid is None or scale is None:
                raise ValueError("data before grid/packing sections")
            ni, nj, la1, lo1, step = grid
            with Image.open(io.BytesIO(sec[5:])) as im:
                im.load()
                raw = np.asarray(im)
            if raw.shape != (nj, ni):
                raise ValueError(f"grid {nj}x{ni} but image {raw.shape}")
            lon0 = lo1 - 360 if lo1 > 180 else lo1
            return Grid(raw, scale, la1, lon0, step)
        pos += length
    raise ValueError("no data section")


# MRMS CONUS files are up to 14000 x 7000 pixels: well past Pillow's default bomb guard.
Image.MAX_IMAGE_PIXELS = 120_000_000


@dataclass
class Crop:
    values: np.ndarray
    rect: tuple[float, float, float, float]  # west, south, east, north (cell edges)


def crop(grid: Grid, bbox: list[float], pad: float = PAD_DEG) -> Crop | None:
    """Cells inside ``bbox`` (west, south, east, north) plus ``pad`` degrees, max-pooled to
    at most MAX_PX on the long side. None when the box misses the grid."""
    w, s, e, n = bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad
    rows, cols = grid.raw.shape
    r0 = max(0, math.floor((grid.lat0 - n) / grid.step + EPS))
    r1 = min(rows, math.ceil((grid.lat0 - s) / grid.step - EPS) + 1)
    c0 = max(0, math.floor((w - grid.lon0) / grid.step + EPS))
    c1 = min(cols, math.ceil((e - grid.lon0) / grid.step - EPS) + 1)
    if r1 - r0 < 2 or c1 - c0 < 2:
        return None
    v = grid.values(slice(r0, r1), slice(c0, c1))
    k = math.ceil(max(v.shape) / MAX_PX)
    if k > 1:
        h, wd = v.shape[0] // k * k, v.shape[1] // k * k
        v = v[:h, :wd].reshape(h // k, k, wd // k, k).max(axis=(1, 3))
        r1, c1 = r0 + h, c0 + wd
    half = grid.step / 2
    rect = (
        round(grid.lon0 + c0 * grid.step - half, 4),
        round(grid.lat0 - (r1 - 1) * grid.step - half, 4),
        round(grid.lon0 + (c1 - 1) * grid.step + half, 4),
        round(grid.lat0 - r0 * grid.step + half, 4),
    )
    return Crop(v, rect)


def colorize(values: np.ndarray, kind: str) -> np.ndarray:
    """RGBA image of the values on the product's colour ramp; below the first stop is clear."""
    stops = COLORS[kind]
    xs = np.array([s[0] for s in stops], dtype=np.float32)
    rgba = np.zeros((*values.shape, 4), dtype=np.uint8)
    for ch in range(4):
        rgba[..., ch] = np.interp(values, xs, [s[1][ch] for s in stops]).astype(np.uint8)
    rgba[values < xs[0]] = 0
    return rgba


def to_png(rgba: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(rgba, "RGBA").save(buf, "PNG", optimize=True)
    return buf.getvalue()


def peak(values: np.ndarray, kind: str) -> float:
    """Largest value in a crop, in display units: s⁻¹ for rotation, inches for hail."""
    m = float(values.max()) if values.size else 0.0
    if kind == "rot":
        return round(max(m, 0) / 1000, 4)
    return round(max(m, 0) / 25.4, 2)


def _in_grid(bbox: list[float]) -> bool:
    return (
        bbox[2] > GRID_LON[0]
        and bbox[0] < GRID_LON[1]
        and bbox[3] > GRID_LAT[0]
        and bbox[1] < GRID_LAT[1]
    )


def build_swaths(
    http: httpx.Client, valid_time: datetime, events: list[dict], key_prefix: str
) -> tuple[dict, dict[str, bytes]]:
    """Swath images for the top events. Returns (index, {R2 key: PNG bytes}).

    index: ``{event id: {window_min, rot: {key, rect, time, peak}, mesh: {...}}}``; a product
    that failed for an event is left out of it.
    """
    if valid_time < MRMS_START:
        raise NoMrmsData("MRMS swaths start in October 2020")
    top = sorted(
        (e for e in events if _in_grid(e["bbox"])), key=lambda e: e["score"], reverse=True
    )[:MAX_EVENTS]
    by_window: dict[int, list[dict]] = {}
    for e in top:
        age = valid_time - datetime.fromisoformat(e["start"].replace("Z", "+00:00"))
        by_window.setdefault(window_for(age), []).append(e)

    index: dict[str, dict] = {e["id"]: {} for e in top}
    images: dict[str, bytes] = {}
    errors: list[str] = []
    grids: dict[str, tuple[Grid, datetime | None] | None] = {}

    def load(product: str, max_age: timedelta) -> tuple[Grid, datetime | None] | None:
        """Newest grid of a product (decoded once per run); None, noted, if unavailable."""
        if product not in grids:
            try:
                key = latest_key(http, product, valid_time, max_age)
                r = http.get(BUCKET + key)
                r.raise_for_status()
                grids[product] = (decode(r.content), file_time(key))
            except (NoMrmsData, httpx.HTTPError, ValueError) as err:
                errors.append(f"{product}: {err}")
                grids[product] = None
        return grids[product]

    for w, group in sorted(by_window.items()):
        for kind, pattern in PRODUCTS.items():
            sparse = w >= SPARSE_FROM
            main = load(pattern.format(w=w), SPARSE_MAX_AGE if sparse else MAX_FILE_AGE)
            fresh = load(pattern.format(w=FRESH_WINDOW), MAX_FILE_AGE) if sparse else None
            if main is None:
                continue
            grid, ft = main
            for e in group:
                c = crop(grid, e["bbox"])
                if c is None:
                    continue
                values = c.values
                if fresh is not None:
                    top_up = crop(fresh[0], e["bbox"])
                    if top_up is not None and top_up.values.shape == values.shape:
                        values = np.maximum(values, top_up.values)
                        ft = fresh[1] or ft
                img_key = f"{key_prefix}/{e['id']}-{kind}.png"
                images[img_key] = to_png(colorize(values, kind))
                index[e["id"]]["window_min"] = w
                index[e["id"]][kind] = {
                    "key": img_key,
                    "rect": list(c.rect),
                    "time": ft.strftime("%Y-%m-%dT%H:%M:%SZ") if ft else None,
                    "peak": peak(values, kind),
                }
    if errors and not images:
        raise NoMrmsData("; ".join(errors)[:280])
    return {k: v for k, v in index.items() if v}, images
