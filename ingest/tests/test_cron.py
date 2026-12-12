from datetime import UTC, datetime

from stormchaser_ingest.cli import cron_slot


def test_cron_slot_floors_to_interval():
    t = datetime(2026, 12, 12, 16, 57, 41, tzinfo=UTC)
    assert cron_slot(t, 10) == datetime(2026, 12, 12, 16, 50, tzinfo=UTC)
    assert cron_slot(t, 15) == datetime(2026, 12, 12, 16, 45, tzinfo=UTC)


def test_run_keys_and_day_index():
    from stormchaser_ingest.cli import add_to_index, run_keys

    t1 = datetime(2013, 5, 20, 20, 0, tzinfo=UTC)
    t2 = datetime(2013, 5, 20, 20, 10, tzinfo=UTC)
    assert run_keys(t1) == (
        "runs/20130520/2000Z.json",
        "runs/20130520/2000Z.state.json",
        "index/20130520.json",
    )
    ev = [{"id": "E1", "score": 0.9, "status": "active"}]
    idx = add_to_index(None, t2, ev)
    idx = add_to_index(idx, t1, [])
    idx = add_to_index(idx, t2, ev)  # re-running a time replaces its entry
    assert [r["t"] for r in idx["runs"]] == ["2013-05-20T20:00:00Z", "2013-05-20T20:10:00Z"]
    assert idx["runs"][1]["events"] == [["E1", 0.9, "active"]]


def test_backfill_times_align_to_step():
    from stormchaser_ingest.cli import backfill_times

    ts = backfill_times(
        datetime(2021, 12, 10, 23, 7, tzinfo=UTC), datetime(2021, 12, 11, 0, 0, tzinfo=UTC), 10
    )
    assert [t.strftime("%H:%M") for t in ts] == [
        "23:00",
        "23:10",
        "23:20",
        "23:30",
        "23:40",
        "23:50",
        "00:00",
    ]
