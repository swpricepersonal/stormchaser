from datetime import UTC, datetime

from stormchaser_ingest.cli import cron_slot


def test_cron_slot_floors_to_interval():
    t = datetime(2026, 12, 12, 16, 57, 41, tzinfo=UTC)
    assert cron_slot(t, 10) == datetime(2026, 12, 12, 16, 50, tzinfo=UTC)
    assert cron_slot(t, 15) == datetime(2026, 12, 12, 16, 45, tzinfo=UTC)
