"""Stitch per-radar storm cells into global storm cells.

Each NEXRAD radar runs its own storm tracker and labels cells "A0".."Z9", so the same storm
appears once per radar that sees it, and a label is reused for a new storm later on. This
module turns radar observations (see ``sources/cells.py``) into global cells, scan step by
scan step (like a radar tracker, which avoids chaining neighbouring storms together):

1. **Radar tracks:** one radar's observations of one label, split where the label is reused
   (a long time gap or a jump). These only provide stable keys and a continuity hint.
2. **Step clusters:** in each 5-minute step, observations of the same storm from different
   radars are grouped (within a few km of the closest radar's position). Observations far
   from their radar are dropped: the beam is high and the position coarse.
3. **Association:** each cluster continues the cell whose predicted position (last position
   moved by its motion) is nearest, with a bonus when a radar label carries over. Unmatched
   clusters start new cells; cells unseen for a while end.

Global ids are stable across ingest runs: a cell keeps the id of any radar track it contained
in the previous run (``previous`` maps radar-track keys to cell ids).
"""

import hashlib
import math
from collections import defaultdict
from datetime import datetime, timedelta

from .timeutil import iso, parse_valid_time

# Radar track splitting (label reuse).
MAX_GAP = timedelta(minutes=20)
MAX_JUMP_KM = 40.0
MAX_RANGE_NM = 120.0
# Step clustering and association.
STEP = timedelta(minutes=5)
CLUSTER_KM = 8.0
ASSOC_KM = 12.0
LABEL_BONUS_KM = 8.0
END_AFTER = timedelta(minutes=15)
STRONG_MESO_RANK = 5  # NWS convention: ranks 1-4 are weak circulations, 5+ a mesocyclone
# Output.
MIN_DURATION = timedelta(minutes=10)


def km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance (haversine), km."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371.0 * math.asin(min(1.0, math.sqrt(a)))


def roughly_within(lat1: float, lon1: float, lat2: float, lon2: float, dist_km: float) -> bool:
    """Cheap pre-check before ``km``: False only when the points are certainly farther apart."""
    dlat = dist_km / 111.0
    return abs(lat1 - lat2) <= dlat and abs(lon1 - lon2) <= dlat / max(
        0.2, math.cos(math.radians(lat1))
    )


def extrapolate(o: dict, dt: timedelta) -> tuple[float, float]:
    """Position after ``dt`` moving with the cell's motion (motion is 'from' direction)."""
    if not o.get("motion_kt") or o.get("motion_from_deg") is None:
        return o["lat"], o["lon"]
    dist_km = o["motion_kt"] * 1.852 * dt.total_seconds() / 3600
    toward = math.radians((o["motion_from_deg"] + 180) % 360)
    dlat = dist_km * math.cos(toward) / 111.2
    dlon = dist_km * math.sin(toward) / (111.2 * max(0.1, math.cos(math.radians(o["lat"]))))
    return o["lat"] + dlat, o["lon"] + dlon


def radar_tracks(observations: list[dict]) -> dict[str, list[dict]]:
    """Step 1. Key: ``RADAR:LABEL:first-time``."""
    by_label: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for o in observations:
        by_label[(o["radar"], o["storm_id"])].append({**o, "_t": parse_valid_time(o["time"])})
    tracks: dict[str, list[dict]] = {}
    for (radar, label), obs in by_label.items():
        obs.sort(key=lambda o: o["_t"])
        current: list[dict] = []
        for o in obs:
            if current:
                last = current[-1]
                gap = o["_t"] - last["_t"]
                jump = km(last["lat"], last["lon"], o["lat"], o["lon"])
                if gap > MAX_GAP or jump > MAX_JUMP_KM * max(1.0, gap / timedelta(minutes=5)):
                    tracks[f"{radar}:{label}:{iso(current[0]['_t'])}"] = current
                    current = []
            current.append(o)
        if current:
            tracks[f"{radar}:{label}:{iso(current[0]['_t'])}"] = current
    for k, obs in tracks.items():
        for o in obs:
            o["_key"] = k
    return tracks


def _merge_step(obs: list[dict]) -> dict:
    best = min(obs, key=lambda o: o.get("range_nm") if o.get("range_nm") is not None else 999)
    mesos = [int(o["meso"]) for o in obs if o.get("meso") and str(o["meso"]).isdigit()]
    return {
        "t": iso(best["_t"]),
        "lat": best["lat"],
        "lon": best["lon"],
        "radar": best["radar"],
        "motion_from_deg": best.get("motion_from_deg"),
        "motion_kt": best.get("motion_kt"),
        "max_dbz": max((o["max_dbz"] or 0) for o in obs),
        "echo_top_kft": max((o["echo_top_kft"] or 0) for o in obs),
        "vil": max((o["vil"] or 0) for o in obs),
        "max_hail_in": max((o["max_hail_in"] or 0) for o in obs),
        "posh": max((o["posh"] or 0) for o in obs),
        "meso": max(mesos) if mesos else (1 if any(o.get("meso") for o in obs) else 0),
        "tvs": any(o.get("tvs") for o in obs),
    }


def _cell_id(first_key: str, members: list[str], previous: dict[str, str], used: set[str]) -> str:
    """Reuse an id from the previous run if this cell contains one of its radar tracks."""
    for k in members:
        if previous.get(k) and previous[k] not in used:
            return previous[k]
    base = "C" + hashlib.sha1(first_key.encode()).hexdigest()[:7]
    cid, n = base, 1
    while cid in used:
        n += 1
        cid = f"{base}-{n}"
    return cid


def _step_of(t: datetime) -> datetime:
    sec = STEP.total_seconds()
    return datetime.fromtimestamp(t.timestamp() // sec * sec, t.tzinfo)


def _clusters(obs: list[dict]) -> list[list[dict]]:
    """Step 2: group one step's observations of the same storm (closest radar seeds)."""
    out: list[list[dict]] = []
    for o in sorted(obs, key=lambda o: o.get("range_nm") or 999):
        for c in out:
            seed = c[0]
            if roughly_within(seed["lat"], seed["lon"], o["lat"], o["lon"], CLUSTER_KM) and (
                km(seed["lat"], seed["lon"], o["lat"], o["lon"]) <= CLUSTER_KM
            ):
                c.append(o)
                break
        else:
            out.append([o])
    return out


def track_cells(observations: list[dict], previous: dict[str, str] | None = None) -> list[dict]:
    """Observations from ``sources/cells.py`` -> global cells, strongest first."""
    previous = previous or {}
    usable = [o for o in observations if (o.get("range_nm") or 0) <= MAX_RANGE_NM]
    by_step: dict[datetime, list[dict]] = defaultdict(list)
    for obs in radar_tracks(usable).values():  # copies tagged with time and radar-track key
        for o in obs:
            by_step[_step_of(o["_t"])].append(o)

    cells: list[
        dict
    ] = []  # working cells: {"points": [...], "obs": [...], "keys": set, "last": point}
    for step in sorted(by_step):
        active = [c for c in cells if step - c["last_step"] <= END_AFTER]
        clusters = _clusters(by_step[step])
        merged = [_merge_step(c) for c in clusters]
        candidates = []
        for ci, (cl, m) in enumerate(zip(clusters, merged, strict=True)):
            keys = {o["_key"] for o in cl}
            for wi, w in enumerate(active):
                dt = parse_valid_time(m["t"]) - parse_valid_time(w["last"]["t"])
                plat, plon = extrapolate(w["last"], max(dt, timedelta(0)))
                if not roughly_within(plat, plon, m["lat"], m["lon"], ASSOC_KM):
                    continue
                d = km(plat, plon, m["lat"], m["lon"])
                if d <= ASSOC_KM:
                    # A carried-over radar label ranks a candidate higher, but never stretches the
                    # distance limit (labels get reused for nearby new cells).
                    candidates.append((d - (LABEL_BONUS_KM if keys & w["keys"] else 0), ci, wi))
        taken_c: set[int] = set()
        taken_w: set[int] = set()
        for _, ci, wi in sorted(candidates):
            if ci in taken_c or wi in taken_w:
                continue
            taken_c.add(ci)
            taken_w.add(wi)
            w = active[wi]
            w["points"].append(merged[ci])
            w["obs"] += clusters[ci]
            w["keys"] |= {o["_key"] for o in clusters[ci]}
            w["last"], w["last_step"] = merged[ci], step
        for ci, cl in enumerate(clusters):
            if ci not in taken_c:
                cells.append(
                    {
                        "points": [merged[ci]],
                        "obs": list(cl),
                        "keys": {o["_key"] for o in cl},
                        "last": merged[ci],
                        "last_step": step,
                    }
                )

    def strength(w: dict) -> tuple:
        pts = w["points"]
        return (
            sum(p["tvs"] for p in pts),
            sum(p["meso"] >= STRONG_MESO_RANK for p in pts),
            len(pts),
        )

    out = []
    used_ids: set[str] = set()
    for w in sorted(cells, key=strength, reverse=True):
        obs = sorted(w["obs"], key=lambda o: o["_t"])
        track = w["points"]
        start, end = obs[0]["_t"], obs[-1]["_t"]
        significant = any(
            p["tvs"] or p["meso"] >= STRONG_MESO_RANK or p["max_hail_in"] >= 1 for p in track
        )
        if end - start < MIN_DURATION and not (significant and len(track) > 1):
            continue
        members = sorted(w["keys"])
        # After a split, two cells can claim one old id: the first (strongest) keeps it.
        cid = _cell_id(f"{obs[0]['_key']}|{iso(start)}", members, previous, used_ids)
        used_ids.add(cid)
        path_km = sum(
            km(a["lat"], a["lon"], b["lat"], b["lon"])
            for a, b in zip(track, track[1:], strict=False)
        )
        out.append(
            {
                "id": cid,
                "radars": sorted({o["radar"] for o in obs}),
                "members": members,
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


def member_index(cells: list[dict]) -> dict[str, str]:
    """For the next run's ``previous``: radar-track key -> cell id."""
    return {k: c["id"] for c in cells for k in c["members"]}
