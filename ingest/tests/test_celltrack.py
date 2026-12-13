from datetime import UTC, datetime, timedelta

import numpy as np

from stormchaser_ingest import celltrack

T0 = datetime(2024, 5, 7, 3, 0, tzinfo=UTC)
LAT0, LON0, STEP = 40.0, -100.0, 0.01


def blob(grid: np.ndarray, row: int, col: int, radius: int, peak: float) -> None:
    """A round storm: reflectivity falls off from ``peak`` at the centre to ~40 dBZ at the edge."""
    rr, cc = np.ogrid[: grid.shape[0], : grid.shape[1]]
    d = np.sqrt((rr - row) ** 2 + (cc - col) ** 2) / radius
    grid[:] = np.maximum(grid, np.where(d <= 1.2, peak - (peak - 40) * d, 0))


def frame(*storms: tuple[int, int, int, float]) -> list[dict]:
    g = np.zeros((200, 300), np.float32)
    for s in storms:
        blob(g, *s)
    return celltrack.detect(g, LAT0, LON0, STEP)


def test_detect_one_storm_position_and_area():
    [d] = frame((100, 150, 10, 60))
    assert abs(d["lat"] - (LAT0 - 1.0)) < 0.01
    assert abs(d["lon"] - (LON0 + 1.5)) < 0.01
    assert d["max_dbz"] >= 59
    assert d["area_km2"] > 100


def test_detect_splits_two_cores_sharing_one_area():
    # Two strong cores whose 45 and 50 dBZ areas join: still two cells.
    dets = frame((100, 140, 12, 65), (100, 162, 12, 65))
    assert len(dets) == 2
    assert {round(d["lon"] - LON0, 1) for d in dets} == {1.4, 1.6}


def test_detect_drops_specks():
    g = np.zeros((50, 50), np.float32)
    g[10:12, 10:12] = 60  # 4 grid cells
    assert celltrack.detect(g, LAT0, LON0, STEP) == []


def run_frames(positions: list[list[tuple[int, int]]]) -> list[dict]:
    """Storms at the given (row, col) per frame, 4 minutes apart. Returns the tracks."""
    tracks: list[dict] = []
    prev: dict = {}
    for i, storms in enumerate(positions):
        dets = frame(*[(r, c, 8, 60) for r, c in storms])
        tracks, prev = celltrack.advance(tracks, dets, T0 + i * celltrack.FRAME_STEP, prev)
    return tracks


def test_moving_storm_keeps_its_id():
    # ~3 km per frame eastward (0.75 km/min): one track all along.
    tracks = run_frames([[(100, 50 + 3 * i)] for i in range(10)])
    assert len(tracks) == 1
    assert len(tracks[0]["pts"]) == 10
    assert tracks[0]["u"] > 0.5 and abs(tracks[0]["v"]) < 0.1


def test_two_storms_keep_separate_ids():
    tracks = run_frames([[(60, 50 + 3 * i), (140, 50 + 3 * i)] for i in range(6)])
    assert len(tracks) == 2
    assert all(len(t["pts"]) == 6 for t in tracks)
    lats = sorted(t["pts"][-1]["lat"] for t in tracks)
    assert lats[1] - lats[0] > 0.5


def test_radar_label_bridges_a_jump():
    # The centroid jumps 20 km (beyond the search radius); a shared radar label still links it.
    tracks, prev = [], {}
    d1 = frame((100, 50, 8, 60))
    d1[0]["labels"] = {"KTLX:R9"}
    tracks, prev = celltrack.advance(tracks, d1, T0, prev)
    d2 = frame((100, 72, 8, 60))
    d2[0]["labels"] = {"KTLX:R9"}
    tracks, prev = celltrack.advance(tracks, d2, T0 + celltrack.FRAME_STEP, {})
    assert len(tracks) == 1 and len(tracks[0]["pts"]) == 2

    # Without the label it is a new cell.
    tracks, prev = [], {}
    tracks, prev = celltrack.advance(tracks, frame((100, 50, 8, 60)), T0, prev)
    tracks, prev = celltrack.advance(tracks, frame((100, 72, 8, 60)), T0 + celltrack.FRAME_STEP, {})
    assert len(tracks) == 2


def test_label_detections_picks_nearest_cell():
    dets = frame((100, 50, 8, 60), (100, 120, 8, 60))
    obs = [
        {
            "radar": "KTLX",
            "storm_id": "A1",
            "_t": T0,
            "lat": dets[1]["lat"] + 0.02,
            "lon": dets[1]["lon"],
            "range_nm": 50,
        }
    ]
    celltrack.label_detections(dets, obs, T0)
    assert "labels" not in dets[0]
    assert dets[1]["labels"] == {"KTLX:A1"}


def test_ended_weak_tracks_are_dropped():
    tracks, prev = [], {}
    g = np.zeros((200, 300), np.float32)
    blob(g, 100, 100, 8, 48)  # never reaches 50 dBZ
    tracks, prev = celltrack.advance(tracks, celltrack.detect(g, LAT0, LON0, STEP), T0, prev)
    assert len(tracks) == 1
    later = T0 + celltrack.END_AFTER + timedelta(minutes=4)
    tracks, prev = celltrack.advance(tracks, [], later, prev)
    assert tracks == []


def test_frame_slots_resume_and_restart():
    vt = datetime(2024, 5, 7, 3, 20, tzinfo=UTC)
    slots, restart = celltrack.frame_slots(datetime(2024, 5, 7, 3, 8, tzinfo=UTC), vt)
    assert not restart
    assert [s.strftime("%H:%M") for s in slots] == ["03:12", "03:16", "03:20"]
    slots, restart = celltrack.frame_slots(None, vt)
    assert restart and slots[0] == vt - celltrack.BOOTSTRAP and slots[-1] == vt
    _, restart = celltrack.frame_slots(vt - timedelta(hours=1), vt)
    assert restart


def test_to_cells_shape_and_annotation():
    tracks = run_frames([[(100, 50 + 3 * i)] for i in range(5)])
    pt = tracks[0]["pts"][2]
    obs = [
        {
            "radar": "KTLX",
            "storm_id": "A1",
            "time": pt["t"],
            "lat": pt["lat"],
            "lon": pt["lon"],
            "range_nm": 40,
            "max_dbz": 62,
            "echo_top_kft": 45,
            "vil": 60,
            "max_hail_in": 1.75,
            "posh": 80,
            "meso": "6",
            "tvs": "TVS",
        }
    ]
    [cell] = celltrack.to_cells(tracks, obs)
    assert cell["id"].startswith("M")
    assert cell["radars"] == ["KTLX"]
    s = cell["summary"]
    assert s["duration_min"] == 16 and s["tvs_steps"] >= 1 and s["max_hail_in"] == 1.75
    p = cell["track"][-1]
    # Moving east: motion comes from the west.
    assert p["motion_kt"] > 0 and 250 < p["motion_from_deg"] < 290
