/** IEM ASOS stations and observation history (CORS-enabled, archive back to the 1990s). */
const IEM = 'https://mesonet.agron.iastate.edu';

export interface StationMeta {
  id: string;
  name: string;
  network: string;
  lat: number;
  lon: number;
  elevation_m?: number;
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
