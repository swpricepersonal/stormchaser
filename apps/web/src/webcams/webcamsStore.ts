import { create } from 'zustand';
import { bearingDeg, distanceKm } from '../stations/geo';
import type { StormEvent } from '@stormchaser/schema';
import { selectedEvent, useEvents } from '../storms/eventsStore';
import { MINUTE } from '../time/timeUtils';
import { fetchWebcams, type Webcam, WebcamsUnavailable } from './api';

/** Windy's free-tier image links expire ~10 min after issue; refresh before that. */
export const REFRESH_MS = 8 * MINUTE;
export const MIN_RADIUS_KM = 40;
export const MAX_RADIUS_KM = 250;
/** Cameras farther than this from every storm cell can't usefully see a storm. */
export const NEAR_KM = 50;
/** At most this many cameras per storm cell, and in all. */
export const PER_CELL = 12;
export const MAX_CAMS = 60;
/** Cells closer than this to a search circle's first cell share that circle. */
const GROUP_KM = 80;
/** At most this many Windy requests per storm (each returns up to 50 cameras). */
const MAX_CIRCLES = 5;
/** Cells whose last position is older than this (vs the storm's newest) have died out. */
const STALE_CELL_MS = 30 * MINUTE;

export interface CellPoint {
  id: string;
  lat: number;
  lon: number;
}
/** A camera with its nearest storm cell. */
export interface NearWebcam extends Webcam {
  cellId: string | null;
  cellKm: number;
}
export interface Circle {
  lat: number;
  lon: number;
  radius: number;
}

interface WebcamsState {
  anchor: { eventId: string; circles: Circle[] } | null;
  webcams: NearWebcam[];
  state: 'idle' | 'loading' | 'ready' | 'error' | 'unavailable';
  issued: number;
  /** Webcam open in the viewer. */
  openId: string | null;
  open(id: string | null): void;
  /** Ask for fresh image links now (e.g. after an image failed to load). */
  refresh(): void;
}

let refreshNow: () => void = () => {};

export const useWebcams = create<WebcamsState>((set) => ({
  anchor: null,
  webcams: [],
  state: 'idle',
  issued: 0,
  openId: null,
  open: (id) => set({ openId: id }),
  refresh: () => refreshNow(),
}));

/** Latest position of each of the storm's active cells; the bbox centre if it has none. */
export function cellPoints(e: Pick<StormEvent, 'bbox' | 'cells'>): CellPoint[] {
  const last = (e.cells ?? [])
    .map((c) => ({ id: c.id, p: c.track[c.track.length - 1] }))
    .filter((c): c is { id: string; p: NonNullable<typeof c.p> } => !!c.p);
  const newest = Math.max(...last.map((c) => Date.parse(c.p.t)));
  const pts = last
    .filter((c) => !(newest - Date.parse(c.p.t) > STALE_CELL_MS))
    .map((c) => ({ id: c.id, lat: c.p.lat, lon: c.p.lon }));
  if (pts.length) return pts;
  const [w, s, ea, n] = e.bbox;
  return [{ id: '', lat: (s + n) / 2, lon: (w + ea) / 2 }];
}

/**
 * Search circles covering every cell to NEAR_KM: nearby cells share a circle, so a storm
 * needs few requests, and no single crowded circle (a city) can crowd out the others.
 */
export function searchCircles(points: CellPoint[]): Circle[] {
  const groups: CellPoint[][] = [];
  for (const p of points) {
    const g = groups.find((g) => distanceKm(g[0]!.lat, g[0]!.lon, p.lat, p.lon) <= GROUP_KM);
    if (g) g.push(p);
    else if (groups.length < MAX_CIRCLES) groups.push([p]);
    else {
      // Out of circles: join the nearest group.
      const d = (g: CellPoint[]) => distanceKm(g[0]!.lat, g[0]!.lon, p.lat, p.lon);
      groups.reduce((a, b) => (d(b) < d(a) ? b : a)).push(p);
    }
  }
  return groups.map((g) => {
    const lat = g.reduce((a, p) => a + p.lat, 0) / g.length;
    const lon = g.reduce((a, p) => a + p.lon, 0) / g.length;
    const reach = Math.max(...g.map((p) => distanceKm(lat, lon, p.lat, p.lon))) + NEAR_KM;
    return { lat, lon, radius: Math.min(MAX_RADIUS_KM, Math.max(MIN_RADIUS_KM, reach)) };
  });
}

/**
 * Keep cameras within NEAR_KM of a cell, each tagged with its nearest cell, closest first.
 * Drops repeats: the same id from overlapping circles, or one camera listed twice by Windy.
 */
export function nearCells(cams: Webcam[], points: CellPoint[]): NearWebcam[] {
  const seen = new Set<string>();
  const out: NearWebcam[] = [];
  for (const c of cams) {
    const twin = `${c.title}|${c.lat.toFixed(3)},${c.lon.toFixed(3)}`;
    if (seen.has(c.id) || seen.has(twin)) continue;
    seen.add(c.id);
    seen.add(twin);
    let best: CellPoint | null = null;
    let bestKm = Infinity;
    for (const p of points) {
      const d = distanceKm(p.lat, p.lon, c.lat, c.lon);
      if (d < bestKm) [best, bestKm] = [p, d];
    }
    if (best && bestKm <= NEAR_KM) out.push({ ...c, cellId: best.id || null, cellKm: bestKm });
  }
  // Busy cities have hundreds of highway cameras: keep the nearest few for each cell.
  const perCell = new Map<string | null, number>();
  return out
    .sort((a, b) => a.cellKm - b.cellKm)
    .filter((c) => {
      const n = perCell.get(c.cellId) ?? 0;
      perCell.set(c.cellId, n + 1);
      return n < PER_CELL;
    })
    .slice(0, MAX_CAMS);
}

export function startWebcamsSync(): () => void {
  let key = '';
  let ctrl: AbortController | null = null;
  let lastForced = 0;

  const sync = async (force = false) => {
    const e = selectedEvent(useEvents.getState());
    if (!e) {
      if (key) useWebcams.setState({ anchor: null, webcams: [], state: 'idle', openId: null });
      key = '';
      return;
    }
    const points = cellPoints(e);
    const circles = searchCircles(points);
    const k =
      `${e.id}:` +
      circles
        .map((c) => `${c.lat.toFixed(1)},${c.lon.toFixed(1)},${Math.round(c.radius)}`)
        .join(';');
    const stale = Date.now() - useWebcams.getState().issued > REFRESH_MS;
    if (k === key && !stale && !force) return;
    if (k === key && useWebcams.getState().state === 'unavailable') return;
    key = k;
    ctrl?.abort();
    ctrl = new AbortController();
    const my = ctrl;
    useWebcams.setState((s) => ({
      anchor: { eventId: e.id, circles },
      state: s.anchor?.eventId === e.id && s.webcams.length ? s.state : 'loading',
      webcams: s.anchor?.eventId === e.id ? s.webcams : [],
    }));
    try {
      // One failed circle shouldn't hide the others' cameras.
      const settled = await Promise.allSettled(
        circles.map((c) => fetchWebcams(c.lat, c.lon, c.radius, my.signal)),
      );
      if (my.signal.aborted) return;
      const rs = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      if (!rs.length) throw (settled[0] as PromiseRejectedResult).reason;
      const webcams = nearCells(
        rs.flatMap((r) => r.webcams),
        points,
      );
      const issued = Math.min(...rs.map((r) => Date.parse(r.issued) || Date.now()));
      // Warm the browser cache so hover cards show thumbnails at once (Windy's first load is slow).
      for (const w of webcams) if (w.thumb) new Image().src = w.thumb;
      useWebcams.setState({
        webcams,
        state: 'ready',
        issued,
      });
    } catch (err) {
      if (my.signal.aborted) return;
      useWebcams.setState({
        state: err instanceof WebcamsUnavailable ? 'unavailable' : 'error',
        webcams: [],
      });
    }
  };

  refreshNow = () => {
    // At most once a minute, so a broken image can't loop requests.
    if (Date.now() - lastForced < MINUTE) return;
    lastForced = Date.now();
    void sync(true);
  };
  void sync();
  const unsub = useEvents.subscribe(
    (s, p) => (s.selectedEventId !== p.selectedEventId || s.events !== p.events) && void sync(),
  );
  // Keep image links fresh only while someone can see them.
  const timer = setInterval(() => document.visibilityState === 'visible' && void sync(), MINUTE);
  const onVisible = () => document.visibilityState === 'visible' && void sync();
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    unsub();
    clearInterval(timer);
    ctrl?.abort();
    document.removeEventListener('visibilitychange', onVisible);
    refreshNow = () => {};
  };
}

/** "12 min ago" style age of a camera's last image. */
export function ageText(iso: string | null, now = Date.now()): string {
  if (!iso) return '';
  const min = Math.round((now - Date.parse(iso)) / MINUTE);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 90) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

/** Distance and bearing of each webcam from a point (the selected cell, else the storm centre). */
export function fromAnchor<T extends { lat: number; lon: number; km: number }>(
  cams: T[],
  anchor: { lat: number; lon: number } | null,
): (T & { distKm: number; bearing: number | null })[] {
  if (!anchor) return cams.map((c) => ({ ...c, distKm: c.km, bearing: null }));
  return cams
    .map((c) => ({
      ...c,
      distKm: distanceKm(anchor.lat, anchor.lon, c.lat, c.lon),
      bearing: bearingDeg(anchor.lat, anchor.lon, c.lat, c.lon),
    }))
    .sort((a, b) => a.distKm - b.distKm);
}
