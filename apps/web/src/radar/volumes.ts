/**
 * Finding the Level II volume to show: the radar nearest the storm, and that radar's newest
 * volume at or before the clock time, from the `unidata-nexrad-level2` archive bucket (CORS,
 * files appear a few minutes after each volume ends).
 */
import { distanceKm } from '../stations/geo';
import { NEXRAD_SITES } from './sites';

export const BUCKET = 'https://unidata-nexrad-level2.s3.amazonaws.com';
/** Beyond this the lowest beam is above ~4 km and the 3D view gets coarse. */
export const MAX_SITE_KM = 230;
/** A volume older than this at the clock time is not shown (radar down or data gap). */
export const MAX_VOLUME_AGE_MS = 15 * 60_000;
const DAY = 86_400_000;

export interface RadarSite {
  id: string;
  icao: string;
  lat: number;
  lon: number;
  elevationM: number;
  km: number;
}

export interface Volume {
  key: string;
  url: string;
  t: number;
}

/** Level II ICAO for an IEM/NWS radar id: K for CONUS, P for Alaska/Hawaii/Guam, T for PR. */
export function icaoFor(id: string): string {
  if (id.length === 4) return id;
  if (id === 'JUA') return 'TJUA';
  const site = NEXRAD_SITES[id];
  if (id === 'GUA' || (site && (site[0] > 50 || site[1] < -150))) return `P${id}`;
  return `K${id}`;
}

/** The radar nearest a point, within MAX_SITE_KM. */
export function nearestSite(lat: number, lon: number): RadarSite | null {
  let best: RadarSite | null = null;
  for (const [id, [slat, slon, el]] of Object.entries(NEXRAD_SITES)) {
    const km = distanceKm(lat, lon, slat, slon);
    if (km <= MAX_SITE_KM && (!best || km < best.km))
      best = { id, icao: icaoFor(id), lat: slat, lon: slon, elevationM: el, km };
  }
  return best;
}

const NAME = /\/([A-Z]{4})(\d{8})_(\d{6})(?:_V\d\d)?(?:\.gz)?$/;

/** Volume files from a bucket listing (skips `_MDM` metadata files), oldest first. */
export function parseListing(xml: string): Volume[] {
  const out: Volume[] = [];
  for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) {
    const key = m[1]!;
    const n = NAME.exec(key);
    if (!n) continue;
    const [, , d, hms] = n;
    const t = Date.UTC(
      +d!.slice(0, 4),
      +d!.slice(4, 6) - 1,
      +d!.slice(6, 8),
      +hms!.slice(0, 2),
      +hms!.slice(2, 4),
      +hms!.slice(4, 6),
    );
    out.push({ key, url: `${BUCKET}/${key}`, t });
  }
  return out.sort((a, b) => a.t - b.t);
}

const listings = new Map<string, { at: number; p: Promise<Volume[]> }>();

function listDay(icao: string, day: number): Promise<Volume[]> {
  const d = new Date(day);
  const prefix = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(
    d.getUTCDate(),
  ).padStart(2, '0')}/${icao}/`;
  const today = Date.now() - day < DAY;
  const hit = listings.get(prefix);
  // Today's listing grows every ~5 min; past days never change.
  if (hit && (!today || Date.now() - hit.at < 2 * 60_000)) return hit.p;
  const p = fetch(`${BUCKET}/?list-type=2&prefix=${prefix}`)
    .then((r) => (r.ok ? r.text() : ''))
    .then(parseListing)
    .catch(() => {
      listings.delete(prefix);
      return [];
    });
  listings.set(prefix, { at: Date.now(), p });
  return p;
}

/** Newest volume starting at or before t (within MAX_VOLUME_AGE_MS), or null. */
export function pickVolume(volumes: Volume[], t: number): Volume | null {
  let best: Volume | null = null;
  for (const v of volumes) if (v.t <= t && (!best || v.t > best.t)) best = v;
  return best && t - best.t <= MAX_VOLUME_AGE_MS ? best : null;
}

export async function volumeAt(icao: string, t: number): Promise<Volume | null> {
  const day = Math.floor(t / DAY) * DAY;
  const today = await listDay(icao, day);
  const v = pickVolume(today, t);
  if (v || t - day > MAX_VOLUME_AGE_MS) return v;
  return pickVolume([...(await listDay(icao, day - DAY)), ...today], t);
}
