"""One ingest run: warnings, reports and radar cells -> tracked cells -> ranked events.

Publishes (under ``live/`` or ``replay/<time>/``): ``warnings.json``, ``events.json`` and a
``state.json`` that carries cell and event ids over to the next run, plus ``status.json``
(per-source health) and, for scheduled runs, the cron drift log.
"""

import argparse
import json
import os
import sys
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from .events import build_events, event_index
from .http import client
from .publish import Publisher
from .sources.cells import fetch_cells
from .sources.reports import fetch_reports
from .sources.warnings import fetch_warnings
from .timeutil import is_live, iso, parse_valid_time
from .tracking import member_index, track_cells

FEATURED = Path(__file__).resolve().parents[3] / "data" / "featured.json"
# Cells are tracked over this much history each run (ids carry over via state.json).
CELL_WINDOW = timedelta(minutes=90)
REPORT_WINDOW = timedelta(hours=6)
# A run's state seeds the next one if it is at most this much older (replay backfills).
STATE_MAX_AGE = timedelta(minutes=30)
INDEX_MAX_RUNS = 24 * 60  # one per minute at most


def run_keys(valid_time: datetime) -> tuple[str, str, str]:
    """R2 keys for one run: events, state, and the day index it is listed in."""
    day, hhmm = f"{valid_time:%Y%m%d}", f"{valid_time:%H%M}"
    return f"runs/{day}/{hhmm}Z.json", f"runs/{day}/{hhmm}Z.state.json", f"index/{day}.json"


def add_to_index(index: dict | None, valid_time: datetime, events: list[dict]) -> dict:
    """Day index: one entry per run, sorted, with each event's score for history charts."""
    runs = [r for r in (index or {}).get("runs", []) if r["t"] != iso(valid_time)]
    runs.append(
        {
            "t": iso(valid_time),
            "key": run_keys(valid_time)[0],
            "events": [[e["id"], e["score"], e["status"]] for e in events],
        }
    )
    runs.sort(key=lambda r: r["t"])
    return {"runs": runs[-INDEX_MAX_RUNS:]}


def previous_state(pub: Publisher, valid_time: datetime, live: bool) -> dict:
    if live:
        return pub.get_json("live/state.json") or {}
    # Replay/backfill: the latest earlier run of the same day, if recent enough.
    index = pub.get_json(run_keys(valid_time)[2]) or {}
    earlier = [r for r in index.get("runs", []) if r["t"] < iso(valid_time)]
    if not earlier or valid_time - parse_valid_time(earlier[-1]["t"]) > STATE_MAX_AGE:
        return {}
    return pub.get_json(earlier[-1]["key"].replace(".json", ".state.json")) or {}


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


class _Health:
    """Runs each source, recording success, a short message and timing for status.json."""

    def __init__(self, started: datetime) -> None:
        self.started = started
        self.sources: list[dict] = []
        self.timings: dict[str, int] = {}

    def run(self, name: str, fn: Callable[[], Any], describe: Callable[[Any], str], default: Any):
        t0 = time.perf_counter()
        try:
            out = fn()
            self.sources.append(
                {
                    "source": name,
                    "ok": True,
                    "checked_at": iso(self.started),
                    "last_success": iso(self.started),
                    "message": describe(out),
                }
            )
        except Exception as e:  # keep going: one bad source must not stop the run
            out = default
            self.sources.append(
                {
                    "source": name,
                    "ok": False,
                    "checked_at": iso(self.started),
                    "message": f"{type(e).__name__}: {e}"[:300],
                }
            )
        self.timings[name] = round((time.perf_counter() - t0) * 1000)
        return out


def load_featured() -> list[dict]:
    try:
        return json.loads(FEATURED.read_text()).get("events", [])
    except (OSError, ValueError):
        return []


def run(valid_time: datetime) -> dict:
    pub = Publisher()
    started = datetime.now(UTC)
    valid_time = valid_time.replace(second=0, microsecond=0)
    live = is_live(valid_time)
    state = previous_state(pub, valid_time, live)
    h = _Health(started)

    with client() as http:
        warnings = h.run(
            "warnings",
            lambda: fetch_warnings(http, valid_time),
            lambda w: f"{len(w)} warnings",
            [],
        )
        reports = h.run(
            "reports",
            lambda: fetch_reports(http, valid_time - REPORT_WINDOW, valid_time),
            lambda r: f"{len(r)} reports",
            [],
        )
        observations = h.run(
            "radar_cells",
            lambda: fetch_cells(http, valid_time - CELL_WINDOW, valid_time),
            lambda o: f"{len(o)} cell observations",
            [],
        )

    t0 = time.perf_counter()
    cells = track_cells(observations, previous=state.get("cells", {}))
    events = build_events(
        cells,
        warnings,
        reports,
        valid_time,
        featured=load_featured(),
        previous_ids=state.get("events", {}),
    )
    h.timings["tracking"] = round((time.perf_counter() - t0) * 1000)

    events_payload = {"valid_time": iso(valid_time), "events": events}
    new_state = {
        "valid_time": iso(valid_time),
        "cells": member_index(cells),
        "events": event_index(events),
    }
    events_key, state_key, index_key = run_keys(valid_time)
    size = pub.put_json(events_key, events_payload, cache_seconds=86400)
    size += pub.put_json(state_key, new_state, cache_seconds=0)
    index = add_to_index(pub.get_json(index_key), valid_time, events)
    size += pub.put_json(index_key, index, cache_seconds=60)
    if live:
        size += pub.put_json(
            "live/warnings.json", {"valid_time": iso(valid_time), "warnings": warnings}
        )
        size += pub.put_json("live/events.json", events_payload)
        size += pub.put_json("live/state.json", new_state, cache_seconds=0)
    status = {
        "ok": all(s["ok"] for s in h.sources),
        "run_started": iso(started),
        "valid_time": iso(valid_time),
        "trigger": os.environ.get("GITHUB_EVENT_NAME", "local"),
        "sources": h.sources,
        "counts": {"cells": len(cells), "events": len(events)},
        "timings_ms": h.timings,
        "bytes_published": size,
        "target": pub.target,
    }
    if os.environ.get("GITHUB_EVENT_NAME") == "schedule":
        interval = int(os.environ.get("INGEST_CRON_INTERVAL_MIN", "10"))
        status["cron"] = record_drift(pub, started, interval)
    if live:
        pub.put_json("status.json", status, cache_seconds=30)
    return status


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="stormchaser-ingest")
    ap.add_argument("--valid-time", help="ISO-8601 UTC time to ingest (default: now)")
    args = ap.parse_args(argv)
    status = run(parse_valid_time(args.valid_time))
    msgs = "; ".join(f"{x['source']}: {x['message']}" for x in status["sources"])
    print(
        f"[{status['run_started']}] valid={status['valid_time']} ok={status['ok']} "
        f"{status['counts']['events']} events, {status['counts']['cells']} cells ({msgs}) "
        f"in {status['timings_ms']} -> {status['target']}"
    )
    return 0 if status["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
