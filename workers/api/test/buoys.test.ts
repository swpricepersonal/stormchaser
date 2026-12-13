import { describe, expect, it } from 'vitest';
import { bytesNeeded, handleBuoys, nearest, parseObs, parseStations } from '../src/buoys';

const XML = `<?xml version="1.0" encoding="utf-8"?><stations created="x" count="3">
  <station id="42001" lat="25.926" lon="-89.662" elev="0" name="MID GULF - 180 nm South of Southwest Pass, LA" owner="NDBC" pgm="NDBC Meteorological/Ocean" type="buoy" met="y" currents="n" waterquality="n" dart="n"/>
  <station id="burl1" lat="28.905" lon="-89.428" elev="7" name="Southwest Pass, LA" owner="NDBC" pgm="NDBC Meteorological/Ocean" type="fixed" met="y" currents="n" waterquality="n" dart="n"/>
  <station id="42407" lat="15.3" lon="-68.2" name="DART" owner="NDBC" pgm="Tsunami" type="dart" met="n" currents="n" waterquality="n" dart="y"/>
</stations>`;

const NOW = Date.UTC(2026, 11, 13, 1, 5);
const TXT = `#YY  MM DD hh mm WDIR WSPD GST  WVHT   DPD   APD MWD   PRES  ATMP  WTMP  DEWP  VIS PTDY  TIDE
#yr  mo dy hr mn degT m/s  m/s     m   sec   sec degT   hPa  degC  degC  degC  nmi  hPa    ft
2026 12 13 01 00 130 10.0 12.0    MM    MM    MM  MM 1015.1  25.7  25.1  22.4   MM -0.3    MM
2026 12 13 00 50 130  9.0 12.0   1.5     6   4.6 132 1014.9  25.0  25.1  22.4   MM   MM    MM
2026 12 12 21 50 120  8.0 11.0   1.4     6   4.6 132 1014.0  24.0  25.1  22.0   MM   MM    MM
2026 12 12 21 40 120  8.0 11.0   1.4     6   4.6 132 1014.0  24.0  25.1  22.0   MM   MM    MM
2026 12 12 21 30 120  8.0 1`;

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
function memCache(): Cache {
  const m = new Map<string, Response>();
  return {
    // Like the Workers cache, hits have immutable headers.
    match: async (r: Request) => {
      const hit = m.get(r.url)?.clone();
      if (!hit) return undefined;
      const frozen = new Response(hit.body, hit);
      Object.defineProperty(frozen, 'headers', {
        value: new Proxy(frozen.headers, {
          get: (h, k) =>
            k === 'set'
              ? () => {
                  throw new TypeError('immutable');
                }
              : (Reflect.get(h, k).bind?.(h) ?? Reflect.get(h, k)),
        }),
      });
      return frozen;
    },
    put: async (r: Request, res: Response) => void m.set(r.url, res.clone()),
  } as unknown as Cache;
}

describe('buoys', () => {
  it('keeps stations with weather sensors', () => {
    const s = parseStations(XML);
    expect(s.map((x) => x.id)).toEqual(['42001', 'BURL1']);
    expect(s[1]).toMatchObject({ name: 'Southwest Pass, LA', type: 'fixed', lat: 28.905 });
  });

  it('sorts by distance within the radius', () => {
    const s = nearest(parseStations(XML), 29.0, -89.5, 200);
    expect(s.map((x) => x.id)).toEqual(['BURL1']);
    expect(s[0]!.km).toBeLessThan(15);
  });

  it('converts readings to ASOS units, oldest first, within the window', () => {
    const obs = parseObs(TXT, Date.UTC(2026, 11, 12, 21, 45), NOW);
    expect(obs.map((o) => new Date(o.t).toISOString().slice(11, 16))).toEqual([
      '21:50',
      '00:50',
      '01:00',
    ]);
    expect(obs[2]).toEqual({
      t: Date.UTC(2026, 11, 13, 1, 0),
      drct: 130,
      sknt: 19.4,
      gust: 23.3,
      mslp: 1015.1,
      tmpf: 78.3,
      wtmp: 77.2,
      dwpf: 72.3,
    });
    expect(obs[1]!.wvht).toBe(4.9);
  });

  it('reads only the bytes a window needs', () => {
    expect(bytesNeeded(NOW - 3 * 3_600_000, NOW)).toBeLessThan(4000);
  });

  it('serves nearest stations and trimmed readings, using a range request', async () => {
    const calls: { url: string; range?: string }[] = [];
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, range: (init?.headers as Record<string, string> | undefined)?.Range });
      if (url.endsWith('activestations.xml')) return new Response(XML);
      if (url.endsWith('/42001.txt')) return new Response(TXT, { status: 206 });
      return new Response('nope', { status: 404 });
    }) as typeof fetch;
    const cache = memCache();
    const list = await handleBuoys(
      new Request('https://x/buoys?lat=26&lon=-89.7'),
      ctx,
      fetcher,
      cache,
      NOW,
    );
    expect(((await list.json()) as { buoys: { id: string }[] }).buoys[0]!.id).toBe('42001');

    const obs = await handleBuoys(
      new Request(`https://x/buoys/42001/obs?from=${NOW - 3 * 3_600_000}&to=${NOW}`),
      ctx,
      fetcher,
      cache,
      NOW,
    );
    expect(((await obs.json()) as { obs: unknown[] }).obs).toHaveLength(2); // 01:00 and 00:50 (window starts 22:00)
    expect(calls.find((c) => c.url.endsWith('42001.txt'))!.range).toMatch(/^bytes=0-\d+$/);

    const again = await handleBuoys(
      new Request(`https://x/buoys/42001/obs?from=${NOW - 3 * 3_600_000}&to=${NOW}`),
      ctx,
      fetcher,
      cache,
      NOW,
    );
    again.headers.set('Access-Control-Allow-Origin', '*'); // what index.ts does
    expect(((await again.json()) as { obs: unknown[] }).obs).toHaveLength(2);

    const missing = await handleBuoys(
      new Request(`https://x/buoys/ZZZZ1/obs?to=${NOW}`),
      ctx,
      fetcher,
      cache,
      NOW,
    );
    expect(await missing.json()).toEqual({ obs: [] });
  });

  it('returns no readings beyond the 45 days NDBC keeps, without fetching', async () => {
    let fetched = false;
    const fetcher = (async () => {
      fetched = true;
      return new Response('');
    }) as unknown as typeof fetch;
    const old = NOW - 60 * 86_400_000;
    const r = await handleBuoys(
      new Request(`https://x/buoys/42001/obs?from=${old}&to=${old + 3_600_000}`),
      ctx,
      fetcher,
      memCache(),
      NOW,
    );
    expect(await r.json()).toEqual({ obs: [] });
    expect(fetched).toBe(false);
  });

  it('rejects bad input', async () => {
    const f = (async () => new Response(XML)) as unknown as typeof fetch;
    expect(
      (await handleBuoys(new Request('https://x/buoys?lat=abc'), ctx, f, memCache(), NOW)).status,
    ).toBe(400);
    expect(
      (await handleBuoys(new Request('https://x/buoys?lon=-89'), ctx, f, memCache(), NOW)).status,
    ).toBe(400);
    expect(
      (await handleBuoys(new Request('https://x/buoys/42001/nope'), ctx, f, memCache(), NOW))
        .status,
    ).toBe(404);
  });
});
