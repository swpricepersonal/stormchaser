"""GOES Geostationary Lightning Mapper (GLM) flashes from NOAA's open AWS buckets.

Each satellite writes a netCDF (HDF5) file of flashes every 20 s:
``s3://noaa-goesNN/GLM-L2-LCFA/YYYY/DDD/HH/OR_GLM-L2-LCFA_GNN_sYYYYDDDHHMMSSs_...nc``.
East (GOES-16, then GOES-19 from April 2025) covers the US east of ~105°W, West (GOES-17,
then GOES-18 from January 2023) the rest. Data starts in 2017 (GOES-16), so older cases
have no lightning.

Flashes are counted on a 0.05° grid in 5-minute bins, which keeps busy days small.
"""

import io
import math
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import h5py
import httpx

EAST = ("noaa-goes19", "noaa-goes16")
WEST = ("noaa-goes18", "noaa-goes17")
SPLIT_LON = -105.0  # East keeps flashes east of this, West the rest
GRID = 0.05
BIN = timedelta(minutes=5)
GLM_START = datetime(2017, 1, 1, tzinfo=UTC)
_START = re.compile(r"_s(\d{4})(\d{3})(\d{2})(\d{2})(\d{2})(\d)")

Grid = dict[str, list[list[float]]]  # bin start ISO -> [[lat, lon, count], ...]


class NoLightningData(Exception):
    """No GLM files for this time (before 2017, or a data gap)."""


def file_start(key: str) -> datetime | None:
    m = _START.search(key)
    if not m:
        return None
    y, doy, h, mi, s, _tenth = (int(g) for g in m.groups())
    return datetime(y, 1, 1, h, mi, s, tzinfo=UTC) + timedelta(days=doy - 1)


def _list(http: httpx.Client, bucket: str, hour: datetime) -> list[str]:
    prefix = f"GLM-L2-LCFA/{hour:%Y}/{hour:%j}/{hour:%H}/"
    r = http.get(f"https://{bucket}.s3.amazonaws.com/", params={"list-type": "2", "prefix": prefix})
    r.raise_for_status()
    return re.findall(r"<Key>([^<]+)</Key>", r.text)


def _keys(http: httpx.Client, buckets: tuple[str, ...], start: datetime, end: datetime):
    """Files of the first bucket (newest satellite first) that has data for the window."""
    hours = []
    h = start.replace(minute=0, second=0, microsecond=0)
    while h <= end:
        hours.append(h)
        h += timedelta(hours=1)
    for bucket in buckets:
        keys = [k for hr in hours for k in _list(http, bucket, hr)]
        keys = [k for k in keys if (t := file_start(k)) and start <= t < end]
        if keys:
            return bucket, keys
    return None, []


def parse_flashes(data: bytes) -> list[tuple[float, float]]:
    """(lat, lon) of good-quality flashes in one GLM file."""
    with h5py.File(io.BytesIO(data), "r") as f:
        lat = f["flash_lat"][()]
        lon = f["flash_lon"][()]
        q = f["flash_quality_flag"][()] if "flash_quality_flag" in f else None
    return [
        (float(a), float(b))
        for i, (a, b) in enumerate(zip(lat, lon, strict=True))
        if q is None or q[i] == 0
    ]


def bin_start(t: datetime) -> datetime:
    return t.replace(second=0, microsecond=0) - timedelta(minutes=t.minute % 5)


def grid_flashes(flashes: list[tuple[datetime, float, float]]) -> Grid:
    counts: dict[tuple[str, float, float], int] = defaultdict(int)
    for t, lat, lon in flashes:
        b = bin_start(t).strftime("%Y-%m-%dT%H:%M:%SZ")
        counts[(b, round(round(lat / GRID) * GRID, 2), round(round(lon / GRID) * GRID, 2))] += 1
    out: Grid = defaultdict(list)
    for (b, la, lo), n in sorted(counts.items()):
        out[b].append([la, lo, n])
    return dict(out)


def fetch_lightning(http: httpx.Client, start: datetime, end: datetime) -> Grid:
    """Gridded GLM flashes for [start, end). Raises NoLightningData when there are none."""
    if end <= GLM_START:
        raise NoLightningData("GLM data starts in 2017")
    jobs: list[tuple[str, str, bool]] = []
    for buckets, east in ((EAST, True), (WEST, False)):
        bucket, keys = _keys(http, buckets, start, end)
        jobs += [(bucket, k, east) for k in keys if bucket]
    if not jobs:
        raise NoLightningData("no GLM files for this time")

    def one(job):
        bucket, key, east = job
        r = http.get(f"https://{bucket}.s3.amazonaws.com/{key}")
        r.raise_for_status()
        t = file_start(key)
        return [
            (t, la, lo)
            for la, lo in parse_flashes(r.content)
            if (lo > SPLIT_LON) == east and math.isfinite(la) and math.isfinite(lo)
        ]

    with ThreadPoolExecutor(max_workers=8) as pool:
        flashes = [f for part in pool.map(one, jobs) for f in part]
    return grid_flashes(flashes)


def merge_grids(old: Grid | None, new: Grid, keep_after: datetime) -> Grid:
    """Bins from both (new wins), dropping bins that start before ``keep_after``."""
    cutoff = keep_after.strftime("%Y-%m-%dT%H:%M:%SZ")
    merged = {**(old or {}), **new}
    return {b: v for b, v in sorted(merged.items()) if b >= cutoff}


def _bucket(lat: float, lon: float) -> tuple[int, int]:
    return int(math.floor(lat / 0.2)), int(math.floor(lon / 0.2))


class FlashIndex:
    """Fast "flashes within R km of a point in a 5-min bin" lookups."""

    def __init__(self, grid: Grid) -> None:
        self.bins: dict[str, dict[tuple[int, int], list[list[float]]]] = {}
        for b, cells in grid.items():
            idx: dict[tuple[int, int], list[list[float]]] = defaultdict(list)
            for c in cells:
                idx[_bucket(c[0], c[1])].append(c)
            self.bins[b] = idx
        self.available = bool(grid)

    def has_bin(self, t: datetime) -> bool:
        return bin_start(t).strftime("%Y-%m-%dT%H:%M:%SZ") in self.bins

    def count_near(
        self, t: datetime, lat: float, lon: float, radius_km: float = 15.0
    ) -> int | None:
        """Flashes within radius in the 5-min bin containing t (None: no data for that bin)."""
        idx = self.bins.get(bin_start(t).strftime("%Y-%m-%dT%H:%M:%SZ"))
        if idx is None:
            return None
        bl, bo = _bucket(lat, lon)
        dlat = radius_km / 111.0
        dlon = dlat / max(0.2, math.cos(math.radians(lat)))
        n = 0
        for i in range(bl - 1, bl + 2):
            for j in range(bo - 1, bo + 2):
                for la, lo, c in idx.get((i, j), ()):
                    if abs(la - lat) <= dlat and abs(lo - lon) <= dlon:
                        n += int(c)
        return n


def annotate_flash_rates(cells: list[dict], index: FlashIndex, radius_km: float = 15.0) -> None:
    """Add ``flash_rate`` (flashes/min within radius) to track points where GLM data exists,
    and ``max_flash_rate`` to each cell's summary (None when there was no data at all)."""
    for c in cells:
        best: float | None = None
        for p in c["track"]:
            t = datetime.fromisoformat(p["t"].replace("Z", "+00:00"))
            n = index.count_near(t, p["lat"], p["lon"], radius_km)
            if n is None:
                continue
            p["flash_rate"] = round(n / 5, 1)
            best = max(best or 0.0, p["flash_rate"])
        c["summary"]["max_flash_rate"] = best
