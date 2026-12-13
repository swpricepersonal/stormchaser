import { distanceKm } from '../stations/geo';
import { RAOB_SITES } from './raobSites';

/**
 * Observed weather-balloon soundings from the Iowa Environmental Mesonet
 * (mesonet.agron.iastate.edu/json/raob.py, CORS-enabled). Launches are at 00Z and 12Z, plus
 * special 18Z/06Z launches on big severe days; data arrive about 1.5 h after launch.
 */
export interface Level {
  pres: number; // hPa
  hght: number; // m above sea level
  tmpc: number | null;
  dwpc: number | null;
  drct: number | null;
  sknt: number | null;
}

export interface Sounding {
  station: string;
  valid: string;
  distKm: number;
  levels: Level[];
}

const HOUR = 3_600_000;
const MAX_SITE_KM = 500;
/** A launch is usable this long after its nominal time... */
const READY_AFTER = 1.5 * HOUR;
/** ...and stale this long after. */
const MAX_AGE = 18 * HOUR;

export function nearestSites(lat: number, lon: number, n = 2) {
  return Object.entries(RAOB_SITES)
    .map(([id, [la, lo]]) => ({ id, km: distanceKm(lat, lon, la, lo) }))
    .filter((s) => s.km <= MAX_SITE_KM)
    .sort((a, b) => a.km - b.km)
    .slice(0, n);
}

/** Nominal launch times to try, newest first: 6-hourly (specials) back to MAX_AGE. */
export function launchTimes(t: number, live: boolean): number[] {
  const out: number[] = [];
  const last = Math.floor((t - (live ? READY_AFTER : 0)) / (6 * HOUR)) * 6 * HOUR;
  for (let s = last; t - s <= MAX_AGE; s -= 6 * HOUR) out.push(s);
  return out;
}

const stamp = (t: number) => new Date(t).toISOString().slice(0, 16).replace(/[-:T]/g, '');
const cache = new Map<string, Promise<Level[] | null>>();

function fetchProfile(station: string, t: number): Promise<Level[] | null> {
  const key = `${station}-${t}`;
  let p = cache.get(key);
  if (!p) {
    p = fetch(
      `https://mesonet.agron.iastate.edu/json/raob.py?ts=${stamp(t)}&station=${station}`,
    ).then(async (r) => {
      if (!r.ok) throw new Error(`IEM ${r.status}`);
      const j = (await r.json()) as { profiles: { profile: Level[] }[] };
      const levels = j.profiles[0]?.profile ?? [];
      return levels.length > 5 ? levels : null;
    });
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

/** The newest sounding at or before t from the nearest site that has one. */
export async function soundingFor(
  lat: number,
  lon: number,
  t: number,
  live: boolean,
): Promise<Sounding | null> {
  for (const site of nearestSites(lat, lon)) {
    for (const nominal of launchTimes(t, live)) {
      const levels = await fetchProfile(site.id, nominal);
      if (levels) {
        return {
          station: site.id,
          valid: new Date(nominal).toISOString(),
          distKm: Math.round(site.km),
          levels,
        };
      }
    }
  }
  return null;
}

// --- Thermodynamics (Bolton 1980; pseudo-adiabatic parcel) ---

const RD = 287.04;
const CP = 1005.7;
const LV = 2.501e6;
const EPS = 0.622;
const G = 9.81;
const K = 273.15;

/** Saturation vapour pressure, hPa. */
export const esat = (tc: number) => 6.112 * Math.exp((17.67 * tc) / (tc + 243.5));
/** Saturation mixing ratio, kg/kg. */
export const rsat = (tc: number, p: number) => (EPS * esat(tc)) / (p - esat(tc));

/** Lifting condensation level of a parcel (Bolton): {p (hPa), tc (°C)}. */
export function lcl(tc: number, dc: number, p: number): { p: number; tc: number } {
  const t = tc + K;
  const td = dc + K;
  const tl = 1 / (1 / (td - 56) + Math.log(t / td) / 800) + 56;
  return { p: p * Math.pow(tl / t, CP / RD), tc: tl - K };
}

/** Temperature (°C) after lifting a saturated parcel from p0 to p1 (hPa) along a moist adiabat. */
export function moistLift(tc: number, p0: number, p1: number): number {
  let t = tc + K;
  const steps = Math.max(1, Math.ceil(Math.abs(p0 - p1) / 2));
  const dp = (p1 - p0) / steps;
  let p = p0;
  for (let i = 0; i < steps; i++) {
    const rs = rsat(t - K, p);
    const dTdp = (RD * t + LV * rs) / (p * (CP + (LV * LV * rs * EPS) / (RD * t * t)));
    t += dTdp * dp;
    p += dp;
  }
  return t - K;
}

/** Parcel temperature (°C) at pressure p for a surface parcel (tc, dc, p0). */
export function parcelAt(tc: number, dc: number, p0: number, p: number): number {
  const l = lcl(tc, dc, p0);
  if (p >= l.p) return (tc + K) * Math.pow(p / p0, RD / CP) - K;
  return moistLift(l.tc, l.p, p);
}

const usable = (l: Level): l is Level & { tmpc: number } => l.tmpc !== null && l.hght !== null;

export interface Indices {
  sbcape: number; // J/kg
  sbcin: number; // J/kg (≤ 0)
  lclM: number; // m above ground
  shear01: number | null; // kt
  shear06: number | null; // kt
}

function windAt(levels: Level[], h: number): [number, number] | null {
  const w = levels.filter((l) => l.drct !== null && l.sknt !== null);
  for (let i = 1; i < w.length; i++) {
    const a = w[i - 1]!;
    const b = w[i]!;
    if (a.hght <= h && b.hght >= h) {
      const f = b.hght === a.hght ? 0 : (h - a.hght) / (b.hght - a.hght);
      const uv = (l: Level) => {
        const r = (l.drct! * Math.PI) / 180;
        return [-l.sknt! * Math.sin(r), -l.sknt! * Math.cos(r)];
      };
      const [ua, va] = uv(a);
      const [ub, vb] = uv(b);
      return [ua! + f * (ub! - ua!), va! + f * (vb! - va!)];
    }
  }
  return null;
}

/** Surface-based CAPE/CIN, LCL height and bulk shear from a sounding. */
export function indices(levels: Level[]): Indices | null {
  const prof = levels.filter(usable).sort((a, b) => b.pres - a.pres);
  const sfc = prof.find((l) => l.dwpc !== null);
  if (!sfc || prof.length < 5) return null;
  const tp = (p: number) => parcelAt(sfc.tmpc, sfc.dwpc!, sfc.pres, p);
  let cape = 0;
  let cin = 0;
  let lfcFound = false;
  for (let i = 1; i < prof.length; i++) {
    const a = prof[i - 1]!;
    const b = prof[i]!;
    if (b.pres < 100) break;
    const dz = b.hght - a.hght;
    const ba = (tp(a.pres) - a.tmpc) / (a.tmpc + K);
    const bb = (tp(b.pres) - b.tmpc) / (b.tmpc + K);
    const e = (G * (ba + bb) * dz) / 2;
    if (e > 0) {
      cape += e;
      lfcFound = true;
    } else if (!lfcFound) cin += e;
  }
  const l = lcl(sfc.tmpc, sfc.dwpc!, sfc.pres);
  const lclLevel = prof.find((x) => x.pres <= l.p);
  const shear = (top: number) => {
    const lo = windAt(levels, sfc.hght + 10);
    const hi = windAt(levels, sfc.hght + top);
    return lo && hi ? Math.round(Math.hypot(hi[0] - lo[0], hi[1] - lo[1])) : null;
  };
  return {
    sbcape: Math.round(cape),
    sbcin: Math.round(cin),
    lclM: lclLevel ? Math.round(lclLevel.hght - sfc.hght) : 0,
    shear01: shear(1000),
    shear06: shear(6000),
  };
}
