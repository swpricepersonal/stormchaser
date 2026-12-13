import { describe, expect, it } from 'vitest';
import {
  dayKey,
  handleEvents,
  handleLightning,
  handleSwaths,
  handleWind,
  parseTime,
  pickRun,
  type RunEntry,
} from '../src/events';

const run = (t: string, events: RunEntry['events'] = []): RunEntry => ({
  t,
  key: `runs/${t.slice(0, 10).replace(/-/g, '')}/${t.slice(11, 13)}${t.slice(14, 16)}Z.json`,
  events,
});

/** In-memory stand-in for the R2 bucket (plain, uncompressed JSON). */
function bucket(objects: Record<string, unknown>): R2Bucket {
  return {
    async get(key: string) {
      if (!(key in objects)) return null;
      return { body: new Response(JSON.stringify(objects[key])).body, httpMetadata: {} };
    },
  } as unknown as R2Bucket;
}

describe('pickRun', () => {
  const runs = [
    run('2013-05-20T19:50:00Z'),
    run('2013-05-20T20:00:00Z'),
    run('2013-05-20T20:10:00Z'),
  ];
  it('picks the newest run at or before t', () => {
    expect(pickRun(runs, Date.parse('2013-05-20T20:05:00Z'))?.t).toBe('2013-05-20T20:00:00Z');
    expect(pickRun(runs, Date.parse('2013-05-20T20:10:00Z'))?.t).toBe('2013-05-20T20:10:00Z');
  });
  it('never picks a future run, or one that is too old', () => {
    expect(pickRun(runs, Date.parse('2013-05-20T19:49:00Z'))).toBeUndefined();
    expect(pickRun(runs, Date.parse('2013-05-20T21:00:00Z'))).toBeUndefined();
  });
});

describe('helpers', () => {
  it('builds day index keys and parses zone-less times as UTC', () => {
    expect(dayKey(Date.parse('2013-05-20T23:59:00Z'))).toBe('index/20130520.json');
    expect(parseTime('2013-05-20T20:00')).toBe(Date.parse('2013-05-20T20:00:00Z'));
    expect(parseTime('nope')).toBeUndefined();
  });
});

describe('/events', () => {
  const ev = { id: 'E20130520-abc', name: 'Southern Plains tornadic storms', score: 0.9 };
  const data = bucket({
    'live/events.json': { valid_time: '2026-12-12T20:00:00Z', events: [] },
    'index/20130520.json': {
      runs: [
        run('2013-05-20T20:00:00Z', [['E20130520-abc', 0.8, 'active']]),
        run('2013-05-20T20:10:00Z', [['E20130520-abc', 0.9, 'active']]),
      ],
    },
    'runs/20130520/2000Z.json': { valid_time: '2013-05-20T20:00:00Z', events: [ev] },
    'runs/20130520/2010Z.json': { valid_time: '2013-05-20T20:10:00Z', events: [ev] },
  });
  const get = async (path: string) => {
    const res = await handleEvents(new URL('https://api.test' + path), data);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  it('serves live events without t', async () => {
    expect((await get('/events')).body.valid_time).toBe('2026-12-12T20:00:00Z');
  });
  it('serves the run in force at t', async () => {
    const { body } = await get('/events?t=2013-05-20T20:07Z');
    expect(body.valid_time).toBe('2013-05-20T20:00:00Z');
    expect((body.events as unknown[]).length).toBe(1);
  });
  it('returns an empty list when nothing was ingested near t', async () => {
    expect((await get('/events?t=2014-01-01T00:00Z')).body).toEqual({
      valid_time: null,
      events: [],
    });
  });
  it('serves one event and 404s unknown ones', async () => {
    expect(
      ((await get('/events/E20130520-abc?t=2013-05-20T20:10Z')).body.event as { id: string }).id,
    ).toBe('E20130520-abc');
    expect((await get('/events/E0?t=2013-05-20T20:10Z')).status).toBe(404);
  });
  it('serves score history', async () => {
    const { body } = await get(
      '/events/E20130520-abc/history?from=2013-05-20T19:00Z&to=2013-05-20T21:00Z',
    );
    expect(body.points).toEqual([
      { t: '2013-05-20T20:00:00Z', score: 0.8, status: 'active' },
      { t: '2013-05-20T20:10:00Z', score: 0.9, status: 'active' },
    ]);
  });
  it('rejects bad input', async () => {
    expect((await get('/events?t=garbage')).status).toBe(400);
    expect((await get('/events/a%20b')).status).toBe(400);
  });
});

describe('/lightning', () => {
  const data = bucket({
    'live/lightning.json': { valid_time: '2026-12-12T20:00:00Z', bins: {} },
    'index/20211211.json': { runs: [run('2021-12-11T03:20:00Z')] },
    'runs/20211211/0320Z.lightning.json': {
      valid_time: '2021-12-11T03:20:00Z',
      bins: { '2021-12-11T03:15:00Z': [[36.7, -88.6, 12]] },
    },
  });
  const get = async (path: string) =>
    (await handleLightning(new URL('https://api.test' + path), data)).json();
  it('serves the run in force at t, or live', async () => {
    expect(await get('/lightning?t=2021-12-11T03:25Z')).toMatchObject({
      valid_time: '2021-12-11T03:20:00Z',
    });
    expect(await get('/lightning')).toMatchObject({ valid_time: '2026-12-12T20:00:00Z' });
    expect(await get('/lightning?t=2010-01-01T00:00Z')).toEqual({ valid_time: null, bins: {} });
  });
});

describe('/swaths', () => {
  const data = bucket({
    'index/20240507.json': { runs: [run('2024-05-07T03:00:00Z')] },
    'runs/20240507/0300Z.swaths.json': {
      valid_time: '2024-05-07T03:00:00Z',
      events: { E1: { window_min: 120, rot: { key: 'swaths/20240507/0300Z/E1-rot.png' } } },
    },
  });
  const get = async (path: string) =>
    (await handleSwaths(new URL('https://api.test' + path), data)).json();
  it('serves the swath index of the run in force, empty without one', async () => {
    expect(await get('/swaths?t=2024-05-07T03:05Z')).toMatchObject({
      events: { E1: { window_min: 120 } },
    });
    expect(await get('/swaths')).toEqual({ valid_time: null, events: {} });
  });
});

describe('/wind', () => {
  const data = bucket({
    'wind/20240507/02Z.json': { valid_time: '2024-05-07T02:00:00Z', levels: {} },
  });
  const get = async (path: string) =>
    (await handleWind(new URL('https://api.test' + path), data)).json();
  it('serves the newest wind hour at or before t, up to 3 h old', async () => {
    expect(await get('/wind?t=2024-05-07T03:40Z')).toMatchObject({
      valid_time: '2024-05-07T02:00:00Z',
    });
    expect(await get('/wind?t=2024-05-07T06:10Z')).toEqual({ valid_time: null, levels: {} });
    expect(await get('/wind?t=2024-05-07T01:10Z')).toEqual({ valid_time: null, levels: {} });
  });
});
