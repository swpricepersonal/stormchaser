from datetime import UTC, datetime

from stormchaser_ingest.timeutil import is_live, iso, parse_valid_time


def test_parse_z_suffix():
    assert parse_valid_time("2013-05-20T20:00Z") == datetime(2013, 5, 20, 20, 0, tzinfo=UTC)


def test_naive_is_utc():
    assert parse_valid_time("2013-05-20T20:00").tzinfo == UTC


def test_archived_time_is_not_live():
    assert not is_live(parse_valid_time("2013-05-20T20:00Z"))


def test_now_is_live():
    assert is_live(parse_valid_time(None))


def test_iso_roundtrip():
    assert iso(parse_valid_time("2013-05-20T20:03:59Z")) == "2013-05-20T20:03:59Z"
