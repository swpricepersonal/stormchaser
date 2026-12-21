from stormchaser_ingest.cli import state_when_skipped


def test_skipped_run_keeps_storms_but_saves_tracker_and_lightning():
    old = {
        "valid_time": "2026-12-21T15:30:00Z",
        "cells": {"a": ["x"]},
        "events": {"e": ["a"]},
        "mrms": {"frame": "15:28", "tracks": []},
        "lightning": {"old": 1},
    }
    new_mrms = {"frame": "15:48", "frame_key": "k", "tracks": [{"id": "a"}]}
    out = state_when_skipped(old, new_mrms, {"old": 1, "new": 2})
    assert out["cells"] == old["cells"] and out["events"] == old["events"]
    assert out["valid_time"] == old["valid_time"]
    assert out["mrms"] == new_mrms
    assert out["lightning"] == {"old": 1, "new": 2}
    assert old["mrms"]["frame"] == "15:28"  # the previous state is not changed in place
