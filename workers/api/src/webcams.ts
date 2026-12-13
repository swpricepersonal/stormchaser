import { dotCamerasNear, dotToWebcam } from './dotcams';

/**
 * Webcams near a point, from the Windy Webcams API v3 (docs/DEVELOPMENT_PLAN.md, Phase 3.3).
 *
 * The API key stays here as the `WINDY_API_KEY` secret; the browser only sees our trimmed
 * response. Windy's terms require using the image URLs it returns (no copying images), and on
 * the free tier those URLs stop working ~10 minutes after issue, so lists are cached for at most
 * 5 minutes and clients re-request before images expire.
 */
export interface Webcam {
  id: string;
  title: string;
  lat: number;
  lon: number;
  place: string;
  /** Distance from the requested point, km. */
  km: number;
  /** When the camera last sent a new image (ISO), if known. */
  updated: string | null;
  /** Small current image; Windy URL with a short-lived token. */
  thumb: string | null;
  /** Largest current image the free tier allows. */
  preview: string | null;
  previewSize: { width: number; height: number } | null;
  /** Windy webcam page (terms: every image must link here or to the player). */
  page: string;
  /** Embeddable 24-hour timelapse player. */
  player: string | null;
  /** Who runs the camera, shown as its credit: Windy or a state DOT (see dotcams.ts). */
  source: 'Windy' | 'TxDOT' | 'KDOT' | 'KC Scout' | 'VDOT';
}

export interface WebcamsResponse {
  webcams: Webcam[];
  /** ISO time the image URLs were issued; they expire about 10 minutes later. */
  issued: string;
}

export const WINDY_URL = 'https://api.windy.com/webcams/api/v3/webcams';
export const MAX_RADIUS_KM = 250;
const CACHE_SECONDS = 300;
/** A Windy camera this close to a DOT camera is the same one, listed again by Windy. */
const SAME_CAMERA_KM = 0.15;
const MAX_DOT = 80;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

/** Trims one Windy webcam to what the app shows. Returns null for inactive or unusable ones. */
export function normalizeWebcam(raw: unknown, lat: number, lon: number): Webcam | null {
  const w = obj(raw);
  const id = w.webcamId ?? w.id;
  if (typeof id !== 'number' && typeof id !== 'string') return null;
  if (w.status !== undefined && w.status !== 'active') return null;
  const loc = obj(w.location);
  const wlat = num(loc.latitude);
  const wlon = num(loc.longitude);
  if (wlat === null || wlon === null) return null;
  const images = obj(w.images);
  const current = obj(images.current);
  const size = obj(obj(images.sizes).preview);
  const urls = obj(w.urls);
  const player = obj(w.player);
  const page = str(urls.detail) ?? `https://www.windy.com/webcams/${id}`;
  const lastUpdated = w.lastUpdatedOn;
  return {
    id: String(id),
    title: str(w.title) ?? 'Webcam',
    lat: wlat,
    lon: wlon,
    place: [str(loc.city), str(loc.region_code) ?? str(loc.region)].filter(Boolean).join(', '),
    km: Math.round(distanceKm(lat, lon, wlat, wlon) * 10) / 10,
    updated:
      typeof lastUpdated === 'string'
        ? lastUpdated
        : typeof lastUpdated === 'number'
          ? new Date(lastUpdated * (lastUpdated < 1e12 ? 1000 : 1)).toISOString()
          : null,
    thumb: str(current.thumbnail) ?? str(current.icon),
    preview: str(current.preview) ?? str(current.thumbnail),
    previewSize:
      num(size.width) !== null && num(size.height) !== null
        ? { width: size.width as number, height: size.height as number }
        : null,
    page,
    player: str(player.day) ?? str(player.live) ?? null,
    source: 'Windy',
  };
}

export function parseQuery(url: URL): { lat: number; lon: number; radius: number } | string {
  const lat = Number(url.searchParams.get('lat'));
  const lon = Number(url.searchParams.get('lon'));
  const radius = Number(url.searchParams.get('radius') ?? 60);
  if (!url.searchParams.has('lat') || !Number.isFinite(lat) || Math.abs(lat) > 90) return 'bad lat';
  if (!url.searchParams.has('lon') || !Number.isFinite(lon) || Math.abs(lon) > 180)
    return 'bad lon';
  if (!Number.isFinite(radius) || radius <= 0) return 'bad radius';
  // Round so nearby requests share one cache entry (0.1° is ~11 km).
  return {
    lat: Math.round(lat * 10) / 10,
    lon: Math.round(lon * 10) / 10,
    radius: Math.min(MAX_RADIUS_KM, Math.round(radius)),
  };
}

export function windyRequestUrl(lat: number, lon: number, radius: number): string {
  const u = new URL(WINDY_URL);
  u.searchParams.set('nearby', `${lat},${lon},${radius}`);
  u.searchParams.set('include', 'images,location,player,urls');
  u.searchParams.set('limit', '50');
  u.searchParams.set('lang', 'en');
  return u.toString();
}

const jsonResponse = (body: unknown, status: number, maxAge: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${maxAge}` },
  });

/** Windy's cameras in the circle, or the HTTP status it failed with (0: no key set). */
async function fetchWindy(
  q: { lat: number; lon: number; radius: number },
  key: string | undefined,
  fetcher: typeof fetch,
): Promise<Webcam[] | number> {
  if (!key) return 0;
  const upstream = await fetcher(windyRequestUrl(q.lat, q.lon, q.radius), {
    headers: { 'x-windy-api-key': key, Accept: 'application/json' },
  });
  if (!upstream.ok) return upstream.status;
  const data = obj(await upstream.json());
  const list = Array.isArray(data.webcams) ? data.webcams : [];
  return list.map((w) => normalizeWebcam(w, q.lat, q.lon)).filter((w): w is Webcam => w !== null);
}

export async function handleWebcams(
  request: Request,
  env: { WINDY_API_KEY?: string; DATA?: R2Bucket },
  ctx: ExecutionContext,
  fetcher: typeof fetch = fetch,
  cache: Cache | null = typeof caches === 'undefined' ? null : caches.default,
): Promise<Response> {
  const q = parseQuery(new URL(request.url));
  if (typeof q === 'string') return jsonResponse({ error: q }, 400, 60);

  const cacheKey = new Request(
    `https://cache.stormchaser/webcams/v2/${q.lat},${q.lon},${q.radius}`,
  );
  const hit = await cache?.match(cacheKey);
  if (hit) return new Response(hit.body, hit);

  // Windy and the state DOT feeds in parallel; either may fail on its own.
  const [windy, dot] = await Promise.all([
    fetchWindy(q, env.WINDY_API_KEY, fetcher),
    dotCamerasNear(q.lat, q.lon, q.radius, ctx, fetcher, cache, env.DATA),
  ]);
  const origin = new URL(request.url).origin;
  const dotCams = dot
    .map((c) =>
      dotToWebcam(c, Math.round(distanceKm(q.lat, q.lon, c.lat, c.lon) * 10) / 10, origin),
    )
    .filter((c) => c.km <= q.radius)
    .sort((a, b) => a.km - b.km)
    // A city can have hundreds; the nearest are plenty (Windy adds up to 50 more).
    .slice(0, MAX_DOT);
  // Windy failing (not "no key": that just means state cameras only) is an error only when
  // there are no state cameras to show instead.
  if (!dotCams.length && typeof windy === 'number' && windy !== 0) {
    // Never pass Windy's body through: it could echo request details.
    const status = windy === 401 || windy === 403 ? 502 : 503;
    return jsonResponse({ error: `webcam service returned ${windy}` }, status, 30);
  }
  const windyCams = (typeof windy === 'number' ? [] : windy).filter(
    (w) => !dotCams.some((c) => distanceKm(w.lat, w.lon, c.lat, c.lon) < SAME_CAMERA_KM),
  );
  const webcams = [...dotCams, ...windyCams].sort((a, b) => a.km - b.km);
  const body: WebcamsResponse = { webcams, issued: new Date().toISOString() };
  const res = jsonResponse(body, 200, CACHE_SECONDS);
  if (cache) ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
