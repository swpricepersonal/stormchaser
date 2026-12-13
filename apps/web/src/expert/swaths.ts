import { API_BASE } from '../storms/api';
import { floorTo, isoMinutes, MINUTE } from '../time/timeUtils';

/** MRMS swath images published with each ingest run (see ingest sources/mrms.py). */
export type SwathKind = 'rot' | 'mesh';

export interface SwathImage {
  key: string;
  /** West, south, east, north in degrees (cell edges). */
  rect: [number, number, number, number];
  time: string | null;
  /** Largest value in the image: s⁻¹ for rotation, inches for hail. */
  peak: number;
}

export interface EventSwaths {
  window_min?: number;
  rot?: SwathImage;
  mesh?: SwathImage;
}

export interface SwathFile {
  valid_time: string | null;
  events: Record<string, EventSwaths>;
}

/** MRMS on AWS starts in mid-October 2020. */
export const MRMS_START = Date.UTC(2020, 9, 15);
const RUN_STEP_MIN = 10;
const cache = new Map<string, Promise<SwathFile>>();

/** Cache key for the run in force: live polls every 2 min, replay goes by 10-min run slot. */
export function swathSlot(mode: string, time: number): string {
  const live = mode === 'live' && Date.now() - time < 2 * MINUTE;
  return live
    ? `live-${Math.floor(Date.now() / (2 * MINUTE))}`
    : `t-${floorTo(time, RUN_STEP_MIN)}`;
}

export function fetchSwaths(slot: string): Promise<SwathFile> {
  let p = cache.get(slot);
  if (!p) {
    const t = slot.startsWith('t-')
      ? `?t=${isoMinutes(Number(slot.slice(2)) + (RUN_STEP_MIN - 1) * MINUTE)}`
      : '';
    p = fetch(`${API_BASE}/swaths${t}`).then((r) => {
      if (!r.ok) throw new Error(`API ${r.status}`);
      return r.json() as Promise<SwathFile>;
    });
    p.catch(() => cache.delete(slot));
    cache.set(slot, p);
    if (cache.size > 60) cache.delete(cache.keys().next().value!);
  }
  return p;
}

export const swathUrl = (img: SwathImage) => `${API_BASE}/data/${img.key}`;

/** "last 2 h" style label for a product window. */
export function windowLabel(min: number | undefined): string {
  if (!min) return '';
  return min < 60 ? `last ${min} min` : min >= 1440 ? 'last 24 h' : `last ${min / 60} h`;
}
