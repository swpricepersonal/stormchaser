from datetime import UTC, datetime

from stormchaser_ingest.cli import FAIL_AFTER_RUNS, exit_code, failure_streaks, still_valid


def _sources(**ok):
    return [{"source": name, "ok": v} for name, v in ok.items()]


def test_failure_streaks_count_consecutive_failures():
    streaks = failure_streaks(None, _sources(warnings=False, reports=True))
    assert streaks == {"warnings": 1, "reports": 0}
    streaks = failure_streaks(streaks, _sources(warnings=False, reports=True))
    assert streaks == {"warnings": 2, "reports": 0}
    # one good run resets the count
    assert failure_streaks(streaks, _sources(warnings=True, reports=True))["warnings"] == 0


def test_live_run_fails_only_after_repeated_failures():
    one_blip = {"ok": False, "failure_streaks": {"warnings": 1, "reports": 0}}
    assert exit_code(one_blip) == 0
    outage = {"ok": False, "failure_streaks": {"warnings": FAIL_AFTER_RUNS, "reports": 0}}
    assert exit_code(outage) == 1
    assert exit_code({"ok": True, "failure_streaks": {"warnings": 0}}) == 0


def test_replay_run_fails_on_any_failed_source():
    assert exit_code({"ok": False}) == 1
    assert exit_code({"ok": True}) == 0


def test_still_valid_drops_expired_warnings():
    t = datetime(2026, 12, 18, 12, 0, tzinfo=UTC)
    warnings = [
        {"id": "a", "expires": "2026-12-18T06:15:00-06:00"},  # 12:15Z: still valid
        {"id": "b", "expires": "2026-12-18T11:55:00Z"},  # expired
        {"id": "c", "expires": None},
    ]
    assert [w["id"] for w in still_valid(warnings, t)] == ["a", "c"]
