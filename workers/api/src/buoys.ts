/**
 * NDBC buoys and coastal (C-MAN) stations (docs/DEVELOPMENT_PLAN.md, Phase 3.2). NDBC sends no
 * CORS headers, and its per-station files are ~600 KB, so the Worker trims them:
 *
 * - `GET /buoys?lat&lon&radius` — stations with weather sensors near a point, nearest first.
 * - `GET /buoys/:id/obs?from&to` — readings in [from, to] (ms), in the same units the web's
 *   ASOS observations use (kt, °F, hPa, statute miles).
 *
 * `realtime2/{id}.txt` lists the newest reading first and the server honours byte ranges, so
 * only the first few KB are read for recent windows. NDBC keeps about 45 days online; older
 * windows return no readings (replay of the library cases has no buoys).
 */
export interface Buoy {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** NDBC station type: buoy, fixed, dart, other… */
  type: string;
  km: number;
}

export interface BuoyOb {
  t: number;
  tmpf?: number;
  dwpf?: number;
  sknt?: number;
  gust?: number;
  drct?: number;
  mslp?: number;
  vsby?: number;
  /** Significant wave height, ft. */
  wvht?: number;
  /** Water temperature, °F. */
  wtmp?: number;
}

const NDBC = 'https://www.ndbc.noaa.gov';
export const STATIONS_URL = `${NDBC}/activestations.xml`;
export const obsUrl = (id: string) => `${NDBC}/data/realtime2/${id}.txt`;
export const MAX_RADIUS_KM = 300;
export const MAX_RESULTS = 15;
export const ONLINE_DAYS = 45;
const DAY = 86_400_000;
/** Upper bound per line (10-minute reports); hourly stations need fewer bytes. */
const LINE_BYTES = 100;
const HEADER_BYTES = 400;

type Fetcher = typeof fetch;
type Meta = Omit<Buoy, 'km'>;

const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/** Stations with weather sensors (`met="y"`) from activestations.xml. */
export function parseStations(xml: string): Meta[] {
  const out: Meta[] = [];
  for (const m of xml.matchAll(/<station\s[^>]*>/g)) {
    const tag = m[0];
    if (attr(tag, 'met') !== 'y') continue;
    const id = attr(tag, 'id');
    const lat = Number(attr(tag, 'lat'));
    const lon = Number(attr(tag, 'lon'));
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    out.push({
      id: id.toUpperCase(),
      name: decode(attr(tag, 'name') ?? id),
      lat,
      lon,
      type: attr(tag, 'type') ?? 'other',
    });
  }
  return out;
}

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

const rad = (d: number) => (d * Math.PI) / 180;
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

export function nearest(stations: Meta[], lat: number, lon: number, radiusKm: number): Buoy[] {
  return stations
    .map((s) => ({ ...s, km: Math.round(distanceKm(lat, lon, s.lat, s.lon) * 10) / 10 }))
    .filter((s) => s.km <= radiusKm)
    .sort((a, b) => a.km - b.km)
    .slice(0, MAX_RESULTS);
}

const C_TO_F = (c: number) => Math.round(((c * 9) / 5) * 10 + 320) / 10;
const MS_TO_KT = (v: number) => Math.round(v * 1.943844 * 10) / 10;

/** Parse a realtime2 file (or its first bytes) into readings within [from, to]. */
export function parseObs(text: string, from: number, to: number): BuoyOb[] {
  const lines = text.split('\n');
  const header = lines[0]?.replace(/^#/, '').trim().split(/\s+/) ?? [];
  const col = (name: string) => header.indexOf(name);
  const idx = {
    WDIR: col('WDIR'),
    WSPD: col('WSPD'),
    GST: col('GST'),
    WVHT: col('WVHT'),
    PRES: col('PRES'),
    ATMP: col('ATMP'),
    WTMP: col('WTMP'),
    DEWP: col('DEWP'),
    VIS: col('VIS'),
  };
  const out: BuoyOb[] = [];
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue;
    const f = line.trim().split(/\s+/);
    if (f.length < header.length) continue; // a range read can cut the last line
    const t = Date.UTC(+f[0]!, +f[1]! - 1, +f[2]!, +f[3]!, +f[4]!);
    if (!Number.isFinite(t)) continue;
    if (t > to) continue;
    if (t < from) break; // newest first
    const v = (i: number) => {
      if (i < 0) return undefined;
      const x = f[i];
      if (x === undefined || x === 'MM') return undefined;
      const n = Number(x);
      return Number.isFinite(n) ? n : undefined;
    };
    const o: BuoyOb = { t };
    const wdir = v(idx.WDIR);
    const wspd = v(idx.WSPD);
    const gst = v(idx.GST);
    const wvht = v(idx.WVHT);
    const pres = v(idx.PRES);
    const atmp = v(idx.ATMP);
    const wtmp = v(idx.WTMP);
    const dewp = v(idx.DEWP);
    const vis = v(idx.VIS);
    if (wdir !== undefined) o.drct = wdir;
    if (wspd !== undefined) o.sknt = MS_TO_KT(wspd);
    if (gst !== undefined) o.gust = MS_TO_KT(gst);
    if (wvht !== undefined) o.wvht = Math.round(wvht * 3.28084 * 10) / 10;
    if (pres !== undefined) o.mslp = pres;
    if (atmp !== undefined) o.tmpf = C_TO_F(atmp);
    if (wtmp !== undefined) o.wtmp = C_TO_F(wtmp);
    if (dewp !== undefined) o.dwpf = C_TO_F(dewp);
    if (vis !== undefined) o.vsby = Math.round(vis * 1.15078 * 10) / 10;
    out.push(o);
  }
  return out.reverse(); // oldest first, like the ASOS series
}

/** Bytes from the top of a realtime2 file that cover readings back to `from`. */
export function bytesNeeded(from: number, now: number): number {
  const lines = Math.ceil(Math.max(0, now - from) / 600_000) + 12;
  return HEADER_BYTES + lines * LINE_BYTES;
}

function json(body: unknown, status = 200, maxAge = 0): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
    },
  });
}

async function cached(
  cache: Cache,
  key: string,
  ttl: number,
  ctx: ExecutionContext,
  make: () => Promise<unknown>,
): Promise<Response> {
  const req = new Request(key);
  const hit = await cache.match(req);
  // Copy: a cached Response has immutable headers, and index.ts adds CORS headers in place.
  if (hit) return new Response(hit.body, hit);
  const res = json(await make(), 200, ttl);
  ctx.waitUntil(cache.put(req, res.clone()));
  return res;
}

async function stationList(fetcher: Fetcher, cache: Cache, ctx: ExecutionContext) {
  const res = await cached(
    cache,
    'https://cache.stormchaser/ndbc/stations',
    DAY / 1000,
    ctx,
    async () => {
      const r = await fetcher(STATIONS_URL);
      if (!r.ok) throw new Error(`NDBC stations ${r.status}`);
      return parseStations(await r.text());
    },
  );
  return (await res.json()) as Meta[];
}

export async function handleBuoys(
  request: Request,
  ctx: ExecutionContext,
  fetcher: Fetcher = fetch,
  cache: Cache = caches.default,
  now: number = Date.now(),
): Promise<Response> {
  const url = new URL(request.url);
  const parts = url.pathname.split('/').filter(Boolean); // buoys[, id, obs]
  try {
    if (parts.length === 1) {
      const num = (k: string) => {
        const v = url.searchParams.get(k);
        return v === null || v.trim() === '' ? NaN : Number(v);
      };
      const lat = num('lat');
      const lon = num('lon');
      const radius = Math.min(Number(url.searchParams.get('radius') ?? 200) || 200, MAX_RADIUS_KM);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        Math.abs(lat) > 90 ||
        Math.abs(lon) > 180
      )
        return json({ error: 'lat and lon required' }, 400);
      const stations = await stationList(fetcher, cache, ctx);
      return json({ buoys: nearest(stations, lat, lon, radius) }, 200, 3600);
    }
    if (parts.length === 3 && parts[2] === 'obs') {
      const id = parts[1]!.toUpperCase();
      if (!/^[A-Z0-9]{3,8}$/.test(id)) return json({ error: 'bad station id' }, 400);
      const ten = 600_000;
      const to = Math.min(Number(url.searchParams.get('to') ?? now) || now, now);
      const from = Number(url.searchParams.get('from') ?? to - 3 * 3_600_000);
      if (!Number.isFinite(from) || from >= to || to - from > 2 * DAY)
        return json({ error: 'bad from/to' }, 400);
      if (now - from > ONLINE_DAYS * DAY) return json({ obs: [] }, 200, 86_400);
      // Round so nearby requests share a cache entry; recent windows refresh every 5 minutes.
      const f = Math.floor(from / ten) * ten;
      const t = Math.ceil(to / ten) * ten;
      const recent = now - t < 3_600_000;
      const key = `https://cache.stormchaser/ndbc/obs/${id}/${f}-${t}`;
      return await cached(cache, key, recent ? 300 : 3600, ctx, async () => {
        const r = await fetcher(obsUrl(id), {
          headers: { Range: `bytes=0-${bytesNeeded(f, now) - 1}` },
        });
        if (r.status === 404) return { obs: [] };
        if (!r.ok) throw new Error(`NDBC obs ${r.status}`);
        return { obs: parseObs(await r.text(), f, t) };
      });
    }
    return json({ error: 'not found' }, 404);
  } catch {
    return json({ error: 'buoy data unavailable' }, 503);
  }
}
