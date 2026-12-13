import { ASOS_EXTENTS } from './states';

const R = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Initial bearing from point 1 to point 2, degrees clockwise from north. */
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x =
    Math.cos(rad(lat1)) * Math.sin(rad(lat2)) -
    Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const HOUR = 3_600_000;

/**
 * Local dates (YYYY-MM-DD) whose IEM files hold observations in [start, end]. US local time is
 * UTC-4 to UTC-10, so a UTC instant falls on the local date of (instant - 4..10 h).
 */
export function datesCovering(start: number, end: number): string[] {
  const out = new Set<string>();
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  for (let t = start - 10 * HOUR; t <= end - 4 * HOUR; t += 6 * HOUR) out.add(day(t));
  out.add(day(end - 4 * HOUR));
  return [...out];
}

/** States whose ASOS stations could lie within `km` of a point (nearest point of each extent). */
export function statesNear(lat: number, lon: number, km: number): string[] {
  return Object.entries(ASOS_EXTENTS)
    .filter(([, [w, s, e, n]]) => {
      const cl = Math.min(Math.max(lat, s), n);
      const co = Math.min(Math.max(lon, w), e);
      return distanceKm(lat, lon, cl, co) <= km;
    })
    .map(([st]) => st);
}
