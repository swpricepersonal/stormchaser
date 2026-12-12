export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

/** Floors a time (ms) to a multiple of `stepMin` minutes. */
export function floorTo(t: number, stepMin: number): number {
  const step = stepMin * MINUTE;
  return Math.floor(t / step) * step;
}

export function clamp(t: number, [a, b]: readonly [number, number]): number {
  return Math.min(b, Math.max(a, t));
}

/** `2013-05-20T20:00:00Z` */
export const isoSeconds = (t: number) => new Date(t).toISOString().slice(0, 19) + 'Z';
/** `2013-05-20T20:00Z` (IEM sbw / API style) */
export const isoMinutes = (t: number) => new Date(t).toISOString().slice(0, 16) + 'Z';
/** `201305202000` (IEM compact style) */
export const compact = (t: number) => isoMinutes(t).replace(/[-:TZ]/g, '');
/** `2013-05-20` */
export const isoDate = (t: number) => new Date(t).toISOString().slice(0, 10);

/** `20:03Z` */
export const hhmmZ = (t: number) => new Date(t).toISOString().slice(11, 16) + 'Z';
/** `Mon 20 May 2013` */
export function dayLabel(t: number): string {
  return new Date(t).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Parses ISO-8601; a missing zone means UTC. Returns NaN when invalid. */
export function parseTime(s: string | null | undefined): number {
  if (!s) return NaN;
  const hasZone = /[zZ]|[+-]\d\d:?\d\d$/.test(s);
  return Date.parse(hasZone ? s : s + 'Z');
}

/** Parses an ISO-8601 duration like PT10M or PT1H. Returns ms. */
export function parseDuration(s: string): number {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(s);
  if (!m) return NaN;
  const [, d, h, mi, se] = m.map((x) => Number(x ?? 0));
  return (((d! * 24 + h!) * 60 + mi!) * 60 + se!) * 1000;
}
