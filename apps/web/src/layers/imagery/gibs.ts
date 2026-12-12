import {
  Credit,
  ImageryLayer,
  Rectangle,
  WebMapTileServiceImageryProvider,
  WebMercatorTilingScheme,
} from 'cesium';
import { hhmmZ, isoSeconds, MINUTE, parseDuration, parseTime } from '../../time/timeUtils';
import type { LayerContext, LayerDef, LayerInstance, TimeState } from '../types';
import { frameAt, frameIntervals } from './frames';
import { addImagery, removeImagery } from './stack';

/**
 * NASA GIBS geostationary imagery (EPSG:3857 WMTS). Frame times come from the GIBS
 * DescribeDomains service, because frames arrive ~30 min late and some are missing.
 * GIBS keeps GOES imagery for ~90 days only (docs/data-access.md).
 */
const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
const credit = new Credit('NASA GIBS / NOAA GOES');
const HOLD = 20 * MINUTE; // show a frame for at most 20 min (bridges one missing 10-min frame)
const LIVE_LAST_HOLD = 75 * MINUTE; // live: keep the newest frame up while the next one is in the pipeline
const RETENTION_MS = 88 * 24 * 60 * MINUTE;

/** GOES-West is drawn above GOES-East with everything east of 106°W cut out. */
const WEST_CUTOUT = Rectangle.fromDegrees(-106, -90, 20, 90);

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

function makeLayer(
  layer: string,
  level: number,
  frames: number[],
  lastHold: number,
  clock: LayerContext['viewer']['clock'],
  cutout?: Rectangle,
) {
  const provider = new WebMapTileServiceImageryProvider({
    url: `${GIBS}/${layer}/default/{Time}/{TileMatrixSet}/{TileMatrix}/{TileRow}/{TileCol}.png`,
    layer,
    style: 'default',
    format: 'image/png',
    tileMatrixSetID: `GoogleMapsCompatible_Level${level}`,
    tilingScheme: new WebMercatorTilingScheme(),
    maximumLevel: level,
    credit,
    clock,
    times: frameIntervals(frames, (t) => ({ Time: isoSeconds(t) }), HOLD, lastHold),
  });
  return new ImageryLayer(provider, { cutoutRectangle: cutout });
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
  private east?: ImageryLayer;
  private west?: ImageryLayer;
  private eastFrames: number[] = [];
  private westFrames: number[] = [];
  private loadedFor = '';
  private lastFetch = 0;
  private abort?: AbortController;
  private visible = true;
  private opacity = 0.9;
  private t?: TimeState;

  constructor(
    private ctx: LayerContext,
    private p: GibsProduct,
  ) {}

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
    try {
      const [e, w] = await Promise.all([
        fetchFrames(this.p.east, this.p.level, t.range, ac.signal),
        fetchFrames(this.p.west, this.p.level, t.range, ac.signal),
      ]);
      if (ac.signal.aborted) return;
      const changed = e.join() !== this.eastFrames.join() || w.join() !== this.westFrames.join();
      this.eastFrames = e;
      this.westFrames = w;
      if (changed) this.rebuild();
      this.showFrame();
    } catch (err) {
      if (ac.signal.aborted) return;
      this.loadedFor = '';
      this.ctx.report({ state: 'error', message: String((err as Error).message ?? err) });
    }
  }

  private lastHold() {
    return this.t?.mode === 'live' ? LIVE_LAST_HOLD : HOLD;
  }

  private rebuild() {
    const { viewer, z } = this.ctx;
    const hold = this.lastHold();
    removeImagery(viewer, this.east);
    removeImagery(viewer, this.west);
    this.east = this.eastFrames.length
      ? addImagery(
          viewer,
          makeLayer(this.p.east, this.p.level, this.eastFrames, hold, viewer.clock),
          z,
        )
      : undefined;
    this.west = this.westFrames.length
      ? addImagery(
          viewer,
          makeLayer(this.p.west, this.p.level, this.westFrames, hold, viewer.clock, WEST_CUTOUT),
          z + 0.5,
        )
      : undefined;
    this.applyStyle();
  }

  private showFrame() {
    const t = this.t;
    if (!t) return;
    const fe = frameAt(this.eastFrames, t.time, HOLD, this.lastHold());
    const fw = frameAt(this.westFrames, t.time, HOLD, this.lastHold());
    if (this.east) this.east.show = this.visible && fe !== undefined;
    if (this.west) this.west.show = this.visible && fw !== undefined;
    if (!this.eastFrames.length && !this.westFrames.length) return;
    const f = fe ?? fw;
    this.ctx.report(
      f === undefined
        ? { state: 'unavailable', message: 'No frame yet for this time (~30 min latency)' }
        : {
            state: 'ready',
            message: `frame ${hhmmZ(f)}${t.time - f > 15 * MINUTE ? ` · ${Math.round((t.time - f) / MINUTE)} min old` : ''}`,
          },
    );
    this.ctx.requestRender();
  }

  private applyStyle() {
    for (const l of [this.east, this.west]) if (l) l.alpha = this.opacity;
    this.showFrame();
  }

  setVisible(v: boolean) {
    this.visible = v;
    this.showFrame();
  }

  setOpacity(o: number) {
    this.opacity = o;
    this.applyStyle();
  }

  private clear() {
    removeImagery(this.ctx.viewer, this.east);
    removeImagery(this.ctx.viewer, this.west);
    this.east = this.west = undefined;
    this.eastFrames = this.westFrames = [];
    this.loadedFor = '';
  }

  destroy() {
    this.abort?.abort();
    this.clear();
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
