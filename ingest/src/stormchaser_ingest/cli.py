"""One ingest run. Phase 0 (spike 0.6): pull warnings, publish them plus a status/health file.

Later phases add cells, events, ranking and snapshots here.
"""

import argparse
import os
import sys
import time
from datetime import UTC, datetime, timedelta

from .http import client
from .publish import Publisher
from .sources.warnings import fetch_warnings
from .timeutil import is_live, iso, parse_valid_time

DRIFT_LOG_KEY = "ops/cron-drift.json"
DRIFT_LOG_MAX = 1000


def cron_slot(now: datetime, interval_min: int) -> datetime:
    """The cron slot this run belongs to: ``now`` floored to the schedule interval."""
    floored = now.replace(second=0, microsecond=0)
    return floored - timedelta(minutes=floored.minute % interval_min)


def record_drift(pub: Publisher, started: datetime, interval_min: int) -> dict:
    """Spike 0.6: log how late each scheduled GitHub Actions run starts."""
    slot = cron_slot(started, interval_min)
    entry = {
        "slot": iso(slot),
        "started": iso(started),
        "drift_s": round((started - slot).total_seconds()),
    }
    log = pub.get_json(DRIFT_LOG_KEY) or []
    log = (log + [entry])[-DRIFT_LOG_MAX:]
    pub.put_json(DRIFT_LOG_KEY, log, cache_seconds=60)
    return entry


def run(valid_time: datetime) -> dict:
    pub = Publisher()
    started = datetime.now(UTC)
    health: list[dict] = []
    with client() as http:
        t0 = time.perf_counter()
        try:
            warnings = fetch_warnings(http, valid_time)
            health.append(
                {
                    "source": "warnings",
                    "ok": True,
                    "checked_at": iso(started),
                    "last_success": iso(started),
                    "message": f"{len(warnings)} warnings",
                }
            )
        except Exception as e:  # keep going: one bad source must not stop the run
            warnings = []
            health.append(
                {
                    "source": "warnings",
                    "ok": False,
                    "checked_at": iso(started),
                    "message": f"{type(e).__name__}: {e}"[:300],
                }
            )
        fetch_ms = round((time.perf_counter() - t0) * 1000)

    prefix = "live" if is_live(valid_time) else f"replay/{valid_time:%Y%m%dT%H%MZ}"
    payload = {"valid_time": iso(valid_time), "warnings": warnings}
    size = pub.put_json(f"{prefix}/warnings.json", payload)
    status = {
        "ok": all(h["ok"] for h in health),
        "run_started": iso(started),
        "valid_time": iso(valid_time),
        "trigger": os.environ.get("GITHUB_EVENT_NAME", "local"),
        "sources": health,
        "timings_ms": {"warnings": fetch_ms},
        "bytes_published": size,
        "target": pub.target,
    }
    if os.environ.get("GITHUB_EVENT_NAME") == "schedule":
        interval = int(os.environ.get("INGEST_CRON_INTERVAL_MIN", "10"))
        status["cron"] = record_drift(pub, started, interval)
    pub.put_json("status.json", status, cache_seconds=30)
    return status


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="stormchaser-ingest")
    ap.add_argument("--valid-time", help="ISO-8601 UTC time to ingest (default: now)")
    args = ap.parse_args(argv)
    status = run(parse_valid_time(args.valid_time))
    print(
        f"[{status['run_started']}] valid={status['valid_time']} ok={status['ok']} "
        f"{status['sources'][0].get('message')} -> {status['target']}"
    )
    return 0 if status["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
