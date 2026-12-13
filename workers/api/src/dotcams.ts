/**
 * State highway (DOT) traffic cameras, merged with Windy's webcams.
 *
 * - Texas: TxDOT's ITS site (its.txdot.gov), one camera list per district. Images come back as
 *   base64 inside JSON, so /webcams/tx-image unpacks them into a JPEG.
 * - Kansas: KanDrive's map data (kandrive.gov). Each camera has a plain JPEG link, hosted by
 *   KDOT or by KC Scout (Kansas City, run by Missouri DOT).
 *
 * - Virginia: 511 Virginia's camera layer. It is too big to parse here (a free Worker gets
 *   ~10 ms of CPU), so the ingest pipeline publishes a trimmed copy to R2 as cameras/va.json.
 *
 * None of these feeds is documented, so every failure here is swallowed: Windy still works.
 */
import type { Webcam } from './webcams';
import { readJson } from './events';

type Fetcher = typeof fetch;
type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const UA = 'stormchaser (free storm-tracking web app)';

/** Where a DOT camera came from, shown as its credit. */
export type DotSource = 'TxDOT' | 'KDOT' | 'KC Scout' | 'VDOT';

export interface DotCamera {
  id: string;
  title: string;
  lat: number;
  lon: number;
  source: DotSource;
  /** Image URL; for Texas a path on this worker, joined to its origin when served. */
  image: string;
  page: string;
}

// ---------------------------------------------------------------------------- Texas

const TX_BASE = 'https://its.txdot.gov/its/DistrictIts';
/**
 * Extent (west, south, east, north) of each district's cameras, so only districts near a storm
 * are fetched. Districts that list no cameras (Bryan, Dallas, Fort Worth, Lufkin) are left out.
 */
export const TX_DISTRICTS: Record<string, [number, number, number, number]> = {
  ABL: [-101.67, 32.17, -99.17, 32.76],
  AMA: [-102.78, 35.02, -100.54, 36.02],
  ATL: [-95.12, 32.13, -94.05, 33.48],
  AUS: [-98.01, 29.81, -97.57, 30.86],
  BMT: [-94.95, 29.82, -94.91, 30.02],
  BWD: [-98.73, 32.42, -98.54, 32.5],
  CHS: [-100.29, 34.41, -100.04, 35.23],
  CRP: [-98.25, 27.45, -96.89, 28.66],
  ELP: [-106.63, 30.94, -104.11, 32.0],
  HOU: [-95.98, 29.29, -94.76, 30.39],
  LRD: [-100.92, 27.36, -98.24, 29.44],
  LBB: [-101.99, 33.45, -101.75, 34.19],
  ODA: [-104.06, 30.74, -101.77, 32.33],
  PAR: [-96.62, 32.98, -95.32, 33.82],
  PHR: [-98.94, 25.91, -97.17, 26.41],
  SJT: [-101.24, 30.43, -99.68, 30.73],
  SAT: [-99.49, 28.91, -98.11, 30.27],
  TYL: [-96.02, 31.65, -94.68, 32.63],
  WAC: [-97.8, 30.87, -97.01, 32.23],
  WFS: [-99.34, 33.55, -97.15, 34.19],
  YKM: [-96.83, 28.88, -96.06, 29.78],
};

/** Trims a TxDOT district list to cameras with a current image. */
export function parseTxDistrict(district: string, raw: unknown): DotCamera[] {
  const lists = obj(obj(raw).roadwayCctvStatuses);
  const out: DotCamera[] = [];
  for (const list of Object.values(lists)) {
    if (!Array.isArray(list)) continue;
    for (const c of list.map(obj)) {
      const icd = c.icd_Id;
      const lat = Number(c.latitude);
      const lon = Number(c.longitude);
      if (typeof icd !== 'string' || !icd || !Number.isFinite(lat) || !Number.isFinite(lon))
        continue;
      if (
        c.hasSnapshot === false ||
        (c.statusDescription && c.statusDescription !== 'Device Online')
      )
        continue;
      const name = typeof c.name === 'string' && c.name ? c.name : icd;
      out.push({
        id: `tx:${district}:${icd}`,
        // "ABL- IH20 @ Arnold" → "IH20 @ Arnold"; "ATL.IH20.GREGG.CL" stays as it is.
        title: name.replace(/^[A-Z]{3}-\s*/, '').trim(),
        lat,
        lon,
        source: 'TxDOT',
        image: `/webcams/tx-image?d=${district}&id=${encodeURIComponent(icd)}`,
        page: `https://its.txdot.gov/its/District/${district}/cameras`,
      });
    }
  }
  return out;
}

// --------------------------------------------------------------------------- Kansas

const KS_GRAPHQL = 'https://www.kandrive.gov/api/graphql';
/** Kansas plus the Kansas City metro on the Missouri side. */
export const KS_BOX = { north: 40.1, south: 36.9, east: -94.2, west: -102.1 };
const KS_QUERY = `query MapFeatures($input: MapFeaturesArgs!) { mapFeaturesQuery(input: $input) {
  mapFeatures { tooltip uri features { geometry } __typename
    ... on Camera { active views(limit: 1) { ... on CameraView { url } category } } }
  error { message } } }`;

export function parseKansas(raw: unknown): DotCamera[] {
  const q = obj(obj(obj(raw).data).mapFeaturesQuery);
  const feats = Array.isArray(q.mapFeatures) ? q.mapFeatures.map(obj) : [];
  const out: DotCamera[] = [];
  for (const f of feats) {
    if (f.__typename !== 'Camera' || f.active === false) continue;
    const uri = typeof f.uri === 'string' ? f.uri : '';
    const view = obj(Array.isArray(f.views) ? f.views[0] : null);
    const image = typeof view.url === 'string' ? view.url : '';
    const geom = obj(obj(Array.isArray(f.features) ? f.features[0] : null).geometry);
    const [lon, lat] = Array.isArray(geom.coordinates) ? (geom.coordinates as number[]) : [];
    if (!/^camera\/\d+$/.test(uri) || !/^https:\/\//.test(image)) continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    // Drop KanDrive's cache-busting suffix; the app adds its own on refresh.
    const url = new URL(image);
    url.search = '';
    out.push({
      id: `ks:${uri.slice('camera/'.length)}`,
      title: typeof f.tooltip === 'string' && f.tooltip ? f.tooltip : 'Highway camera',
      lat: lat!,
      lon: lon!,
      source: url.hostname.endsWith('kcscout.net') ? 'KC Scout' : 'KDOT',
      image: url.toString(),
      page: `https://www.kandrive.gov/${uri}`,
    });
  }
  return out;
}

// ------------------------------------------------------------------------- Virginia

export const VA_BOX: [number, number, number, number] = [-83.7, 36.5, -75.2, 39.5];

/** Reads cameras/va.json as written by ingest (sources/cameras.py). */
export function parseVirginia(raw: unknown): DotCamera[] {
  const rows = obj(raw).cameras;
  if (!Array.isArray(rows)) return [];
  const out: DotCamera[] = [];
  for (const r of rows) {
    if (!Array.isArray(r) || r.length < 5) continue;
    const [id, title, lat, lon, image] = r as [unknown, unknown, unknown, unknown, unknown];
    if (typeof id !== 'string' || typeof image !== 'string' || !image.startsWith('https://'))
      continue;
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;
    out.push({
      id: `va:${id}`,
      title: typeof title === 'string' && title ? title : 'Highway camera',
      lat,
      lon,
      source: 'VDOT',
      image,
      page: 'https://511.vdot.virginia.gov/',
    });
  }
  return out;
}

// ---------------------------------------------------------------------------- shared

const overlaps = (
  [w, s, e, n]: [number, number, number, number],
  lat: number,
  lon: number,
  radiusKm: number,
) => {
  const dLat = radiusKm / 111;
  const dLon = radiusKm / (111 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return lat + dLat >= s && lat - dLat <= n && lon + dLon >= w && lon - dLon <= e;
};

/** A JSON list cached in the Workers cache (lists change rarely; images are fetched live). */
async function cachedList(
  key: string,
  seconds: number,
  load: () => Promise<DotCamera[]>,
  cache: Cache | null,
  ctx: ExecutionContext,
): Promise<DotCamera[]> {
  const req = new Request(`https://cache.stormchaser/dotcams/${key}`);
  const hit = await cache?.match(req);
  if (hit) return (await hit.json()) as DotCamera[];
  const list = await load();
  if (cache)
    ctx.waitUntil(
      cache.put(
        req,
        new Response(JSON.stringify(list), {
          headers: { 'Cache-Control': `public, max-age=${seconds}` },
        }),
      ),
    );
  return list;
}

async function getJson(fetcher: Fetcher, url: string, init?: RequestInit): Promise<unknown> {
  const res = await fetcher(url, {
    ...init,
    headers: { 'User-Agent': UA, Accept: 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
  return res.json();
}

/** DOT cameras whose area overlaps the circle (not yet filtered by distance). */
export async function dotCamerasNear(
  lat: number,
  lon: number,
  radiusKm: number,
  ctx: ExecutionContext,
  fetcher: Fetcher = fetch,
  cache: Cache | null = typeof caches === 'undefined' ? null : caches.default,
  data?: R2Bucket,
): Promise<DotCamera[]> {
  const jobs: Promise<DotCamera[]>[] = [];
  if (data && overlaps(VA_BOX, lat, lon, radiusKm)) {
    jobs.push(
      cachedList(
        'va',
        600,
        // Stored gzip-compressed, like all ingest output: readJson unpacks it.
        async () => parseVirginia(await readJson(data, 'cameras/va.json')),
        cache,
        ctx,
      ),
    );
  }
  for (const [d, box] of Object.entries(TX_DISTRICTS)) {
    if (!overlaps(box, lat, lon, radiusKm)) continue;
    jobs.push(
      cachedList(
        `tx-${d}`,
        3600,
        async () =>
          parseTxDistrict(
            d,
            await getJson(fetcher, `${TX_BASE}/GetCctvStatusListByDistrict?districtCode=${d}`),
          ),
        cache,
        ctx,
      ),
    );
  }
  const { west, south, east, north } = KS_BOX;
  if (overlaps([west, south, east, north], lat, lon, radiusKm)) {
    jobs.push(
      cachedList(
        'ks',
        600,
        async () =>
          parseKansas(
            await getJson(fetcher, KS_GRAPHQL, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                query: KS_QUERY,
                variables: { input: { ...KS_BOX, zoom: 12, layerSlugs: ['normalCameras'] } },
              }),
            }),
          ),
        cache,
        ctx,
      ),
    );
  }
  const results = await Promise.allSettled(jobs);
  return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}

const PLACE: Record<DotSource, string> = {
  TxDOT: 'Texas',
  KDOT: 'Kansas',
  'KC Scout': 'Kansas City',
  VDOT: 'Virginia',
};

/** Turn a DOT camera into the app's webcam shape. */
export function dotToWebcam(c: DotCamera, km: number, origin: string): Webcam {
  // Kansas links are plain files: a tag that changes every 5 minutes keeps browsers from
  // showing an old copy. Texas images go through this worker, which caches them briefly.
  const image = c.image.startsWith('/')
    ? origin + c.image
    : `${c.image}?t=${Math.floor(Date.now() / 300_000)}`;
  return {
    id: c.id,
    title: c.title,
    lat: c.lat,
    lon: c.lon,
    place: `${PLACE[c.source]} highway camera`,
    km,
    updated: null,
    thumb: image,
    preview: image,
    previewSize: null,
    page: c.page,
    player: null,
    source: c.source,
  };
}

// ---------------------------------------------------------------------- Texas images

const IMAGE_SECONDS = 120;

/** GET /webcams/tx-image?d=ATL&id=…: one TxDOT camera's current image as a JPEG. */
export async function handleTxImage(
  request: Request,
  ctx: ExecutionContext,
  fetcher: Fetcher = fetch,
  cache: Cache | null = typeof caches === 'undefined' ? null : caches.default,
): Promise<Response> {
  const url = new URL(request.url);
  const d = url.searchParams.get('d') ?? '';
  const id = url.searchParams.get('id') ?? '';
  if (!(d in TX_DISTRICTS) || !id || id.length > 120)
    return new Response('bad camera', { status: 400 });
  const key = new Request(`https://cache.stormchaser/tx-image/${d}/${encodeURIComponent(id)}`);
  const hit = await cache?.match(key);
  if (hit) return new Response(hit.body, hit);
  let snippet: unknown;
  try {
    snippet = obj(
      await getJson(
        fetcher,
        `${TX_BASE}/GetCctvSnapshotByIcdId?icdId=${encodeURIComponent(id)}&districtCode=${d}`,
      ),
    ).snippet;
  } catch {
    return new Response('camera service unavailable', { status: 502 });
  }
  if (typeof snippet !== 'string' || !snippet)
    return new Response('no current image', {
      status: 404,
      headers: { 'Cache-Control': 'max-age=60' },
    });
  const bin = atob(snippet);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const res = new Response(bytes, {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': `public, max-age=${IMAGE_SECONDS}` },
  });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}
