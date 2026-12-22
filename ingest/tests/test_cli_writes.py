"""A failed R2 write must not stop the writes after it (state and status above all)."""

from datetime import UTC, datetime

import pytest

from stormchaser_ingest import cli

LIGHTNING = "live/lightning.json"


class FakePublisher:
    target = "fake"

    def __init__(self, files: dict, bad: set[str]) -> None:
        self.files = files
        self.bad = bad

    def get_json(self, key):
        return self.files.get(key)

    def put_json(self, key, obj, *, cache_seconds=60):
        if any(b in key for b in self.bad):
            raise RuntimeError("InternalError at https://acct123.r2.example")
        self.files[key] = obj
        return 1

    def put_bytes(self, key, body, content_type, *, cache_seconds):
        return self.put_json(key, body)


@pytest.fixture
def ingest(monkeypatch):
    """Run one live ingest with stubbed sources; ``bad`` names the keys that fail to write."""
    files: dict = {}
    monkeypatch.setenv("R2_ACCOUNT_ID", "acct123")
    monkeypatch.setenv("INGEST_SCHEDULED", "true")
    monkeypatch.setattr(cli, "is_live", lambda t: True)
    for name in ("fetch_warnings", "fetch_reports", "fetch_cells"):
        monkeypatch.setattr(cli, name, lambda *a, **k: [])
    monkeypatch.setattr(cli, "fetch_virginia", lambda http: [{"id": "cam"}])
    monkeypatch.setattr(cli, "fetch_lightning", lambda *a: {})
    monkeypatch.setattr(
        cli.celltrack,
        "run_tracker",
        lambda *a: {"frames": 1, "tracks": [], "restarted": False, "frame": "f", "frame_key": "k"},
    )
    monkeypatch.setattr(cli, "build_swaths", lambda *a: ({"e": {}}, {"swaths/a.png": b"png"}))
    monkeypatch.setattr(
        cli,
        "build_wind",
        lambda *a: ({"cycle": "2026-12-22T00:00:00Z", "forecast_hour": 4}, {"wind/a.png": b"png"}),
    )

    def run(*bad: str) -> dict:
        monkeypatch.setattr(cli, "Publisher", lambda: FakePublisher(files, set(bad)))
        return cli.run(datetime(2026, 12, 22, 4, 20, tzinfo=UTC))

    run.files = files
    return run


def failed(status):
    return {s["source"] for s in status["sources"] if not s["ok"]}


def test_all_writes_ok(ingest):
    status = ingest()
    assert status["ok"] and cli.exit_code(status) == 0
    live = {k for k in ingest.files if k.startswith("live/")}
    assert live == {
        f"live/{n}.json" for n in ("warnings", "events", "lightning", "swaths", "state")
    }
    assert {"cameras/va.json", "status.json", "ops/cron-drift.json"} <= ingest.files.keys()
    assert "cron" in status


def test_failed_lightning_write_keeps_the_rest_and_fails_on_the_third_run(ingest):
    codes = []
    for _ in range(cli.FAIL_AFTER_RUNS):
        ingest.files.pop("live/state.json", None)
        status = ingest(LIGHTNING)
        assert failed(status) == {"save_lightning"}
        assert "live/state.json" in ingest.files and "live/swaths.json" in ingest.files
        assert ingest.files["status.json"] == status
        codes.append(cli.exit_code(status))
    assert codes == [0, 0, 1]
    assert cli.exit_code(ingest()) == 0  # one good write clears the count
    assert cli.exit_code(ingest(LIGHTNING)) == 0


def test_failed_required_write_still_saves_state_and_status_but_fails_at_once(ingest):
    status = ingest("live/events.json")
    assert failed(status) == {"save_events"}
    assert "live/state.json" in ingest.files and "status.json" in ingest.files
    assert cli.exit_code(status) == 1


def test_run_with_missing_files_is_not_indexed(ingest):
    status = ingest("0420Z.state.json")
    assert "index/20261222.json" not in ingest.files
    assert "live/state.json" in ingest.files
    assert cli.exit_code(status) == 1


def test_json_is_not_published_without_its_images(ingest):
    assert failed(ingest(".png")) == {"save_swaths", "save_wind"}
    assert "live/swaths.json" not in ingest.files
    assert not [k for k in ingest.files if k.startswith("wind/")]


def test_cron_log_failure_does_not_stop_the_status(ingest):
    status = ingest("ops/cron-drift.json")
    assert failed(status) == {"save_cron_log"}
    assert ingest.files["status.json"] == status


def test_skipped_run_with_failed_state_still_writes_status(ingest, monkeypatch):
    def down(*a, **k):
        raise RuntimeError("IEM is down")

    monkeypatch.setattr(cli, "fetch_cells", down)
    status = ingest("live/state.json")
    assert failed(status) == {"radar_cells", "save_state"}
    assert ingest.files["status.json"] == status
    assert cli.exit_code(status) == 1


def test_public_status_does_not_name_the_r2_account(ingest):
    assert "acct123" not in str(ingest(LIGHTNING))
