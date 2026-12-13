import { create } from 'zustand';
import { cellName } from '../storms/cellNames';
import { cellPositionAt } from '../layers/vector/cells';
import { selectedCell, selectedEvent, useEvents } from '../storms/eventsStore';
import { useClock } from '../time/clockStore';
import { HOUR } from '../time/timeUtils';
import {
  type Ob,
  type StationMeta,
  buoysAvailable,
  fetchBuoys,
  fetchNetwork,
  fetchStationObs,
} from './api';
import { bearingDeg, datesCovering, distanceKm, statesNear } from './geo';

const TEN_MIN = 600_000;
import { Cartographic } from 'cesium';

export const NEAREST = 10;
export const MAX_KM = 200;
/** Charts show this much history before the clock time. */
export const HISTORY = 3 * HOUR;
/** An observation stays "current" this long (ASOS reports hourly, more often in storms). */
export const OB_MAX_AGE = 75 * 60_000;

export interface StationView extends StationMeta {
  distKm: number;
  bearing: number;
  obs: Ob[];
}

interface StationsState {
  anchor: { lat: number; lon: number; label: string } | null;
  stations: StationView[];
  state: 'idle' | 'loading' | 'ready';
  openId: string | null;
  setOpen(id: string | null): void;
}

export const useStations = create<StationsState>((set) => ({
  anchor: null,
  stations: [],
  state: 'idle',
  openId: null,
  setOpen: (id) => set({ openId: id }),
}));

/** Latest observation at or before t (not older than OB_MAX_AGE). */
export function obAt(obs: Ob[], t: number): Ob | undefined {
  let best: Ob | undefined;
  for (const o of obs) if (o.t <= t && (!best || o.t > best.t)) best = o;
  return best && t - best.t <= OB_MAX_AGE ? best : undefined;
}

/** Short reading for a row: temp/dew, wind, waves (parts that are missing are left out). */
export function obSummary(o: Ob): string {
  const temp = [o.tmpf, o.dwpf]
    .map((v) => (v === undefined ? undefined : `${Math.round(v)}°`))
    .filter(Boolean)
    .join('/');
  return [
    temp,
    o.sknt !== undefined && `${Math.round(o.sknt)}${o.gust ? 'G' + Math.round(o.gust) : ''} kt`,
    o.wvht !== undefined && `waves ${o.wvht.toFixed(1)} ft`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Selected cell's position at the clock time, else the selected event's centroid. */
function currentAnchor(): StationsState['anchor'] {
  const s = useEvents.getState();
  const t = useClock.getState().time;
  const cell = selectedCell(s);
  const at = cell && cellPositionAt(cell, t);
  if (cell && at) {
    const c = Cartographic.fromCartesian(at);
    return {
      lat: (c.latitude * 180) / Math.PI,
      lon: (c.longitude * 180) / Math.PI,
      label: cellName(selectedEvent(s), cell.id),
    };
  }
  const e = selectedEvent(s);
  if (!e) return null;
  const [w, so, ea, n] = e.bbox;
  return { lat: (so + n) / 2, lon: (w + ea) / 2, label: e.name.split(' · ')[0]! };
}

export function startStationsSync(): () => void {
  let anchorKey = '';
  let obsKey = '';
  let gen = 0;

  const sync = async () => {
    const anchor = currentAnchor();
    const e = selectedEvent(useEvents.getState());
    if (!anchor || !e) {
      if (anchorKey)
        useStations.setState({ anchor: null, stations: [], state: 'idle', openId: null });
      anchorKey = obsKey = '';
      return;
    }
    const { time, mode, following } = useClock.getState();
    const live = mode === 'live' && following;
    // Re-pick stations when the anchor moves ~10 km; refetch obs when the date window changes.
    const aKey = `${e.id}:${anchor.lat.toFixed(1)},${anchor.lon.toFixed(1)}`;
    const dates = datesCovering(time - HISTORY, time);
    // Buoy windows are fetched per 10 minutes of clock time (ASOS by local date, cached).
    const oKey = `${aKey}|${dates.join(',')}|${Math.floor(time / TEN_MIN)}|${live ? Math.floor(Date.now() / (5 * 60_000)) : ''}`;
    if (aKey === anchorKey && oKey === obsKey) return;
    const my = ++gen;
    anchorKey = aKey;
    obsKey = oKey;
    useStations.setState({ anchor, state: 'loading' });

    // States near the anchor, plus the event's own (cached per state, so extras are cheap).
    const states = [
      ...new Set([...statesNear(anchor.lat, anchor.lon, MAX_KM), ...(e.states ?? [])]),
    ];
    const [asos, buoys] = await Promise.all([
      Promise.all(states.map(fetchNetwork)).then((n) => n.flat()),
      buoysAvailable(time) ? fetchBuoys(anchor.lat, anchor.lon, MAX_KM) : Promise.resolve([]),
    ]);
    const metas = [...asos, ...buoys];
    const nearest = metas
      .map((m) => ({ ...m, distKm: distanceKm(anchor.lat, anchor.lon, m.lat, m.lon) }))
      .filter((m) => m.distKm <= MAX_KM)
      .sort((a, b) => a.distKm - b.distKm)
      .slice(0, NEAREST);
    const stations: StationView[] = await Promise.all(
      nearest.map(async (m) => {
        const obs = await fetchStationObs(m, time - HISTORY, time, live);
        return { ...m, bearing: bearingDeg(anchor.lat, anchor.lon, m.lat, m.lon), obs };
      }),
    );
    if (my !== gen) return;
    useStations.setState({ anchor, stations, state: 'ready' });
  };

  const run = () => void sync();
  run();
  const u1 = useEvents.subscribe((s, p) => {
    if (
      s.selectedEventId !== p.selectedEventId ||
      s.selectedCellId !== p.selectedCellId ||
      s.events !== p.events
    )
      run();
  });
  const u2 = useClock.subscribe((s, p) => s.time !== p.time && run());
  const timer = setInterval(run, 60_000);
  return () => {
    u1();
    u2();
    clearInterval(timer);
  };
}
