import { Cartesian3, Cartesian4, Math as CMath } from 'cesium';
import { API_BASE } from '../../storms/api';
import { floorTo, isoMinutes, MINUTE } from '../../time/timeUtils';
import { WindControls } from '../../wind/WindControls';
import { WindParticles, type WindField } from '../../wind/windPrimitive';
import { useWind, WIND_LEVELS, type WindLevel } from '../../wind/windStore';
import { budget, useQuality } from '../../perf/tier';
import type { LayerContext, LayerDef, LayerInstance, TimeState } from '../types';

interface WindMeta {
  valid_time: string | null;
  cycle?: string;
  forecast_hour?: number;
  levels: Partial<Record<WindLevel, { key: string; scale: number; max_speed: number }>>;
}

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const metaCache = new Map<string, Promise<WindMeta>>();
const imageCache = new Map<string, Promise<ImageBitmap>>();

function fetchMeta(slot: string): Promise<WindMeta> {
  let p = metaCache.get(slot);
  if (!p) {
    const q = slot === 'live' ? '' : `?t=${isoMinutes(Number(slot) + 59 * MINUTE)}`;
    p = fetch(`${API_BASE}/wind${q}`).then((r) => {
      if (!r.ok) throw new Error(`API ${r.status}`);
      return r.json() as Promise<WindMeta>;
    });
    p.catch(() => metaCache.delete(slot));
    metaCache.set(slot, p);
    if (metaCache.size > 48) metaCache.delete(metaCache.keys().next().value!);
  }
  return p;
}

function fetchImage(key: string): Promise<ImageBitmap> {
  let p = imageCache.get(key);
  if (!p) {
    p = fetch(`${API_BASE}/data/${key}`)
      .then((r) => {
        if (!r.ok) throw new Error(`API ${r.status}`);
        return r.blob();
      })
      // No colour conversion or premultiplying: the bytes are wind components.
      .then((b) =>
        createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }),
      );
    p.catch(() => imageCache.delete(key));
    imageCache.set(key, p);
    if (imageCache.size > 12) imageCache.delete(imageCache.keys().next().value!);
  }
  return p;
}

function create(ctx: LayerContext): LayerInstance {
  const { viewer } = ctx;
  const make = () =>
    viewer.scene.primitives.add(new WindParticles(budget().windSide)) as WindParticles;
  let particles = make();
  let field: WindField | null = null;
  let slot = '';
  let want = '';
  let visible = true;
  let raf = 0;
  let destroyed = false;

  // Keep rendering while shown: the particles move every frame.
  const loop = () => {
    raf = 0;
    if (destroyed || !visible) return;
    if (particles.unsupported) {
      ctx.report({ state: 'unavailable', message: 'Needs WebGL 2 float render targets' });
      return;
    }
    updateView();
    viewer.scene.requestRender();
    if (!particles.frozen) raf = requestAnimationFrame(loop);
  };
  const start = () => {
    if (!raf && visible) raf = requestAnimationFrame(loop);
  };

  const rect = new Cartesian4();
  const updateView = () => {
    const r = viewer.camera.computeViewRectangle();
    const h = viewer.camera.positionCartographic.height;
    const w = r ? CMath.toDegrees(r.west) : 0;
    let e = r ? CMath.toDegrees(r.east) : 360;
    if (e <= w) e += 360;
    // Whole disc (or most of it) in view: spawn over the visible cap instead of a lon/lat box.
    particles.useCap = !r || e - w > 150;
    if (particles.useCap) {
      const c = Cartesian3.normalize(viewer.camera.positionWC, new Cartesian3());
      const radius = Math.acos(6_371_000 / (6_371_000 + Math.max(1, h)));
      Cartesian4.fromElements(c.x, c.y, c.z, Math.cos(radius), particles.cap);
    } else {
      rect.x = w;
      rect.y = Math.max(-85, CMath.toDegrees(r!.south));
      rect.z = e;
      rect.w = Math.min(85, CMath.toDegrees(r!.north));
    }
    particles.rect = rect;
    // Size motion in screen pixels: metres per pixel at the view centre, roughly.
    const fov = (viewer.camera.frustum as { fovy?: number }).fovy ?? 1;
    const mPerPx = (2 * h * Math.tan(fov / 2)) / Math.max(1, viewer.canvas.clientHeight);
    // At 10 m/s a particle moves ~0.6 px per frame and its streak is ~14 px long.
    particles.dt = (0.06 * mPerPx) / 1;
    particles.trail = 0.9 * mPerPx;
    particles.maxTrailDeg = Math.max(0.02, (22 * mPerPx) / 111_000);
  };

  const load = () => {
    const level = useWind.getState().level;
    const key = `${slot}|${level}`;
    if (key === want) return;
    want = key;
    const lv = WIND_LEVELS.find((l) => l.id === level)!;
    particles.height = lv.heightM;
    ctx.report({ state: 'loading' });
    fetchMeta(slot)
      .then(async (m) => {
        const info = m.levels[level];
        if (!m.valid_time || !info) {
          if (want === key) {
            useWind.setState({ info: null });
            particles.show = false;
            ctx.report({
              state: 'unavailable',
              message:
                slot !== 'live' && Number(slot) < Date.UTC(2021, 2, 1)
                  ? 'GFS wind archive starts in 2021'
                  : 'no wind for this hour yet',
            });
            viewer.scene.requestRender();
          }
          return;
        }
        const image = await fetchImage(info.key);
        if (want !== key || destroyed) return;
        field = { image, scale: info.scale, maxSpeed: info.max_speed };
        particles.setField(field);
        particles.show = visible;
        useWind.setState({
          info: {
            cycle: m.cycle ?? '',
            forecastHour: m.forecast_hour ?? 0,
            validTime: m.valid_time,
            maxSpeed: info.max_speed,
          },
        });
        ctx.report({
          state: 'ready',
          message: `${lv.label} · ${m.valid_time.slice(11, 13)}Z · ${particles.count.toLocaleString()} particles`,
        });
        start();
      })
      .catch((e: Error) => {
        if (want !== key) return;
        want = '';
        ctx.report({ state: 'error', message: e.message });
      });
  };

  const unsub = useWind.subscribe((s, p) => {
    if (s.level !== p.level) load();
  });
  // Quality tier changed: rebuild with the new particle count, keeping the current state.
  const unsubTier = useQuality.subscribe((s, p) => {
    if (s.tier === p.tier || budget().windSide === particles.side) return;
    const old = particles;
    particles = make();
    particles.height = old.height;
    particles.opacity = old.opacity;
    particles.frozen = old.frozen;
    particles.show = old.show;
    if (field) particles.setField(field);
    viewer.scene.primitives.remove(old);
    want = ''; // refresh the status line's particle count
    load();
  });
  particles.frozen = reducedMotion();
  particles.show = false;

  return {
    update: (t: TimeState) => {
      const live = t.mode === 'live' && Date.now() - t.time < 30 * MINUTE;
      const s = live ? 'live' : String(floorTo(t.time, 60));
      if (s !== slot) {
        slot = s;
        load();
      }
    },
    setVisible: (v) => {
      visible = v;
      particles.show = v && !!useWind.getState().info;
      if (v) start();
      viewer.scene.requestRender();
    },
    setOpacity: (o) => {
      particles.opacity = o;
      viewer.scene.requestRender();
    },
    destroy: () => {
      destroyed = true;
      cancelAnimationFrame(raf);
      unsub();
      unsubTier();
      useWind.setState({ info: null });
      viewer.scene.primitives.remove(particles);
    },
  };
}

export const windLayer: LayerDef = {
  id: 'wind',
  label: 'Wind (GFS)',
  group: 'Observations',
  description:
    'Animated wind from the NOAA GFS model for the hour shown: pick surface, 850 hPa (~1.5 km), 500 hPa (~5.5 km) or the 250 hPa jet stream. Colour by speed. From 2021.',
  attribution: 'NOAA NCEP GFS via NOAA Open Data Dissemination (AWS)',
  defaultOn: false,
  defaultOpacity: 0.85,
  Controls: WindControls,
  create,
};
