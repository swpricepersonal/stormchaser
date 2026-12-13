import { describe, expect, it } from 'vitest';
import { handleWebcams, normalizeWebcam, parseQuery, windyRequestUrl } from '../src/webcams';

const SAMPLE = {
  total: 2,
  webcams: [
    {
      webcamId: 1700000001,
      title: 'Norman: Main St',
      status: 'active',
      lastUpdatedOn: '2026-12-12T18:40:00.000Z',
      images: {
        current: {
          icon: 'https://imgproxy.windy.com/icon.jpg?token=a',
          thumbnail: 'https://imgproxy.windy.com/thumb.jpg?token=a',
          preview: 'https://imgproxy.windy.com/preview.jpg?token=a',
        },
        sizes: { preview: { width: 400, height: 224 } },
      },
      location: {
        city: 'Norman',
        region: 'Oklahoma',
        region_code: 'US.OK',
        latitude: 35.22,
        longitude: -97.44,
      },
      player: { day: 'https://webcams.windy.com/webcams/public/embed/player/1700000001/day' },
      urls: { detail: 'https://www.windy.com/webcams/1700000001' },
    },
    {
      webcamId: 2,
      title: 'Offline',
      status: 'inactive',
      location: { latitude: 35, longitude: -97 },
    },
    { webcamId: 3, title: 'Far', location: { latitude: 36.5, longitude: -97.5 }, images: {} },
  ],
};

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

describe('webcams', () => {
  it('parses and rounds queries, capping the radius', () => {
    expect(parseQuery(new URL('https://x/webcams?lat=35.234&lon=-97.461&radius=900'))).toEqual({
      lat: 35.2,
      lon: -97.5,
      radius: 250,
    });
    expect(parseQuery(new URL('https://x/webcams?lat=abc&lon=1'))).toBe('bad lat');
    expect(parseQuery(new URL('https://x/webcams?lat=1'))).toBe('bad lon');
  });

  it('builds the Windy nearby request', () => {
    const u = new URL(windyRequestUrl(35.2, -97.5, 60));
    expect(u.searchParams.get('nearby')).toBe('35.2,-97.5,60');
    expect(u.searchParams.get('include')).toBe('images,location,player,urls');
  });

  it('normalizes a webcam and skips inactive ones', () => {
    const w = normalizeWebcam(SAMPLE.webcams[0], 35.2, -97.5);
    expect(w).toMatchObject({
      id: '1700000001',
      place: 'Norman, US.OK',
      preview: 'https://imgproxy.windy.com/preview.jpg?token=a',
      previewSize: { width: 400, height: 224 },
      page: 'https://www.windy.com/webcams/1700000001',
    });
    expect(w!.km).toBeGreaterThan(0);
    expect(normalizeWebcam(SAMPLE.webcams[1], 35, -97)).toBeNull();
  });

  it('without a key never calls Windy and lists only state cameras', async () => {
    let called = false;
    const res = await handleWebcams(
      new Request('https://x/webcams?lat=35&lon=-97'),
      {},
      ctx,
      (async (url: string) => {
        if (url.includes('windy')) called = true;
        return new Response('{}');
      }) as typeof fetch,
      null,
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { webcams: unknown[] }).webcams).toEqual([]);
    expect(called).toBe(false);
  });

  it('sends the key as a header and returns webcams sorted by distance', async () => {
    let sent: Headers | undefined;
    const res = await handleWebcams(
      new Request('https://x/webcams?lat=35.2&lon=-97.5&radius=200'),
      { WINDY_API_KEY: 'test-key' },
      ctx,
      (async (url: string, init?: RequestInit) => {
        if (!url.includes('windy.com')) return Response.json({});
        sent = new Headers(init?.headers);
        return Response.json(SAMPLE);
      }) as typeof fetch,
      null,
    );
    expect(sent?.get('x-windy-api-key')).toBe('test-key');
    const body = (await res.json()) as { webcams: { id: string }[] };
    expect(body.webcams.map((w) => w.id)).toEqual(['1700000001', '3']);
    expect(JSON.stringify(body)).not.toContain('test-key');
  });

  it('hides upstream error bodies', async () => {
    const res = await handleWebcams(
      new Request('https://x/webcams?lat=35&lon=-97'),
      { WINDY_API_KEY: 'k' },
      ctx,
      (async () => new Response('secret detail', { status: 401 })) as typeof fetch,
      null,
    );
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain('secret');
  });
});
