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
    live = is_live(valid_time)
    prefix = "live" if live else f"replay/{valid_time:%Y%m%dT%H%MZ}"
    state = pub.get_json(f"{prefix}/state.json") or {}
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

    size = pub.put_json(
        f"{prefix}/warnings.json", {"valid_time": iso(valid_time), "warnings": warnings}
    )
    size += pub.put_json(
        f"{prefix}/events.json",
        {"valid_time": iso(valid_time), "events": events},
    )
    size += pub.put_json(
        f"{prefix}/state.json",
        {
            "valid_time": iso(valid_time),
            "cells": member_index(cells),
            "events": event_index(events),
        },
        cache_seconds=0,
    )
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
    pub.put_json("status.json" if live else f"{prefix}/status.json", status, cache_seconds=30)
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
