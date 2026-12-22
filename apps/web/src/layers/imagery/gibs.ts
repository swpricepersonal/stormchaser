import { budget } from '../../perf/tier';
import {
  Credit,
  Rectangle,
  WebMapTileServiceImageryProvider,
  WebMercatorTilingScheme,
} from 'cesium';
import { hhmmZ, isoSeconds, MINUTE, parseDuration, parseTime } from '../../time/timeUtils';
import type { LayerContext, LayerDef, LayerInstance, TimeState } from '../types';
import { useClock } from '../../time/clockStore';
import { FrameChecker, type LatLon } from './availability';
import { frameAt } from './frames';
import { FrameStack } from './frameStack';

/**
 * NASA GIBS geostationary imagery (EPSG:3857 WMTS). Frame times come from the GIBS
 * DescribeDomains service, because frames arrive ~30 min late and some are missing. A listed
 * frame can still lack tiles, so recent ones are checked first (availability.ts).
 * GIBS keeps GOES imagery for ~90 days only (docs/data-access.md).
 */
const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
const credit = new Credit('NASA GIBS / NOAA GOES');
const HOLD = 20 * MINUTE; // show a frame for at most 20 min (bridges one missing 10-min frame)
// Live: keep the last complete frame up while newer ones are late or still missing tiles. Old
// clouds (with their age in the layer status) beat a bare globe that looks like clear sky.
const LIVE_HOLD = 180 * MINUTE;
const RETENTION_MS = 88 * 24 * 60 * MINUTE;

/** GOES-West is drawn above GOES-East with everything east of 106°W cut out. */
const WEST_CUTOUT = Rectangle.fromDegrees(-106, -90, 20, 90);

/** Where each satellite's tiles are checked: spread over its part of the US. */
const EAST_POINTS: LatLon[] = [
  [33, -98],
  [43, -93],
  [35, -80],
  [44, -72],
];
const WEST_POINTS: LatLon[] = [
  [34, -112],
  [38, -121],
  [47, -115],
];

export interface GibsProduct {
  id: string;
  label: string;
  description: string;
  east: string;
  west: string;
  level: number;
}

/** Parses a DescribeDomains `<Domain>` list: `a/b/PT10M,c/d/PT10M` or single times. */
export function parseDomain(domain: string, range?: [number, number]): number[] {
  const out: number[] = [];
  for (const part of domain
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const [a, b, p] = part.split('/');
    const start = parseTime(a);
    if (!b) {
      out.push(start);
      continue;
    }
    const end = parseTime(b);
    const step = parseDuration(p ?? 'PT10M');
    for (let t = start; t <= end && out.length < 5000; t += step) out.push(t);
  }
  const sorted = [...new Set(out)].sort((x, y) => x - y);
  return range ? sorted.filter((t) => t >= range[0] - HOLD && t <= range[1]) : sorted;
}

async function fetchFrames(
  layer: string,
  level: number,
  range: [number, number],
  signal: AbortSignal,
) {
  const url = `${GIBS}/1.0.0/${layer}/default/GoogleMapsCompatible_Level${level}/all/${isoSeconds(range[0] - HOLD)}--${isoSeconds(range[1])}.xml`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`GIBS ${res.status}`);
  const xml = await res.text();
  const domain = /<Domain>([^<]*)<\/Domain>/.exec(xml)?.[1] ?? '';
  return parseDomain(domain, range);
}

const checker = (layer: string, level: number, points: LatLon[]) =>
  new FrameChecker(
    (t, path) =>
      `${GIBS}/${layer}/default/${isoSeconds(t)}/GoogleMapsCompatible_Level${level}/${path}.png`,
    points,
  );

const age = (t: number, f: number) =>
  t - f > 15 * MINUTE ? ` · ${Math.round((t - f) / MINUTE)} min old` : '';

/** Layer status: the frame shown, per satellite when they differ. Undefined: nothing shown. */
export function frameMessage(t: number, east?: number, west?: number): string | undefined {
  if (east === undefined && west === undefined) return undefined;
  if (east === west) return `frame ${hhmmZ(east!)}${age(t, east!)}`;
  const part = (name: string, f?: number) =>
    f === undefined ? `${name}: no image` : `${name} ${hhmmZ(f)}${age(t, f)}`;
  return `${part('East', east)}; ${part('West', west)}`;
}

/** Tiles of one frame (fixed time): the animation swaps whole layers, see FrameStack. */
export function frameProvider(layer: string, level: number, t: number) {
  return new WebMapTileServiceImageryProvider({
    url: `${GIBS}/${layer}/default/${isoSeconds(t)}/{TileMatrixSet}/{TileMatrix}/{TileRow}/{TileCol}.png`,
    layer,
    style: 'default',
    format: 'image/png',
    tileMatrixSetID: `GoogleMapsCompatible_Level${level}`,
    tilingScheme: new WebMercatorTilingScheme(),
    maximumLevel: level,
    credit,
  });
}

/** Frames to keep loading after the shown one: more when playing fast. */
export function aheadCount(playing: boolean, speed: number, maxExtra = 3): number {
  if (!playing) return 1;
  return 1 + Math.min(maxExtra, speed >= 16 ? 3 : speed >= 4 ? 2 : 1);
}

/** The `n` frames after `f` (none if `f` is undefined). */
export function framesAfter(frames: number[], f: number | undefined, n: number): number[] {
  if (f === undefined) return [];
  const i = frames.indexOf(f);
  return i < 0 ? [] : frames.slice(i + 1, i + 1 + n);
}

export function gibsLayer(p: GibsProduct): LayerDef {
  return {
    id: `sat-${p.id}`,
    label: p.label,
    group: 'Satellite',
    description: p.description,
    attribution: 'NASA GIBS / NOAA GOES-East & GOES-West',
    defaultOn: p.id === 'geocolor',
    defaultOpacity: 0.9,
    exclusive: 'satellite',
    create: (ctx) => new GibsInstance(ctx, p),
  };
}

class GibsInstance implements LayerInstance {
  private east: FrameStack;
  private west: FrameStack;
  private eastFrames: number[] = [];
  private westFrames: number[] = [];
  private eastCheck: FrameChecker;
  private westCheck: FrameChecker;
  private loadedFor = '';
  private lastFetch = 0;
  private abort?: AbortController;
  private t?: TimeState;
  private unsub: () => void;

  constructor(
    private ctx: LayerContext,
    private p: GibsProduct,
  ) {
    this.eastCheck = checker(p.east, p.level, EAST_POINTS);
    this.westCheck = checker(p.west, p.level, WEST_POINTS);
    this.east = new FrameStack(ctx, ctx.z, (t) => frameProvider(p.east, p.level, t));
    // GOES-West draws above GOES-East, with everything east of 106°W cut out.
    this.west = new FrameStack(
      ctx,
      ctx.z + 0.5,
      (t) => frameProvider(p.west, p.level, t),
      WEST_CUTOUT,
    );
    // A frame held back while playing is shown as soon as playback pauses.
    this.unsub = useClock.subscribe((c, prev) => {
      if (c.playing !== prev.playing) this.showFrame();
    });
  }

  update(t: TimeState) {
    this.t = t;
    const now = Date.now();
    if (t.range[1] < now - RETENTION_MS) {
      this.clear();
      this.ctx.report({
        state: 'unavailable',
        message: 'No GOES imagery: NASA GIBS keeps only ~90 days',
      });
      return;
    }
    const key = `${t.range[0]}-${t.range[1]}`;
    const stale = t.mode === 'live' && now - this.lastFetch > 5 * MINUTE;
    if (this.loadedFor !== key && (t.mode === 'replay' || stale || !this.lastFetch))
      void this.load(t);
    else if (stale) void this.load(t);
    this.showFrame();
  }

  private async load(t: TimeState) {
    this.abort?.abort();
    const ac = (this.abort = new AbortController());
    this.lastFetch = Date.now();
    this.loadedFor = `${t.range[0]}-${t.range[1]}`;
    this.ctx.report({ state: 'loading', message: 'Finding frames…' });
    this.lastMsg = ''; // report again after loading, even if the frame stays the same
    try {
      const [e, w] = await Promise.all([
        this.completeFrames(this.p.east, this.eastCheck, t.range, ac.signal),
        this.completeFrames(this.p.west, this.westCheck, t.range, ac.signal),
      ]);
      if (ac.signal.aborted) return;
      this.eastFrames = e;
      this.westFrames = w;
      this.showFrame();
    } catch (err) {
      if (ac.signal.aborted) return;
      this.loadedFor = '';
      this.ctx.report({ state: 'error', message: String((err as Error).message ?? err) });
    }
  }

  private async completeFrames(
    layer: string,
    check: FrameChecker,
    range: [number, number],
    signal: AbortSignal,
  ) {
    const frames = await fetchFrames(layer, this.p.level, range, signal);
    return check.filter(frames, Date.now(), signal);
  }

  private showFrame() {
    const t = this.t;
    if (!t) return;
    const { playing, speed } = useClock.getState();
    const n = aheadCount(playing, speed, budget().satAhead);
    const hold = t.mode === 'live' ? LIVE_HOLD : HOLD;
    const fe = frameAt(this.eastFrames, t.time, hold);
    const fw = frameAt(this.westFrames, t.time, hold);
    this.east.set(fe, framesAfter(this.eastFrames, fe, n), playing);
    this.west.set(fw, framesAfter(this.westFrames, fw, n), playing);
    if (!this.eastFrames.length && !this.westFrames.length) return;
    const msg = frameMessage(t.time, this.east.shown, this.west.shown);
    if (msg === this.lastMsg) return;
    this.lastMsg = msg;
    this.ctx.report(
      msg === undefined
        ? { state: 'unavailable', message: 'No frame yet for this time (~30 min latency)' }
        : { state: 'ready', message: msg },
    );
  }

  private lastMsg: string | undefined = '';

  setVisible(v: boolean) {
    this.east.setVisible(v);
    this.west.setVisible(v);
  }

  setOpacity(o: number) {
    this.east.setOpacity(o);
    this.west.setOpacity(o);
  }

  private clear() {
    this.east.set(undefined, [], false);
    this.west.set(undefined, [], false);
    this.eastFrames = this.westFrames = [];
    this.loadedFor = '';
  }

  destroy() {
    this.unsub();
    this.abort?.abort();
    this.east.destroy();
    this.west.destroy();
  }
}

export const GIBS_PRODUCTS: GibsProduct[] = [
  {
    id: 'geocolor',
    label: 'GeoColor',
    description: 'True colour by day, infrared with city lights by night. 10-minute frames.',
    east: 'GOES-East_ABI_GeoColor',
    west: 'GOES-West_ABI_GeoColor',
    level: 7,
  },
  {
    id: 'ir',
    label: 'Clean infrared (band 13)',
    description: 'Cloud-top temperature, day and night. Coldest tops mark the strongest storms.',
    east: 'GOES-East_ABI_Band13_Clean_Infrared',
    west: 'GOES-West_ABI_Band13_Clean_Infrared',
    level: 6,
  },
  {
    id: 'airmass',
    label: 'Air mass RGB',
    description:
      'Separates air masses and jet streaks; shows dry intrusions feeding severe weather.',
    east: 'GOES-East_ABI_Air_Mass',
    west: 'GOES-West_ABI_Air_Mass',
    level: 6,
  },
];
