/**
 * Weather stations: IEM ASOS (CORS-enabled, archive back to the 1990s) and NDBC buoys / coastal
 * stations through the Worker (`/buoys`, last ~45 days only).
 */
import { API_BASE } from '../storms/api';
import { datesCovering } from './geo';

const IEM = 'https://mesonet.agron.iastate.edu';

export interface StationMeta {
  id: string;
  name: string;
  network: string;
  lat: number;
  lon: number;
  elevation_m?: number;
  /** NDBC station type (buoy, fixed, …); absent for ASOS. */
  kind?: string;
}

export interface Ob {
  t: number;
  tmpf?: number;
  dwpf?: number;
  sknt?: number;
  gust?: number;
  drct?: number;
  mslp?: number;
  alti?: number;
  vsby?: number;
  p01i?: number;
  wx?: string;
  raw?: string;
  /** Buoys: significant wave height, ft. */
  wvht?: number;
  /** Buoys: water temperature, °F. */
  wtmp?: number;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

const networkCache = new Map<string, Promise<StationMeta[]>>();

export function fetchNetwork(state: string): Promise<StationMeta[]> {
  const network = `${state}_ASOS`;
  let p = networkCache.get(network);
  if (!p) {
    p = fetch(`${IEM}/geojson/network/${network}.geojson`)
      .then((r) => (r.ok ? r.json() : { features: [] }))
      .then(
        (d: {
          features: { properties: Record<string, unknown>; geometry: { coordinates: number[] } }[];
        }) =>
          d.features.map((f) => ({
            id: String(f.properties.sid),
            name: String(f.properties.sname ?? f.properties.sid),
            network,
            lon: f.geometry.coordinates[0]!,
            lat: f.geometry.coordinates[1]!,
            elevation_m: num(f.properties.elevation),
          })),
      )
      .catch(() => {
        networkCache.delete(network);
        return [];
      });
    networkCache.set(network, p);
  }
  return p;
}

const obsCache = new Map<string, Promise<Ob[]>>();

/** One station's observations for one date (IEM's `date` is the station's local date). */
export function fetchObsDay(s: StationMeta, date: string, live: boolean): Promise<Ob[]> {
  const key = `${s.network}/${s.id}/${date}`;
  let p = live ? undefined : obsCache.get(key);
  if (!p) {
    p = fetch(
      `${IEM}/api/1/obhistory.json?station=${s.id}&network=${s.network}&date=${date}&full=1`,
    )
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((d: { data: Record<string, unknown>[] }) =>
        d.data
          .map((o) => ({
            t: Date.parse(String(o.utc_valid).replace(/Z?$/, 'Z')),
            tmpf: num(o.tmpf),
            dwpf: num(o.dwpf),
            sknt: num(o.sknt),
            gust: num(o.gust) ?? num(o.peak_wind_gust),
            drct: num(o.drct),
            mslp: num(o.mslp),
            alti: num(o.alti),
            vsby: num(o.vsby),
            p01i: num(o.p01i),
            wx: typeof o.wxcodes === 'string' ? o.wxcodes : undefined,
            raw: typeof o.raw === 'string' ? o.raw : undefined,
          }))
          .filter((o) => Number.isFinite(o.t)),
      )
      .catch(() => {
        obsCache.delete(key);
        return [];
      });
    obsCache.set(key, p);
    if (obsCache.size > 400) obsCache.delete(obsCache.keys().next().value!);
  }
  return p;
}

export const BUOY_NETWORK = 'NDBC';
/** NDBC keeps this many days of readings online. */
export const BUOY_DAYS = 45;
const DAY = 86_400_000;
const TEN_MIN = 600_000;

/** NDBC stations with weather sensors near a point (empty on any error). */
export async function fetchBuoys(
  lat: number,
  lon: number,
  radiusKm: number,
): Promise<StationMeta[]> {
  try {
    const r = await fetch(
      `${API_BASE}/buoys?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}&radius=${Math.round(radiusKm)}`,
    );
    if (!r.ok) return [];
    const d = (await r.json()) as {
      buoys: { id: string; name: string; lat: number; lon: number; type: string }[];
    };
    return d.buoys.map((b) => ({
      id: b.id,
      // NOS water-level stations are named "8771450 - Galveston Pier 21, TX".
      name: b.name.replace(/^\d+\s*-\s*/, ''),
      kind: b.type,
      network: BUOY_NETWORK,
      lat: b.lat,
      lon: b.lon,
    }));
  } catch {
    return [];
  }
}

/** Buoy data exists for windows ending within the last 45 days. */
export const buoysAvailable = (t: number, now = Date.now()) => now - t < (BUOY_DAYS - 1) * DAY;

const buoyCache = new Map<string, Promise<Ob[]>>();

export function fetchBuoyObs(id: string, from: number, to: number, live: boolean): Promise<Ob[]> {
  const f = Math.floor(from / TEN_MIN) * TEN_MIN;
  const t = Math.ceil(to / TEN_MIN) * TEN_MIN;
  const key = `${id}/${f}-${t}`;
  let p = live ? undefined : buoyCache.get(key);
  if (!p) {
    p = fetch(`${API_BASE}/buoys/${id}/obs?from=${f}&to=${t}`)
      .then((r) => (r.ok ? r.json() : { obs: [] }))
      .then((d: { obs: Ob[] }) => d.obs)
      .catch(() => {
        buoyCache.delete(key);
        return [];
      });
    buoyCache.set(key, p);
    if (buoyCache.size > 200) buoyCache.delete(buoyCache.keys().next().value!);
  }
  return p;
}

/** Observations for any station around [from, to], oldest first. */
export async function fetchStationObs(
  s: StationMeta,
  from: number,
  to: number,
  live: boolean,
): Promise<Ob[]> {
  if (s.network === BUOY_NETWORK) return fetchBuoyObs(s.id, from, to, live);
  const parts = await Promise.all(datesCovering(from, to).map((d) => fetchObsDay(s, d, live)));
  return parts.flat().sort((a, b) => a.t - b.t);
}
