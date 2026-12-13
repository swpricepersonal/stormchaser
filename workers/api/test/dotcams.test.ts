import { describe, expect, it } from 'vitest';
import { dotCamerasNear, handleTxImage, parseKansas, parseTxDistrict } from '../src/dotcams';
import { handleWebcams } from '../src/webcams';

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

const TX = {
  roadwayCctvStatuses: {
    'IH-20': [
      {
        icd_Id: 'ATL.IH20.GREGG.CL',
        name: 'ATL.IH20.GREGG.CL',
        latitude: 32.46,
        longitude: -94.69,
        hasSnapshot: true,
        statusDescription: 'Device Online',
      },
      { icd_Id: 'ATL.OFF', latitude: 32.5, longitude: -94.7, statusDescription: 'Device Offline' },
    ],
    'US-59': [
      {
        icd_Id: 'ATL- US59 @ SH149',
        name: 'ATL- US59 @ SH149',
        latitude: 32.13,
        longitude: -94.33,
        hasSnapshot: true,
        statusDescription: 'Device Online',
      },
    ],
  },
};

const KS = {
  data: {
    mapFeaturesQuery: {
      mapFeatures: [
        {
          __typename: 'Camera',
          uri: 'camera/2',
          tooltip: 'K-96 at Webb Rd, Wichita MP 295',
          active: true,
          features: [{ geometry: { type: 'Point', coordinates: [-97.2296, 37.74075] } }],
          views: [{ url: 'https://kscam.carsprogram.org/KDOT_505010_IMAGE001.JPG?1797170100000' }],
        },
        {
          __typename: 'Camera',
          uri: 'camera/900',
          tooltip: 'I-435 at Metcalf',
          features: [{ geometry: { type: 'Point', coordinates: [-94.67, 38.93] } }],
          views: [{ url: 'https://www.kcscout.net/TransSuite.VCS.CameraSnapshots/435.jpg' }],
        },
        { __typename: 'Camera', uri: 'camera/3', views: [{ url: null }], features: [] },
        { __typename: 'Cluster', uri: 'x' },
      ],
    },
  },
};

describe('state DOT cameras', () => {
  it('reads a TxDOT district: online cameras only, tidy names, image via this worker', () => {
    const cams = parseTxDistrict('ATL', TX);
    expect(cams.map((c) => c.title)).toEqual(['ATL.IH20.GREGG.CL', 'US59 @ SH149']);
    expect(cams[1]!.image).toBe('/webcams/tx-image?d=ATL&id=ATL-%20US59%20%40%20SH149');
    expect(cams[0]!.source).toBe('TxDOT');
  });

  it('reads KanDrive cameras with their image host as the credit', () => {
    const cams = parseKansas(KS);
    expect(cams.map((c) => [c.id, c.source])).toEqual([
      ['ks:2', 'KDOT'],
      ['ks:900', 'KC Scout'],
    ]);
    expect(cams[0]!.image).toBe('https://kscam.carsprogram.org/KDOT_505010_IMAGE001.JPG');
    expect(cams[0]!.page).toBe('https://www.kandrive.gov/camera/2');
  });

  it('only asks the feeds that cover the search circle', async () => {
    const asked: string[] = [];
    const fetcher = (async (url: string) => {
      asked.push(url);
      return Response.json(url.includes('kandrive') ? KS : TX);
    }) as typeof fetch;
    await dotCamerasNear(32.1, -94.3, 50, ctx, fetcher, null);
    expect(asked.some((u) => u.includes('districtCode=ATL'))).toBe(true);
    expect(asked.some((u) => u.includes('districtCode=HOU') || u.includes('kandrive'))).toBe(false);
    asked.length = 0;
    expect(await dotCamerasNear(45, -110, 50, ctx, fetcher, null)).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('merges DOT cameras with Windy and drops Windy repeats of the same camera', async () => {
    const windy = {
      webcams: [
        {
          webcamId: 1,
          title: 'Carthage › North: ATL.BU59',
          status: 'active',
          location: { latitude: 32.1301, longitude: -94.3301 },
          images: {},
        },
        { webcamId: 2, title: 'Elsewhere', location: { latitude: 32.3, longitude: -94.5 } },
      ],
    };
    const fetcher = (async (url: string) =>
      Response.json(url.includes('windy') ? windy : url.includes('ATL') ? TX : {})) as typeof fetch;
    const res = await handleWebcams(
      new Request('https://api.example/webcams?lat=32.1&lon=-94.3&radius=60'),
      { WINDY_API_KEY: 'k' },
      ctx,
      fetcher,
      null,
    );
    const body = (await res.json()) as {
      webcams: { id: string; source: string; thumb: string }[];
    };
    expect(body.webcams.map((w) => [w.id, w.source])).toEqual([
      ['tx:ATL:ATL- US59 @ SH149', 'TxDOT'],
      ['2', 'Windy'],
      ['tx:ATL:ATL.IH20.GREGG.CL', 'TxDOT'],
    ]);
    expect(body.webcams[0]!.thumb.startsWith('https://api.example/webcams/tx-image?')).toBe(true);
  });

  it('still lists DOT cameras when Windy is not set up', async () => {
    const fetcher = (async () => Response.json(TX)) as typeof fetch;
    const res = await handleWebcams(
      new Request('https://x/webcams?lat=32.1&lon=-94.3&radius=60'),
      {},
      ctx,
      fetcher,
      null,
    );
    expect(res.status).toBe(200);
  });

  it('serves a TxDOT image as a JPEG and rejects unknown districts', async () => {
    const jpeg = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xd9));
    const fetcher = (async () => Response.json({ snippet: jpeg })) as typeof fetch;
    const ok = await handleTxImage(
      new Request('https://x/webcams/tx-image?d=ATL&id=ATL.IH20.GREGG.CL'),
      ctx,
      fetcher,
      null,
    );
    expect(ok.headers.get('Content-Type')).toBe('image/jpeg');
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    );
    const bad = await handleTxImage(
      new Request('https://x/webcams/tx-image?d=XXX&id=a'),
      ctx,
      fetcher,
      null,
    );
    expect(bad.status).toBe(400);
    const none = await handleTxImage(
      new Request('https://x/webcams/tx-image?d=ATL&id=a'),
      ctx,
      (async () => Response.json(null)) as typeof fetch,
      null,
    );
    expect(none.status).toBe(404);
  });
});

describe('Virginia cameras', () => {
  it('reads the list the ingest publishes, and only when the circle is in Virginia', async () => {
    const { parseVirginia } = await import('../src/dotcams');
    const file = {
      cameras: [
        [
          '3958',
          'University Drive and Sager Avenue',
          38.84519,
          -77.3055,
          'https://snapshot.vdotcameras.com/a.png',
        ],
        ['bad', 'x', 'nope', -77, 'https://snapshot.vdotcameras.com/b.png'],
      ],
    };
    expect(parseVirginia(file).map((c) => [c.id, c.source])).toEqual([['va:3958', 'VDOT']]);
    let reads = 0;
    const data = {
      get: async () => {
        reads++;
        // Like ingest output: gzip-compressed, marked in the metadata.
        const body = new Blob([JSON.stringify(file)])
          .stream()
          .pipeThrough(new CompressionStream('gzip'));
        return { body, httpMetadata: { contentEncoding: 'gzip' } };
      },
    } as unknown as R2Bucket;
    const near = await dotCamerasNear(38.85, -77.3, 20, ctx, fetch, null, data);
    expect(near.map((c) => c.id)).toEqual(['va:3958']);
    await dotCamerasNear(
      32.1,
      -94.3,
      20,
      ctx,
      (async () => Response.json({})) as typeof fetch,
      null,
      data,
    );
    expect(reads).toBe(1);
  });
});
