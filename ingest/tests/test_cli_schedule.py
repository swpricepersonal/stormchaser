from stormchaser_ingest.cli import is_scheduled_run


def test_scheduled_run_detection(monkeypatch):
    monkeypatch.delenv("GITHUB_EVENT_NAME", raising=False)
    monkeypatch.delenv("INGEST_SCHEDULED", raising=False)
    assert not is_scheduled_run()
    monkeypatch.setenv("GITHUB_EVENT_NAME", "workflow_dispatch")
    monkeypatch.setenv("INGEST_SCHEDULED", "true")
    assert is_scheduled_run()
    monkeypatch.setenv("INGEST_SCHEDULED", "false")
    assert not is_scheduled_run()
    monkeypatch.setenv("GITHUB_EVENT_NAME", "schedule")
    assert is_scheduled_run()
