import { JulianDate, TimeInterval, TimeIntervalCollection } from 'cesium';

/**
 * A sorted list of frame times. A frame is shown from its own time until the next frame
 * (or `maxHoldMs` if that comes first), so the globe always shows the latest real frame at or
 * before the clock, never a future one. The newest frame may be held longer (`lastHoldMs`):
 * live satellite imagery arrives ~30 min late, and an old frame beats no frame.
 */
export function frameIntervals(
  frames: number[],
  dataFor: (t: number) => Record<string, string>,
  maxHoldMs: number,
  lastHoldMs = maxHoldMs,
): TimeIntervalCollection {
  const col = new TimeIntervalCollection();
  frames.forEach((t, i) => {
    const next = frames[i + 1];
    const stop = Math.min(next ?? Infinity, t + (next === undefined ? lastHoldMs : maxHoldMs));
    col.addInterval(
      new TimeInterval({
        start: JulianDate.fromDate(new Date(t)),
        stop: JulianDate.fromDate(new Date(stop)),
        isStopIncluded: false,
        data: dataFor(t),
      }),
    );
  });
  return col;
}

/** Latest frame <= t, if it is no older than `maxHoldMs` (`lastHoldMs` for the newest frame). */
export function frameAt(
  frames: number[],
  t: number,
  maxHoldMs: number,
  lastHoldMs = maxHoldMs,
): number | undefined {
  let lo = 0;
  let hi = frames.length - 1;
  let best: number | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid]! <= t) {
      best = frames[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (best === undefined) return undefined;
  const hold = best === frames[frames.length - 1] ? lastHoldMs : maxHoldMs;
  return t - best < hold ? best : undefined;
}
