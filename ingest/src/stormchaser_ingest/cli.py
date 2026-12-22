"""One ingest run: warnings, reports and radar cells -> tracked cells -> ranked events.

Cells come from our own tracker on the MRMS reflectivity mosaic (``celltrack.py``) from October
2020 on, annotated with the radars' storm attributes; before that, or when MRMS is unavailable,
from stitching the radars' own storm tracks (``tracking.py``).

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

from . import celltrack
from .events import build_events, event_index
from .http import client
from .publish import Publisher
from .sources.cameras import fetch_virginia
from .sources.cells import fetch_cells
from .sources.lightning import (
    FlashIndex,
    NoLightningData,
    annotate_flash_rates,
    bin_start,
    fetch_lightning,
    merge_grids,
)
from .sources.mrms import MRMS_START, build_swaths
from .sources.reports import fetch_reports
from .sources.warnings import fetch_warnings
from .sources.wind import GFS_START, build_wind, wind_keys
from .timeutil import is_live, iso, parse_valid_time
from .tracking import member_index, track_cells

FEATURED = Path(__file__).resolve().parents[3] / "data" / "featured.json"
# Cells are tracked over this much history each run (ids carry over via state.json).
CELL_WINDOW = timedelta(minutes=90)
REPORT_WINDOW = timedelta(hours=6)
LIGHTNING_WINDOW = timedelta(minutes=10)
# A run's state seeds the next one if it is at most this much older (replay backfills).
STATE_MAX_AGE = timedelta(minutes=30)
INDEX_MAX_RUNS = 24 * 60  # one per minute at most
# A live run fails (exit 1, so GitHub emails) only once a source has failed this many runs in
# a row: upstreams (api.weather.gov at 00Z/12Z, late MRMS files) blip for a run now and then.
# Failed writes of optional files count the same way (see _Writes).
FAIL_AFTER_RUNS = 3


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


def state_when_skipped(state: dict, mrms_state: dict | None, flash_grid: Any) -> dict:
    """State to save when a run is skipped for lack of radar cells.

    The storm list stays as it was, but the MRMS tracker and the lightning grid keep moving:
    otherwise a radar-cell outage longer than ``celltrack.RESTART_AFTER`` restarts tracking
    every run, and every storm comes back with a new id and a short history.
    """
    return {**state, "mrms": mrms_state, "lightning": flash_grid}


def previous_state(pub: Publisher, valid_time: datetime, live: bool) -> dict:
    if live:
        return pub.get_json("live/state.json") or {}
    # Replay/backfill: the latest earlier run (same day, or the day before across midnight),
    # if recent enough.
    for day in (valid_time, valid_time - STATE_MAX_AGE):
        index = pub.get_json(run_keys(day)[2]) or {}
        earlier = [r for r in index.get("runs", []) if r["t"] < iso(valid_time)]
        if earlier:
            if valid_time - parse_valid_time(earlier[-1]["t"]) > STATE_MAX_AGE:
                return {}
            return pub.get_json(earlier[-1]["key"].replace(".json", ".state.json")) or {}
    return {}


CASES = Path(__file__).resolve().parents[3] / "data" / "cases.json"


def backfill_times(start: datetime, end: datetime, step_min: int) -> list[datetime]:
    """Run times from start to end inclusive, on step_min boundaries."""
    t = start.replace(second=0, microsecond=0)
    t -= timedelta(minutes=t.minute % step_min)
    out = []
    while t <= end:
        out.append(t)
        t += timedelta(minutes=step_min)
    return out


DRIFT_LOG_KEY = "ops/cron-drift.json"
DRIFT_LOG_MAX = 1000


def is_scheduled_run() -> bool:
    """A timed run: GitHub's schedule, or a dispatch from the Worker cron (INGEST_SCHEDULED)."""
    return (
        os.environ.get("GITHUB_EVENT_NAME") == "schedule"
        or os.environ.get("INGEST_SCHEDULED", "").lower() == "true"
    )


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


class _Writes:
    """Publishes files so that one failed write does not stop the ones after it.

    A failure is recorded as a failed source (``save_...``) in status.json. Optional files
    follow the ``FAIL_AFTER_RUNS`` rule like any source; a failed ``required`` write fails the
    run at once, but only after the rest (the state and status above all) has been tried.
    """

    def __init__(self, health: _Health) -> None:
        self.health = health
        self.size = 0
        self.required_failed = False

    def run(self, name: str, *steps: Callable[[], int], required: bool = False) -> bool:
        """Do the steps in order, stopping at the first that fails."""
        try:
            for step in steps:
                self.size += step()
            return True
        except Exception as e:
            message = f"{type(e).__name__}: {e}"
            # status.json is public, and connection errors quote the R2 endpoint.
            if account := os.environ.get("R2_ACCOUNT_ID"):
                message = message.replace(account, "***")
            self.health.sources.append(
                {
                    "source": name,
                    "ok": False,
                    "checked_at": iso(self.health.started),
                    "message": message[:300],
                }
            )
            self.required_failed = self.required_failed or required
            return False


def failure_streaks(previous: dict | None, sources: list[dict]) -> dict[str, int]:
    """Consecutive failed runs per source, carried over from the previous status.json."""
    previous = previous or {}
    return {s["source"]: 0 if s["ok"] else previous.get(s["source"], 0) + 1 for s in sources}


def still_valid(warnings: list[dict], valid_time: datetime) -> list[dict]:
    """Warnings that have not expired by valid_time (no expiry: kept)."""
    return [
        w for w in warnings if not w.get("expires") or parse_valid_time(w["expires"]) > valid_time
    ]


def exit_code(status: dict) -> int:
    if status.get("required_write_failed"):
        return 1
    streaks = status.get("failure_streaks")
    if streaks is None:  # replay / manual runs: any failed source fails the run
        return 0 if status["ok"] else 1
    return 1 if any(n >= FAIL_AFTER_RUNS for n in streaks.values()) else 0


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
    previous_streaks = (pub.get_json("status.json") or {}).get("failure_streaks") if live else None
    h = _Health(started)
    w = _Writes(h)

    def log_drift() -> dict:
        """The status.json entry for a scheduled run's start delay (empty if not scheduled)."""
        if not is_scheduled_run():
            return {}
        interval = int(os.environ.get("INGEST_CRON_INTERVAL_MIN", "10"))
        entry: dict = {}

        def save() -> int:
            entry["cron"] = record_drift(pub, started, interval)
            return 0

        w.run("save_cron_log", save)
        return entry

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
        lightning_note = {"note": ""}

        def lightning() -> dict:
            try:
                start = bin_start(valid_time - LIGHTNING_WINDOW)
                return fetch_lightning(http, start, valid_time)
            except NoLightningData as e:  # not an error: GLM starts in 2017
                lightning_note["note"] = str(e)
                return {}

        new_flashes = h.run(
            "lightning",
            lightning,
            lambda g: (
                lightning_note["note"] or f"{sum(c[2] for b in g.values() for c in b):.0f} flashes"
            ),
            {},
        )
        observations = h.run(
            "radar_cells",
            lambda: fetch_cells(http, valid_time - CELL_WINDOW, valid_time),
            lambda o: f"{len(o)} cell observations",
            [],
        )
        # Highway cameras only matter now (webcams show the current view), so live runs only.
        va_cameras = (
            h.run(
                "cameras_va",
                lambda: fetch_virginia(http),
                lambda c: f"{len(c)} Virginia highway cameras",
                [],
            )
            if live
            else []
        )

    warnings_health = next(x for x in h.sources if x["source"] == "warnings")
    if live and not warnings_health["ok"]:
        # A blip at api.weather.gov must not wipe every warning (and the events built on them)
        # off the live map: keep the last run's warnings that have not expired yet.
        kept = still_valid(
            (pub.get_json("live/warnings.json") or {}).get("warnings", []), valid_time
        )
        warnings = kept
        warnings_health["message"] += f"; kept {len(kept)} warnings from the previous run"

    tracker_note = {"note": ""}

    def mrms_tracker() -> dict | None:
        if valid_time < MRMS_START:  # not an error: the AWS archive starts in October 2020
            tracker_note["note"] = "MRMS starts in October 2020: radar storm tracks used"
            return None
        with client() as http:
            return celltrack.run_tracker(http, state.get("mrms"), valid_time, observations)

    tracker = h.run(
        "mrms_tracker",
        mrms_tracker,
        lambda r: (
            tracker_note["note"]
            or (
                f"{r['frames']} frames, {len(r['tracks'])} tracks"
                + (" (restarted)" if r["restarted"] else "")
            )
        ),
        None,
    )

    t0 = time.perf_counter()
    if tracker:
        cells = celltrack.to_cells(tracker["tracks"], observations)
        mrms_state = {k: tracker[k] for k in ("frame", "frame_key", "tracks")}
    else:
        cells = track_cells(observations, previous=state.get("cells", {}))
        # Keep the tracker's last state: a short outage resumes with the same ids.
        mrms_state = state.get("mrms")
    flash_grid = merge_grids(
        state.get("lightning"), new_flashes, keep_after=valid_time - CELL_WINDOW - LIGHTNING_WINDOW
    )
    if flash_grid:
        annotate_flash_rates(cells, FlashIndex(flash_grid))
    events = build_events(
        cells,
        warnings,
        reports,
        valid_time,
        featured=load_featured(),
        previous_ids=state.get("events", {}),
    )
    h.timings["tracking"] = round((time.perf_counter() - t0) * 1000)

    day, hhmm = f"{valid_time:%Y%m%d}", f"{valid_time:%H%M}"
    swath_note = {"note": ""}

    def swaths() -> tuple[dict, dict[str, bytes]]:
        if valid_time < MRMS_START:  # not an error: the AWS archive starts in October 2020
            swath_note["note"] = "MRMS swaths start in October 2020"
            return {}, {}
        with client() as http:
            return build_swaths(http, valid_time, events, f"swaths/{day}/{hhmm}Z")

    swath_index, swath_images = h.run(
        "mrms_swaths",
        swaths,
        lambda r: swath_note["note"] or f"{len(r[0])} events, {len(r[1])} images",
        ({}, {}),
    )

    # Wind textures: once per valid hour (the first run of the hour makes them).
    wind_hour = valid_time.replace(minute=0)
    wind_note = {"note": ""}

    def wind() -> tuple[dict, dict[str, bytes]]:
        if wind_hour < GFS_START:  # not an error: the AWS archive starts in 2021
            wind_note["note"] = "GFS wind starts in 2021"
            return {}, {}
        if pub.get_json(wind_keys(wind_hour)[1]):
            wind_note["note"] = f"{wind_hour:%H}Z already published"
            return {}, {}
        with client() as http:
            return build_wind(http, wind_hour)

    wind_meta, wind_images = h.run(
        "gfs_wind",
        wind,
        lambda r: (
            wind_note["note"]
            or f"{r[0]['cycle'][11:13]}Z cycle f{r[0]['forecast_hour']:03d}, {len(r[1])} levels"
        ),
        ({}, {}),
    )

    events_payload = {"valid_time": iso(valid_time), "events": events}
    new_state = {
        "valid_time": iso(valid_time),
        "cells": member_index(cells),
        "mrms": mrms_state,
        "events": event_index(events),
        "lightning": flash_grid,
    }
    events_key, state_key, index_key = run_keys(valid_time)
    cells_ok = next(x["ok"] for x in h.sources if x["source"] == "radar_cells")
    if not cells_ok:
        # Without radar cells every storm would vanish (and lose its id next run). Keep the
        # last good output instead: replay shows the previous run, live keeps its last list.
        if live:
            skipped_state = state_when_skipped(state, mrms_state, flash_grid)
            w.run(
                "save_state",
                lambda: pub.put_json("live/state.json", skipped_state, cache_seconds=0),
                required=True,
            )
        cron = log_drift()
        status = {
            "ok": False,
            "run_started": iso(started),
            "valid_time": iso(valid_time),
            "trigger": os.environ.get("GITHUB_EVENT_NAME", "local"),
            "sources": h.sources,
            "counts": {"cells": 0, "events": 0},
            "timings_ms": h.timings,
            "bytes_published": 0,
            "target": pub.target,
            "skipped": "radar cells unavailable; previous output kept",
            "required_write_failed": w.required_failed,
            **cron,
        }
        if live:
            status["failure_streaks"] = failure_streaks(previous_streaks, h.sources)
            pub.put_json("status.json", status, cache_seconds=30)
        return status

    lightning_payload = {"valid_time": iso(valid_time), "bins": new_flashes}
    swaths_payload = {"valid_time": iso(valid_time), "events": swath_index}
    put = pub.put_json

    def png_steps(images: dict[str, bytes]) -> list[Callable[[], int]]:
        return [
            lambda key=key, png=png: pub.put_bytes(key, png, "image/png", cache_seconds=86400)
            for key, png in images.items()
        ]

    def save_index() -> int:
        index = add_to_index(pub.get_json(index_key), valid_time, events)
        return put(index_key, index, cache_seconds=60)

    # What the next run and the map depend on goes first. The index comes last in its group, so
    # it never lists a run whose files are missing.
    w.run(
        "save_run",
        lambda: put(events_key, events_payload, cache_seconds=86400),
        lambda: put(state_key, new_state, cache_seconds=0),
        save_index,
        required=True,
    )
    if live:
        live_warnings = {"valid_time": iso(valid_time), "warnings": warnings}
        w.run("save_warnings", lambda: put("live/warnings.json", live_warnings), required=True)
        w.run("save_events", lambda: put("live/events.json", events_payload), required=True)
        w.run(
            "save_state",
            lambda: put("live/state.json", new_state, cache_seconds=0),
            required=True,
        )

    # Extras: the storms are fine without them.
    lightning_key = events_key.replace(".json", ".lightning.json")
    w.run(
        "save_lightning_archive",
        lambda: put(lightning_key, lightning_payload, cache_seconds=86400),
    )
    if live:
        w.run("save_lightning", lambda: put("live/lightning.json", lightning_payload))
    # Images before the JSON that points at them, so a reader never sees it without its PNGs.
    swath_steps = png_steps(swath_images)
    swaths_key = events_key.replace(".json", ".swaths.json")
    swath_steps.append(lambda: put(swaths_key, swaths_payload, cache_seconds=86400))
    if live:
        swath_steps.append(lambda: put("live/swaths.json", swaths_payload))
    w.run("save_swaths", *swath_steps)
    if wind_meta:
        w.run(
            "save_wind",
            *png_steps(wind_images),
            lambda: put(wind_keys(wind_hour)[1], wind_meta, cache_seconds=3600),
        )
    if va_cameras:
        cameras = {"updated": iso(valid_time), "cameras": va_cameras}
        w.run("save_cameras", lambda: put("cameras/va.json", cameras, cache_seconds=600))
    cron = log_drift()
    status = {
        "ok": all(s["ok"] for s in h.sources),
        "run_started": iso(started),
        "valid_time": iso(valid_time),
        "trigger": os.environ.get("GITHUB_EVENT_NAME", "local"),
        "sources": h.sources,
        "counts": {"cells": len(cells), "events": len(events)},
        "timings_ms": h.timings,
        "bytes_published": w.size,
        "target": pub.target,
        "required_write_failed": w.required_failed,
        **cron,
    }
    if live:
        status["failure_streaks"] = failure_streaks(previous_streaks, h.sources)
        pub.put_json("status.json", status, cache_seconds=30)
    return status


def _print(status: dict) -> None:
    msgs = "; ".join(f"{x['source']}: {x['message']}" for x in status["sources"])
    print(
        f"[{status['run_started']}] valid={status['valid_time']} ok={status['ok']} "
        f"{status['counts']['events']} events, {status['counts']['cells']} cells ({msgs}) "
        f"in {status['timings_ms']} -> {status['target']}",
        flush=True,
    )


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="stormchaser-ingest")
    ap.add_argument("--valid-time", help="ISO-8601 UTC time to ingest (default: now)")
    ap.add_argument("--case", help="backfill a library case's whole window (id from cases.json)")
    ap.add_argument("--from", dest="start", help="backfill from this ISO time ...")
    ap.add_argument("--to", dest="end", help="... to this ISO time (inclusive)")
    ap.add_argument("--step", type=int, default=10, help="backfill step in minutes (default 10)")
    args = ap.parse_args(argv)

    if args.case or args.start:
        if args.case:
            cases = {c["id"]: c for c in json.loads(CASES.read_text())["cases"]}
            if args.case not in cases:
                ap.error(f"unknown case {args.case!r}; known: {', '.join(cases)}")
            start = parse_valid_time(cases[args.case]["start"])
            end = parse_valid_time(cases[args.case]["end"])
        else:
            start, end = parse_valid_time(args.start), parse_valid_time(args.end)
        times = backfill_times(start, end, args.step)
        print(f"backfill {len(times)} runs {iso(times[0])} .. {iso(times[-1])}", flush=True)
        failed = 0
        for t in times:  # in order: each run seeds the next one's ids
            status = run(t)
            _print(status)
            failed += not status["ok"]
        print(f"backfill done: {len(times) - failed}/{len(times)} runs fully ok")
        return 0 if failed == 0 else 1

    status = run(parse_valid_time(args.valid_time))
    _print(status)
    return exit_code(status)


if __name__ == "__main__":
    sys.exit(main())
