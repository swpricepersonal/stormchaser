import { create } from 'zustand';
import { bearingDeg, distanceKm } from '../stations/geo';
import { selectedEvent, useEvents } from '../storms/eventsStore';
import { MINUTE } from '../time/timeUtils';
import { fetchWebcams, type Webcam, WebcamsUnavailable } from './api';

/** Windy's free-tier image links expire ~10 min after issue; refresh before that. */
export const REFRESH_MS = 8 * MINUTE;
export const MIN_RADIUS_KM = 40;
export const MAX_RADIUS_KM = 250;
/** Windy returns at most 50 per request; all go on the globe (clustered). */
export const MAX_SHOWN = 50;

interface WebcamsState {
  anchor: { lat: number; lon: number; radius: number; eventId: string } | null;
  webcams: Webcam[];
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

/** Search circle for an event: its bbox centre, radius reaching the corners (+20 km). */
export function searchCircle(bbox: [number, number, number, number]) {
  const [w, s, e, n] = bbox;
  const lat = (s + n) / 2;
  const lon = (w + e) / 2;
  const reach = distanceKm(lat, lon, n, e) + 20;
  return { lat, lon, radius: Math.min(MAX_RADIUS_KM, Math.max(MIN_RADIUS_KM, reach)) };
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
    const c = searchCircle(e.bbox as [number, number, number, number]);
    const k = `${e.id}:${c.lat.toFixed(1)},${c.lon.toFixed(1)},${Math.round(c.radius)}`;
    const stale = Date.now() - useWebcams.getState().issued > REFRESH_MS;
    if (k === key && !stale && !force) return;
    if (k === key && useWebcams.getState().state === 'unavailable') return;
    key = k;
    ctrl?.abort();
    ctrl = new AbortController();
    const my = ctrl;
    useWebcams.setState((s) => ({
      anchor: { ...c, eventId: e.id },
      state: s.anchor?.eventId === e.id && s.webcams.length ? s.state : 'loading',
      webcams: s.anchor?.eventId === e.id ? s.webcams : [],
    }));
    try {
      const r = await fetchWebcams(c.lat, c.lon, c.radius, my.signal);
      if (my.signal.aborted) return;
      const webcams = r.webcams.slice(0, MAX_SHOWN);
      // Warm the browser cache so hover cards show thumbnails at once (Windy's first load is slow).
      for (const w of webcams) if (w.thumb) new Image().src = w.thumb;
      useWebcams.setState({
        webcams,
        state: 'ready',
        issued: Date.parse(r.issued) || Date.now(),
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
