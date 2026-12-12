from datetime import UTC, datetime


def parse_valid_time(s: str | None) -> datetime:
    """Parse an ISO-8601 time (``2013-05-20T20:00Z``); ``None`` means now. Always returns UTC."""
    if not s:
        return datetime.now(UTC).replace(microsecond=0)
    dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def iso(dt: datetime) -> str:
    return dt.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def is_live(dt: datetime, tolerance_s: int = 1800) -> bool:
    """True when ``dt`` is close enough to now that live endpoints apply."""
    return abs((datetime.now(UTC) - dt).total_seconds()) <= tolerance_s
