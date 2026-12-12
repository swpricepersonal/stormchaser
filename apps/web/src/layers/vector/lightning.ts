import { Cartesian3, Color, NearFarScalar, PointPrimitiveCollection } from 'cesium';
import { API_BASE } from '../../storms/api';
import { floorTo, isoMinutes, MINUTE } from '../../time/timeUtils';
import type { LayerContext, LayerDef, LayerInstance, TimeState } from '../types';

/** Gridded GLM flashes (0.05° cells, 5-min bins) published with each ingest run. */
interface LightningFile {
  valid_time: string | null;
  bins: Record<string, [number, number, number][]>;
}

const BIN = 5 * MINUTE;
/** The newest bin must have started within this long, or nothing shows (data gap). */
const MAX_AGE = 15 * MINUTE;
const RUN_STEP_MIN = 10;

/** The two newest 5-min bins at or before t (runs are 10 min apart, so the newest bin can
 * lag the clock by up to ~15 min in replay). */
export function visibleBins(bins: LightningFile['bins'], t: number): string[] {
  const past = Object.keys(bins)
    .filter((b) => Date.parse(b) <= t)
    .sort();
  const newest = past.at(-1);
  if (!newest || t - Date.parse(newest) >= MAX_AGE) return [];
  return past.slice(-2);
}

/** Colour: newest bin white-yellow, the previous one orange; denser cells brighter. */
export function flashColor(ageBins: number, count: number): Color {
  const base =
    ageBins === 0 ? Color.fromCssColorString('#fff27a') : Color.fromCssColorString('#ff9a3c');
  return base.withAlpha(Math.min(1, 0.45 + count / 20));
}

function create(ctx: LayerContext): LayerInstance {
  const points = ctx.viewer.scene.primitives.add(
    new PointPrimitiveCollection(),
  ) as PointPrimitiveCollection;
  const cache = new Map<string, Promise<LightningFile>>();
  let file: LightningFile | null = null;
  let fileKey = '';
  let shownKey = '';
  let last: TimeState | null = null;
  let alpha = 1;
  let destroyed = false;

  const draw = (t: number) => {
    // A download can finish after the layer was torn down (e.g. viewer re-created).
    if (!file || destroyed) return;
    const bins = visibleBins(file.bins, t).sort();
    const key = `${fileKey}|${bins.join(',')}|${alpha}`;
    if (key === shownKey) return;
    shownKey = key;
    points.removeAll();
    let flashes = 0;
    const newest = bins.at(-1);
    for (const b of bins) {
      const age = b === newest ? 0 : 1;
      for (const [lat, lon, n] of file.bins[b]!) {
        flashes += n;
        const c = flashColor(age, n);
        points.add({
          position: Cartesian3.fromDegrees(lon, lat),
          color: c.withAlpha(c.alpha * alpha),
          pixelSize: Math.min(9, 2.5 + Math.sqrt(n) * 1.3),
          scaleByDistance: new NearFarScalar(2e5, 1.6, 8e6, 0.7),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });
      }
    }
    const rate = bins.length ? Math.round(flashes / ((bins.length * BIN) / MINUTE)) : 0;
    ctx.report({
      state: 'ready',
      message: bins.length
        ? `${flashes.toLocaleString()} flashes · ~${rate.toLocaleString()}/min US-wide`
        : file.valid_time
          ? 'no lightning data at this time'
          : 'no ingest run near this time',
    });
    ctx.requestRender();
  };

  const load = (t: TimeState) => {
    const live = t.mode === 'live' && Date.now() - t.time < 2 * MINUTE;
    const slot = floorTo(t.time, RUN_STEP_MIN);
    const key = live ? `live-${Math.floor(Date.now() / (2 * MINUTE))}` : `t-${slot}`;
    if (key === fileKey) return draw(t.time);
    fileKey = key;
    if (!cache.has(key)) {
      const url = `${API_BASE}/lightning${live ? '' : `?t=${isoMinutes(slot + (RUN_STEP_MIN - 1) * MINUTE)}`}`;
      cache.set(
        key,
        fetch(url).then((r) => {
          if (!r.ok) throw new Error(`API ${r.status}`);
          return r.json() as Promise<LightningFile>;
        }),
      );
      if (cache.size > 60) cache.delete(cache.keys().next().value!);
    }
    ctx.report({ state: 'loading' });
    cache.get(key)!.then(
      (f) => {
        if (fileKey !== key) return;
        file = f;
        shownKey = '';
        draw(last?.time ?? t.time);
      },
      (e: Error) => {
        cache.delete(key);
        if (fileKey === key) {
          fileKey = '';
          ctx.report({ state: 'error', message: e.message });
        }
      },
    );
  };

  return {
    update: (t) => {
      last = t;
      load(t);
    },
    setVisible: (v) => {
      points.show = v;
      ctx.requestRender();
    },
    setOpacity: (o) => {
      alpha = o;
      shownKey = '';
      if (last) draw(last.time);
    },
    destroy: () => {
      destroyed = true;
      ctx.viewer.scene.primitives.remove(points);
    },
  };
}

export const lightningLayer: LayerDef = {
  id: 'lightning',
  label: 'Lightning (GLM)',
  group: 'Observations',
  description:
    'Lightning flashes seen from orbit by the GOES Geostationary Lightning Mapper, last 10 minutes: yellow = newest 5 min, orange = the 5 before. Available from 2017.',
  attribution: 'NOAA GOES-R GLM via NOAA Open Data Dissemination (AWS)',
  defaultOn: true,
  defaultOpacity: 0.9,
  create,
};
