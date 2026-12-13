/**
 * Storm events API over the ingest output in R2 (see ingest/cli.py):
 *   live/events.json            newest run
 *   runs/YYYYMMDD/HHMMZ.json    every run (live and replay backfills)
 *   index/YYYYMMDD.json         {runs: [{t, key, events: [[id, score, status]]}]}
 *
 *   GET /events[?t=ISO]           events at time t (newest run at or before t, ≤ 30 min old)
 *   GET /events/:id[?t=ISO]       one event, full detail
 *   GET /events/:id/history?from=&to=   score/status per run (≤ 3 days)
 *   GET /lightning[?t=ISO]        gridded GLM flashes of the same run (last 10-15 min)
 *   GET /swaths[?t=ISO]           MRMS rotation/hail swath images per event, same run
 *   GET /wind[?t=ISO]             GFS wind texture metadata for the hour (≤ 3 h old)
 */

export interface RunEntry {
  t: string;
  key: string;
  events: [string, number, string][];
}
export interface DayIndex {
  runs: RunEntry[];
}

export const MAX_RUN_AGE_MS = 30 * 60_000;
const DAY_MS = 86_400_000;
const MAX_HISTORY_MS = 3 * DAY_MS;

export const dayKey = (t: number) =>
  `index/${new Date(t).toISOString().slice(0, 10).replace(/-/g, '')}.json`;

/** Newest run at or before `t`, if it is recent enough. `runs` must be sorted by time. */
export function pickRun(
  runs: RunEntry[],
  t: number,
  maxAgeMs = MAX_RUN_AGE_MS,
): RunEntry | undefined {
  for (let i = runs.length - 1; i >= 0; i--) {
    const rt = Date.parse(runs[i]!.t);
    if (rt <= t) return t - rt <= maxAgeMs ? runs[i] : undefined;
  }
  return undefined;
}

export function parseTime(s: string | null): number | undefined {
  if (!s) return undefined;
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z');
  return Number.isFinite(t) ? t : undefined;
}

/** Reads a JSON object from R2, undoing the gzip that ingest applies. */
export async function readJson<T>(bucket: R2Bucket, key: string): Promise<T | undefined> {
  const obj = await bucket.get(key);
  if (!obj) return undefined;
  let stream: ReadableStream = obj.body;
  if (obj.httpMetadata?.contentEncoding === 'gzip') {
    stream = stream.pipeThrough(new DecompressionStream('gzip'));
  }
  return JSON.parse(await new Response(stream).text()) as T;
}

async function runAt(bucket: R2Bucket, t: number): Promise<RunEntry | undefined> {
  // A run from late the previous day can still be the newest one shortly after midnight.
  for (const day of [t, t - MAX_RUN_AGE_MS]) {
    const index = await readJson<DayIndex>(bucket, dayKey(day));
    const run = index && pickRun(index.runs, t);
    if (run) return run;
    if (dayKey(day) === dayKey(t - MAX_RUN_AGE_MS)) break;
  }
  return undefined;
}

interface EventsFile {
  valid_time: string;
  events: { id: string }[];
}

const json = (body: unknown, status = 200, cacheSeconds = 60) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': `public, max-age=${cacheSeconds}`,
    },
  });

export async function handleEvents(url: URL, bucket: R2Bucket): Promise<Response> {
  const parts = url.pathname.split('/').filter(Boolean); // ['events', id?, 'history'?]
  const id = parts[1];
  const tParam = url.searchParams.get('t');
  const t = parseTime(tParam);
  if (tParam && t === undefined) return json({ error: 'bad t' }, 400);
  if (id && !/^[\w-]+$/.test(id)) return json({ error: 'bad id' }, 400);

  if (id && parts[2] === 'history') {
    const to = parseTime(url.searchParams.get('to')) ?? Date.now();
    const from = parseTime(url.searchParams.get('from')) ?? to - DAY_MS;
    if (to - from > MAX_HISTORY_MS || from > to) return json({ error: 'range too long' }, 400);
    const points: { t: string; score: number; status: string }[] = [];
    const days = new Set<string>();
    for (let d = from; d <= to + DAY_MS; d += DAY_MS) days.add(dayKey(Math.min(d, to)));
    for (const key of days) {
      const index = await readJson<DayIndex>(bucket, key);
      for (const r of index?.runs ?? []) {
        const rt = Date.parse(r.t);
        const e = rt >= from && rt <= to && r.events.find(([eid]) => eid === id);
        if (e) points.push({ t: r.t, score: e[1], status: e[2] });
      }
    }
    return json({ id, points });
  }
  if (parts.length > (id ? 2 : 1)) return json({ error: 'not found' }, 404);

  let file: EventsFile | undefined;
  if (t === undefined) {
    file = await readJson<EventsFile>(bucket, 'live/events.json');
  } else {
    const run = await runAt(bucket, t);
    file = run ? await readJson<EventsFile>(bucket, run.key) : undefined;
  }
  // Past runs never change, so they can be cached for long.
  const cache = t !== undefined && t < Date.now() - 3600_000 ? 3600 : 60;
  if (!id) return json(file ?? { valid_time: null, events: [] }, 200, file ? cache : 30);
  const event = file?.events.find((e) => e.id === id);
  return event
    ? json({ valid_time: file!.valid_time, event }, 200, cache)
    : json({ error: 'not found' }, 404, 30);
}

/**
 * A per-run side file (`runs/.../HHMMZ.<suffix>.json`, live copy `live/<suffix>.json`) for the
 * run in force at `t`.
 */
async function handleRunFile(
  url: URL,
  bucket: R2Bucket,
  suffix: string,
  empty: Record<string, unknown>,
): Promise<Response> {
  const tParam = url.searchParams.get('t');
  const t = parseTime(tParam);
  if (tParam && t === undefined) return json({ error: 'bad t' }, 400);
  let key = `live/${suffix}.json`;
  if (t !== undefined) {
    const run = await runAt(bucket, t);
    if (!run) return json({ valid_time: null, ...empty }, 200, 30);
    key = run.key.replace(/\.json$/, `.${suffix}.json`);
  }
  const file = await readJson<{ valid_time: string }>(bucket, key);
  const cache = t !== undefined && t < Date.now() - 3600_000 ? 3600 : 60;
  return json(file ?? { valid_time: null, ...empty }, 200, file ? cache : 30);
}

/** Gridded GLM flashes published with each run (`runs/.../HHMMZ.lightning.json`). */
export const handleLightning = (url: URL, bucket: R2Bucket) =>
  handleRunFile(url, bucket, 'lightning', { bins: {} });

/**
 * MRMS rotation-track and hail swath images per event (`runs/.../HHMMZ.swaths.json`); the PNGs
 * themselves are served from /data/swaths/....
 */
export const handleSwaths = (url: URL, bucket: R2Bucket) =>
  handleRunFile(url, bucket, 'swaths', { events: {} });

const HOUR_MS = 3_600_000;
/** Use a wind hour up to this old (the first run of an hour may not have written it yet). */
const MAX_WIND_AGE_H = 3;

export const windKey = (t: number) => {
  const iso = new Date(t).toISOString();
  return `wind/${iso.slice(0, 10).replace(/-/g, '')}/${iso.slice(11, 13)}Z.json`;
};

/**
 * GFS wind textures (ingest sources/wind.py): metadata for the newest hour at or before t
 * (default now), up to 3 h old. PNGs are served from /data/wind/....
 */
export async function handleWind(url: URL, bucket: R2Bucket): Promise<Response> {
  const tParam = url.searchParams.get('t');
  const t = parseTime(tParam);
  if (tParam && t === undefined) return json({ error: 'bad t' }, 400);
  const at = Math.floor((t ?? Date.now()) / HOUR_MS) * HOUR_MS;
  for (let h = 0; h <= MAX_WIND_AGE_H; h++) {
    const meta = await readJson<{ valid_time: string }>(bucket, windKey(at - h * HOUR_MS));
    if (meta) {
      const past = t !== undefined && t < Date.now() - 6 * HOUR_MS;
      return json(meta, 200, past ? 86400 : 300);
    }
  }
  return json({ valid_time: null, levels: {} }, 200, 60);
}
