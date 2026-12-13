"""Our own storm-cell tracker on the MRMS national reflectivity mosaic.

The per-radar storm tracks (``tracking.py``) number cells per radar, so the same storm gets
stitched together from several radars and its id can change when it moves between them. Here
cells are found once, on the CONUS composite reflectivity mosaic, and followed frame to frame:

1. **Detect** (SCIT/TITAN style): areas of composite reflectivity ≥ 45 dBZ are candidate cells.
   An area that holds two or more separate cores at the next threshold (50, 55, 60 dBZ) is split
   into those cores, recursively, so a line of supercells comes out as one cell per storm
   instead of one blob. Areas under ``MIN_PX`` grid cells (~15 km²) are dropped.
2. **Track:** each cell's position is predicted from its velocity (or its neighbours' while it
   has none) and matched to the nearest detection within a search radius, best matches first.
   Unmatched detections start new cells; cells unseen for ``END_AFTER`` end.
3. **Annotate:** the radars' own storm attributes (mesocyclone, TVS, hail, echo top, VIL; see
   ``sources/cells.py``) are attached to each track point from observations close in space
   and time. Motion comes from the track itself.

The tracker runs incrementally: each ingest run processes the frames since the last run (one
every ``FRAME_STEP``) and keeps the open tracks in the run state, so ids are stable for a
cell's whole life. The output has the same shape as ``tracking.track_cells``.
"""

import gzip
import hashlib
import math
from datetime import datetime, timedelta

import httpx
import numpy as np
from scipy import ndimage

from .sources import mrms
from .timeutil import iso, parse_valid_time
from .tracking import MAX_RANGE_NM, STRONG_MESO_RANK, km, roughly_within

PRODUCT = "MergedReflectivityQCComposite_00.50"
THRESHOLDS = (45.0, 50.0, 55.0, 60.0)
MIN_PX = 15
SPLIT_PX = 20  # each core must be this big (~40 km²) to split an area: no flicker
CORE_BASE_DBZ = 40.0
MIN_OVERLAP = 0.15  # share of the smaller cell's area
# Radar storm labels as a continuity hint (each radar keeps its own label on a storm for a while).
LABEL_KM = 12.0
LABEL_DT = timedelta(minutes=3)
LABEL_MEMORY = timedelta(minutes=15)  # labels get reused for new storms after a while
LABEL_BONUS = 0.6
LABEL_REACH = 1.5  # a shared label stretches the distance search this much
FRAME_STEP = timedelta(minutes=4)
FRAME_SLACK = timedelta(minutes=3)  # a frame may be this much older than its slot
BOOTSTRAP = timedelta(minutes=40)  # frames to process when there is no usable state
RESTART_AFTER = timedelta(minutes=20)  # a longer gap since the last frame restarts tracking
END_AFTER = timedelta(minutes=10)
KEEP = timedelta(minutes=90)  # track history kept (and published), like the radar tracker
MAX_SPEED_KM_MIN = 2.0  # ~33 m/s: faster apparent motion is a mismatch or a jump
NEIGHBOUR_KM = 200.0
ANNOTATE_KM = 10.0
ANNOTATE_DT = timedelta(minutes=4)
MIN_DURATION = timedelta(minutes=10)
MIN_PEAK_DBZ = 50.0
KM_PER_DEG = 111.2


# ---------------------------------------------------------------------------------------------
# 1. Detection


def detect(values: np.ndarray, lat0: float, lon0: float, step: float) -> list[dict]:
    """Cells in a reflectivity grid (rows north to south).

    The position is the centroid weighted by (dBZ - 40)², so it follows the storm's core and
    barely moves when weak echo is added or lost around it. Each ≥ 45 dBZ area is handled in its
    own bounding box (whole-grid statistics on the 7000×3500 CONUS grid take seconds).
    """
    lab0, _ = ndimage.label(values >= THRESHOLDS[0])
    out: list[dict] = []
    for label, box in enumerate(ndimage.find_objects(lab0), start=1):
        if box is None:
            continue
        sub = values[box]
        mask = lab0[box] == label
        if mask.sum() < MIN_PX:
            continue
        for level, cell in _split(sub, mask, 0):
            out.append(_describe(sub, cell, level, box, lat0, lon0, step, values.shape[1]))
    return out


def _split(sub: np.ndarray, mask: np.ndarray, level: int) -> list[tuple[int, np.ndarray]]:
    """An area becomes several cells when, at some higher threshold, it holds two or more
    separate cores of ``SPLIT_PX``+ (each split again, recursively); otherwise it is one cell.
    A single core is looked into too: two supercells often share one 50 dBZ area but not 55."""
    if level + 1 >= len(THRESHOLDS):
        return [(level, mask)]
    lab, n = ndimage.label(mask & (sub >= THRESHOLDS[level + 1]))
    if n == 0:
        return [(level, mask)]
    sizes = np.bincount(lab.ravel())
    cores = [i for i in range(1, n + 1) if sizes[i] >= SPLIT_PX]
    if len(cores) == 1:
        deeper = _split(sub, lab == cores[0], level + 1)
        # Keep this level's (larger, steadier) area unless the core splits further up.
        return deeper if len(deeper) >= 2 else [(level, mask)]
    if len(cores) >= 2:
        out = []
        for i in cores:
            out += _split(sub, lab == i, level + 1)
        return out
    return [(level, mask)]


def _describe(
    sub: np.ndarray,
    cell: np.ndarray,
    level: int,
    box: tuple,
    lat0: float,
    lon0: float,
    step: float,
    width: int,
) -> dict:
    rows, cols = np.nonzero(cell)
    grid_rows, grid_cols = rows + box[0].start, cols + box[1].start
    dbz = sub[rows, cols]
    w = np.square(np.clip(dbz - CORE_BASE_DBZ, 1.0, None))
    r = box[0].start + float((rows * w).sum() / w.sum())
    c = box[1].start + float((cols * w).sum() / w.sum())
    lat = lat0 - r * step
    lon = lon0 + c * step
    px_km2 = (step * KM_PER_DEG) ** 2 * math.cos(math.radians(lat))
    return {
        "lat": round(lat, 4),
        "lon": round(lon, 4),
        "area_km2": round(float(len(rows) * px_km2), 1),
        "max_dbz": round(float(dbz.max()), 1),
        "level_dbz": THRESHOLDS[level],
        # Not saved in state: the cell's grid cells, for overlap matching with the next frame.
        "_rows": grid_rows,
        "_cols": grid_cols,
        "_width": width,
        "_step": step,
    }


# ---------------------------------------------------------------------------------------------
# 2. Tracking


def _move(lat: float, lon: float, u: float, v: float, minutes: float) -> tuple[float, float]:
    """Move by (u east, v north) km/min for ``minutes``."""
    dlat = v * minutes / KM_PER_DEG
    dlon = u * minutes / (KM_PER_DEG * max(0.1, math.cos(math.radians(lat))))
    return lat + dlat, lon + dlon


def _displacement(a: dict, b: dict) -> tuple[float, float]:
    """(east, north) km from point a to point b."""
    north = (b["lat"] - a["lat"]) * KM_PER_DEG
    east = (b["lon"] - a["lon"]) * KM_PER_DEG * math.cos(math.radians((a["lat"] + b["lat"]) / 2))
    return east, north


def _new_id(t: datetime, d: dict, used: set[str]) -> str:
    base = "M" + hashlib.sha1(f"{iso(t)}|{d['lat']:.3f}|{d['lon']:.3f}".encode()).hexdigest()[:7]
    cid, n = base, 1
    while cid in used:
        n += 1
        cid = f"{base}-{n}"
    return cid


def _overlaps(prev: dict[str, dict], tracks: dict[str, dict], dets: list[dict], minutes: float):
    """(track id, detection index) -> share of the smaller area that overlaps, after moving each
    previous cell's grid cells along its track's velocity (TITAN-style overlap matching)."""
    if not prev or not dets:
        return {}
    width, step = dets[0]["_width"], dets[0]["_step"]
    keys, owners = [], []
    for tid, d in prev.items():
        tr = tracks[tid]
        u, v = tr.get("u") or 0.0, tr.get("v") or 0.0
        drow = round(-v * minutes / (step * KM_PER_DEG))
        dcol = round(u * minutes / (step * KM_PER_DEG * max(0.1, math.cos(math.radians(d["lat"])))))
        keys.append((d["_rows"] + drow).astype(np.int64) * width + (d["_cols"] + dcol))
        owners.append(np.full(len(d["_rows"]), len(owners), dtype=np.int64))
    tids = list(prev)
    a_key = np.concatenate(keys)
    a_own = np.concatenate(owners)
    order = np.argsort(a_key, kind="stable")
    a_key, a_own = a_key[order], a_own[order]
    out: dict[tuple[str, int], float] = {}
    for di, d in enumerate(dets):
        b_key = d["_rows"].astype(np.int64) * width + d["_cols"]
        lo = np.searchsorted(a_key, b_key, side="left")
        hi = np.searchsorted(a_key, b_key, side="right")
        hit = lo < hi
        if not hit.any():
            continue
        owners_hit = a_own[lo[hit]]  # one owner per grid cell is enough
        counts = np.bincount(owners_hit)
        for oi in np.nonzero(counts)[0]:
            tid = tids[oi]
            smaller = min(len(prev[tid]["_rows"]), len(d["_rows"]))
            out[(tid, di)] = counts[oi] / smaller
    return out


def advance(
    tracks: list[dict], detections: list[dict], t: datetime, prev: dict[str, dict] | None = None
) -> tuple[list[dict], dict[str, dict]]:
    """Match one frame's detections to the open tracks.

    ``prev`` maps track id -> its detection in the previous frame (with grid cells), for overlap
    matching. Returns all tracks (open and ended) and the same map for this frame.
    """
    prev = prev or {}
    open_ = [tr for tr in tracks if t - parse_valid_time(tr["pts"][-1]["t"]) <= END_AFTER]
    by_id = {tr["id"]: tr for tr in open_}
    moving = [tr for tr in open_ if tr.get("u") is not None]

    def predict(tr: dict) -> tuple[float, float, float]:
        last = tr["pts"][-1]
        minutes = (t - parse_valid_time(last["t"])).total_seconds() / 60
        u, v = tr.get("u"), tr.get("v")
        if u is None:
            # A young cell moves with its neighbours.
            near = [
                m
                for m in moving
                if roughly_within(last["lat"], last["lon"], *_last_pos(m), NEIGHBOUR_KM)
                and km(last["lat"], last["lon"], *_last_pos(m)) <= NEIGHBOUR_KM
            ]
            if near:
                u = sum(m["u"] for m in near) / len(near)
                v = sum(m["v"] for m in near) / len(near)
                radius = 8.0 + 1.0 * minutes
            else:
                u = v = 0.0
                radius = 8.0 + 1.5 * minutes
        else:
            radius = 8.0 + 1.0 * minutes
        lat, lon = _move(last["lat"], last["lon"], u, v, minutes)
        return lat, lon, radius

    # Candidates: overlap first (score < 1, more overlap is better), then predicted-position
    # distance (score 1..2). A radar label the track carried recently lowers the score.
    def shares_label(tr: dict, d: dict) -> bool:
        return bool(d.get("labels")) and any(lb in tr.get("labels", {}) for lb in d["labels"])

    candidates: list[tuple[float, int, int]] = []
    index = {tr["id"]: i for i, tr in enumerate(open_)}
    prev_open = {tid: d for tid, d in prev.items() if tid in by_id}
    if prev_open:
        last_t = max(parse_valid_time(by_id[tid]["pts"][-1]["t"]) for tid in prev_open)
        minutes = (t - last_t).total_seconds() / 60
        for (tid, di), share in _overlaps(prev_open, by_id, detections, minutes).items():
            if share >= MIN_OVERLAP:
                bonus = LABEL_BONUS if shares_label(by_id[tid], detections[di]) else 0.0
                candidates.append((1.0 - share - bonus, index[tid], di))
    for ti, tr in enumerate(open_):
        plat, plon, radius = predict(tr)
        area = tr["pts"][-1]["area_km2"]
        reach = radius * LABEL_REACH
        for di, d in enumerate(detections):
            if not roughly_within(plat, plon, d["lat"], d["lon"], reach):
                continue
            dist = km(plat, plon, d["lat"], d["lon"])
            shared = shares_label(tr, d)
            if dist > (reach if shared else radius):
                continue
            size = abs(math.log(max(d["area_km2"], 1.0) / max(area, 1.0)))
            score = 1.0 + min(1.0, dist / radius + 0.25 * size)
            candidates.append((score - (LABEL_BONUS if shared else 0.0), ti, di))

    used_ids = {tr["id"] for tr in tracks}
    taken_t: set[int] = set()
    taken_d: set[int] = set()
    current: dict[str, dict] = {}
    for _, ti, di in sorted(candidates):
        if ti in taken_t or di in taken_d:
            continue
        taken_t.add(ti)
        taken_d.add(di)
        tr, d = open_[ti], detections[di]
        last = tr["pts"][-1]
        minutes = (t - parse_valid_time(last["t"])).total_seconds() / 60
        if minutes > 0:
            east, north = _displacement(last, d)
            u, v = east / minutes, north / minutes
            speed = math.hypot(u, v)
            if speed > MAX_SPEED_KM_MIN:
                u, v = u * MAX_SPEED_KM_MIN / speed, v * MAX_SPEED_KM_MIN / speed
            if tr.get("u") is not None:
                # Smooth: centroids wobble as a storm's shape changes.
                u, v = 0.7 * tr["u"] + 0.3 * u, 0.7 * tr["v"] + 0.3 * v
            tr["u"], tr["v"] = round(u, 3), round(v, 3)
        tr["pts"].append({"t": iso(t), **_point(d), "u": tr.get("u"), "v": tr.get("v")})
        _remember_labels(tr, d, t)
        current[tr["id"]] = d

    for di, d in enumerate(detections):
        if di in taken_d:
            continue
        cid = _new_id(t, d, used_ids)
        used_ids.add(cid)
        tr = {"id": cid, "u": None, "v": None, "pts": [{"t": iso(t), **_point(d)}]}
        _remember_labels(tr, d, t)
        tracks.append(tr)
        current[cid] = d

    # Forget history older than KEEP, tracks that ended before it, and ended tracks that never
    # reached MIN_PEAK_DBZ (they are never published).
    cutoff = iso(t - KEEP)
    ended = iso(t - END_AFTER)
    kept = []
    for tr in tracks:
        tr["pts"] = [p for p in tr["pts"] if p["t"] >= cutoff]
        if not tr["pts"]:
            continue
        if tr["pts"][-1]["t"] < ended and max(p["max_dbz"] for p in tr["pts"]) < MIN_PEAK_DBZ:
            continue
        kept.append(tr)
    return kept, current


def _remember_labels(tr: dict, d: dict, t: datetime) -> None:
    cutoff = iso(t - LABEL_MEMORY)
    labels = {lb: at for lb, at in tr.get("labels", {}).items() if at >= cutoff}
    for lb in d.get("labels", ()):
        labels[lb] = iso(t)
    tr["labels"] = labels


def label_detections(detections: list[dict], observations: list[dict], t: datetime) -> None:
    """Give each detection the radar storm labels ("KTLX:R9") observed on it: every radar
    observation within LABEL_DT of the frame goes to the nearest detection within LABEL_KM."""
    for o in observations:
        if abs(o["_t"] - t) > LABEL_DT or (o.get("range_nm") or 0) > MAX_RANGE_NM:
            continue
        best, best_km = None, LABEL_KM
        for d in detections:
            if roughly_within(o["lat"], o["lon"], d["lat"], d["lon"], best_km):
                dist = km(o["lat"], o["lon"], d["lat"], d["lon"])
                if dist <= best_km:
                    best, best_km = d, dist
        if best is not None:
            best.setdefault("labels", set()).add(f"{o['radar']}:{o['storm_id']}")


def _last_pos(tr: dict) -> tuple[float, float]:
    p = tr["pts"][-1]
    return p["lat"], p["lon"]


def _point(d: dict) -> dict:
    return {k: d[k] for k in ("lat", "lon", "area_km2", "max_dbz")}


# ---------------------------------------------------------------------------------------------
# Frames


def frame_slots(last_frame: datetime | None, valid_time: datetime) -> tuple[list[datetime], bool]:
    """Frame times to process: every FRAME_STEP after the last frame, up to ``valid_time``, and
    whether tracking starts over (no state, a long gap, or going back in time)."""
    step = FRAME_STEP.total_seconds()
    end = datetime.fromtimestamp(valid_time.timestamp() // step * step, valid_time.tzinfo)
    restart = (
        last_frame is None or valid_time - last_frame > RESTART_AFTER or last_frame > valid_time
    )
    start = end - BOOTSTRAP if restart else last_frame + FRAME_STEP
    slots = []
    t = datetime.fromtimestamp(math.ceil(start.timestamp() / step) * step, valid_time.tzinfo)
    while t <= end:
        slots.append(t)
        t += FRAME_STEP
    return slots, restart


def _frame_keys(http: httpx.Client, slots: list[datetime]) -> dict[datetime, str]:
    """For each slot, the newest mosaic file at or before it (at most FRAME_SLACK older)."""
    if not slots:
        return {}
    keys: list[tuple[datetime, str]] = []
    first = slots[0] - FRAME_SLACK
    for day in sorted({first.date(), slots[-1].date()}):
        d = datetime(day.year, day.month, day.day, tzinfo=slots[0].tzinfo)
        after = (
            f"CONUS/{PRODUCT}/{d:%Y%m%d}/MRMS_{PRODUCT}_{first:%Y%m%d-%H%M%S}"
            if first.date() == day
            else None
        )
        listed = mrms._list(http, PRODUCT, d, after)
        keys += [(ft, k) for k in listed if (ft := mrms.file_time(k))]
    keys.sort()
    out = {}
    for s in slots:
        ok = [k for ft, k in keys if s - FRAME_SLACK <= ft <= s]
        if ok:
            out[s] = ok[-1]
    return out


def _load(http: httpx.Client, key: str) -> list[dict]:
    r = http.get(mrms.BUCKET + key)
    r.raise_for_status()
    grid = mrms.decode(gzip.decompress(r.content))
    return detect(grid.values(slice(None), slice(None)), grid.lat0, grid.lon0, grid.step)


def run_tracker(
    http: httpx.Client,
    state: dict | None,
    valid_time: datetime,
    observations: list[dict] | None = None,
) -> dict:
    """Advance the tracker to ``valid_time``. ``state``: the previous run's tracker state;
    ``observations``: radar storm cells (``sources/cells.py``) for label hints."""
    state = state or {}
    obs = [{**o, "_t": parse_valid_time(o["time"])} for o in observations or []]
    last = parse_valid_time(state["frame"]) if state.get("frame") else None
    slots, restarted = frame_slots(last, valid_time)
    tracks: list[dict] = [] if restarted else list(state.get("tracks", []))
    prev: dict[str, dict] = {}
    if not restarted and state.get("frame_key") and slots:
        # Detection is deterministic: re-detecting the last frame gives back the cells (with
        # their grid cells, which the state doesn't store) at exactly the tracked positions.
        at = {
            (p["lat"], p["lon"]): tr["id"]
            for tr in tracks
            if (p := tr["pts"][-1])["t"] == state["frame"]
        }
        for d in _load(http, state["frame_key"]):
            if (tid := at.get((d["lat"], d["lon"]))) is not None:
                prev[tid] = d
    keys = _frame_keys(http, slots)
    frames = 0
    frame = None if restarted else last
    frame_key = None if restarted else state.get("frame_key")
    for s in slots:
        key = keys.get(s)
        if not key:
            continue
        dets = _load(http, key)
        label_detections(dets, obs, s)
        tracks, prev = advance(tracks, dets, s, prev)
        frames += 1
        frame, frame_key = s, key
    if frames == 0 and not tracks and slots:
        raise mrms.NoMrmsData(f"no {PRODUCT} frames before {valid_time:%Y-%m-%d %H:%MZ}")
    return {
        "frame": iso(frame) if frame else None,
        "frame_key": frame_key,
        "tracks": tracks,
        "frames": frames,
        "restarted": bool(restarted),
    }


# ---------------------------------------------------------------------------------------------
# 3. Output: same shape as tracking.track_cells


def _annotate(p: dict, obs: list[dict]) -> dict:
    """Merge the radar storm attributes observed near this point (closest radar per scan)."""
    t = parse_valid_time(p["t"])
    near = [
        o
        for o in obs
        if abs(o["_t"] - t) <= ANNOTATE_DT
        and roughly_within(p["lat"], p["lon"], o["lat"], o["lon"], ANNOTATE_KM)
        and km(p["lat"], p["lon"], o["lat"], o["lon"]) <= ANNOTATE_KM
    ]
    mesos = [int(o["meso"]) for o in near if o.get("meso") and str(o["meso"]).isdigit()]
    best = min(near, key=lambda o: o.get("range_nm") or 999, default=None)
    u, v = p.get("u"), p.get("v")
    motion_kt = motion_from = None
    if u is not None and v is not None and (u or v):
        motion_kt = round(math.hypot(u, v) * 60 / 1.852, 1)
        motion_from = round((math.degrees(math.atan2(u, v)) + 180) % 360, 1)
    return {
        "t": p["t"],
        "lat": p["lat"],
        "lon": p["lon"],
        "radar": best["radar"] if best else "MRMS",
        "motion_from_deg": motion_from,
        "motion_kt": motion_kt,
        "max_dbz": max([p["max_dbz"]] + [o["max_dbz"] or 0 for o in near]),
        "echo_top_kft": max([0.0] + [o["echo_top_kft"] or 0 for o in near]),
        "vil": max([0.0] + [o["vil"] or 0 for o in near]),
        "max_hail_in": max([0.0] + [o["max_hail_in"] or 0 for o in near]),
        "posh": max([0.0] + [o["posh"] or 0 for o in near]),
        "meso": max(mesos) if mesos else (1 if any(o.get("meso") for o in near) else 0),
        "tvs": any(o.get("tvs") for o in near),
        "area_km2": p["area_km2"],
    }


def to_cells(tracks: list[dict], observations: list[dict]) -> list[dict]:
    """Tracker state + radar storm attributes -> cells, like ``tracking.track_cells``."""
    obs = [
        {**o, "_t": parse_valid_time(o["time"])}
        for o in observations
        if (o.get("range_nm") or 0) <= MAX_RANGE_NM
    ]
    out = []
    for tr in tracks:
        pts = tr["pts"]
        start, end = parse_valid_time(pts[0]["t"]), parse_valid_time(pts[-1]["t"])
        if max(p["max_dbz"] for p in pts) < MIN_PEAK_DBZ:
            continue
        track = [_annotate(p, obs) for p in pts]
        significant = any(
            p["tvs"] or p["meso"] >= STRONG_MESO_RANK or p["max_hail_in"] >= 1 for p in track
        )
        if end - start < MIN_DURATION and not (significant and len(track) > 1):
            continue
        path_km = sum(
            km(a["lat"], a["lon"], b["lat"], b["lon"])
            for a, b in zip(track, track[1:], strict=False)
        )
        out.append(
            {
                "id": tr["id"],
                "radars": sorted({p["radar"] for p in track if p["radar"] != "MRMS"}),
                "members": [],
                "start": iso(start),
                "end": iso(end),
                "track": track,
                "summary": {
                    "duration_min": round((end - start).total_seconds() / 60),
                    "path_km": round(path_km, 1),
                    "max_dbz": max(p["max_dbz"] for p in track),
                    "max_echo_top_kft": max(p["echo_top_kft"] for p in track),
                    "max_vil": max(p["vil"] for p in track),
                    "max_hail_in": max(p["max_hail_in"] for p in track),
                    "meso_steps": sum(1 for p in track if p["meso"]),
                    "strong_meso_steps": sum(1 for p in track if p["meso"] >= STRONG_MESO_RANK),
                    "tvs_steps": sum(1 for p in track if p["tvs"]),
                },
            }
        )
    out.sort(
        key=lambda c: (
            c["summary"]["tvs_steps"],
            c["summary"]["meso_steps"],
            c["summary"]["max_dbz"],
        ),
        reverse=True,
    )
    return out
