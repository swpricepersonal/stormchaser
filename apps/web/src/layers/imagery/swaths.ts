import { ImageryLayer, Rectangle, SingleTileImageryProvider } from 'cesium';
import {
  fetchSwaths,
  MRMS_START,
  swathSlot,
  swathUrl,
  windowLabel,
  type SwathFile,
  type SwathKind,
} from '../../expert/swaths';
import type { LayerContext, LayerDef, LayerInstance, TimeState } from '../types';
import { addImagery, removeImagery } from './stack';

/** One transparent PNG per storm, cropped to its box, for the run in force at the clock time. */
function create(kind: SwathKind, ctx: LayerContext): LayerInstance {
  let layers: ImageryLayer[] = [];
  let slot = '';
  let visible = true;
  let opacity = 1;
  let destroyed = false;
  /** Bumped per draw, so a slow image load can't replace a newer run's images. */
  let gen = 0;

  const clear = () => {
    for (const l of layers) removeImagery(ctx.viewer, l);
    layers = [];
  };

  const show = async (file: SwathFile) => {
    const my = ++gen;
    const images = Object.values(file.events).flatMap((e) => (e[kind] ? [e] : []));
    const made = await Promise.all(
      images.map(async (e) => {
        const img = e[kind]!;
        const [w, s, east, n] = img.rect;
        try {
          return await SingleTileImageryProvider.fromUrl(swathUrl(img), {
            rectangle: Rectangle.fromDegrees(w, s, east, n),
          });
        } catch {
          return undefined;
        }
      }),
    );
    if (destroyed || my !== gen) return;
    clear();
    for (const p of made) {
      if (!p) continue;
      const l = addImagery(ctx.viewer, new ImageryLayer(p, { alpha: opacity }), ctx.z);
      l.show = visible;
      layers.push(l);
    }
    const n = layers.length;
    const windows = [...new Set(images.map((e) => e.window_min))].sort((a, b) => a! - b!);
    ctx.report(
      n
        ? {
            state: 'ready',
            message: `${n} storm${n > 1 ? 's' : ''} · ${windows.map(windowLabel).join(', ')}`,
          }
        : {
            state: 'ready',
            message: file.valid_time ? 'none at this time' : 'no ingest run near this time',
          },
    );
    ctx.requestRender();
  };

  return {
    update: (t: TimeState) => {
      if (t.time < MRMS_START) {
        if (slot !== 'old') {
          slot = 'old';
          gen++;
          clear();
          ctx.report({ state: 'unavailable', message: 'MRMS archive starts Oct 2020' });
          ctx.requestRender();
        }
        return;
      }
      const s = swathSlot(t.mode, t.time);
      if (s === slot) return;
      slot = s;
      ctx.report({ state: 'loading' });
      fetchSwaths(s).then(
        (f) => {
          if (slot === s && !destroyed) void show(f);
        },
        (e: Error) => {
          if (slot !== s) return;
          slot = '';
          ctx.report({ state: 'error', message: e.message });
        },
      );
    },
    setVisible: (v) => {
      visible = v;
      for (const l of layers) l.show = v;
      ctx.requestRender();
    },
    setOpacity: (o) => {
      opacity = o;
      for (const l of layers) l.alpha = o;
      ctx.requestRender();
    },
    destroy: () => {
      destroyed = true;
      clear();
    },
  };
}

const attribution = 'NOAA/NSSL MRMS via NOAA Open Data Dissemination (AWS)';

export const rotationTrackLayer: LayerDef = {
  id: 'rotation-tracks',
  label: 'Rotation tracks (MRMS)',
  group: 'Expert',
  description:
    'Strongest low-level (0–2 km) rotation each spot saw over the storm’s life so far: long yellow-red-magenta streaks mark mesocyclones and tornadoes. From October 2020.',
  attribution,
  defaultOn: false,
  defaultOpacity: 0.9,
  create: (ctx) => create('rot', ctx),
};

export const hailSwathLayer: LayerDef = {
  id: 'hail-swaths',
  label: 'Hail swaths (MESH)',
  group: 'Expert',
  description:
    'Largest estimated hail size (MESH) each spot saw over the storm’s life so far: green ½″, yellow 1″, orange 1½″, red 2″, magenta 2½″, white 3″+. From October 2020.',
  attribution,
  defaultOn: false,
  defaultOpacity: 0.85,
  create: (ctx) => create('mesh', ctx),
};
