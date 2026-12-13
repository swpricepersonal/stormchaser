import {
  Cartesian2,
  Cartesian3,
  Color,
  HorizontalOrigin,
  LabelCollection,
  LabelStyle,
  Math as CMath,
  PerspectiveFrustum,
  SceneTransforms,
  VerticalOrigin,
  type Label,
  type Rectangle,
  type Viewer,
} from 'cesium';
import { registerUnpickable } from '../../globe/unpickable';
import type { LayerContext, LayerDef, LayerInstance } from '../types';

/**
 * City and town names for orientation (built by scripts/build-cities.mjs from GeoNames). Every city
 * has a level: the zoom step at which it first appears, chosen at build time so that cities shown
 * together are at least spacingKm / 2^level apart. Here we work out how many km one label's worth
 * of screen covers and show every level spaced wider than that, in view, most important first.
 * A last on-screen pass drops any label that would overlap one already placed (the scale estimate
 * is rough in tilted views and near the globe's edge) or that sits where the globe turns away.
 */

interface CityFile {
  spacingKm: number;
  levels: number;
  /** [name, lon*1e3, lat*1e3, level, rank] */
  cities: [string, number, number, number, number][];
}

export interface City {
  name: string;
  lon: number;
  lat: number;
  level: number;
  /** 2 = capital or 1M+, 1 = 100k+, 0 = smaller. */
  rank: number;
}

/**
 * Levels are shown down to this many px of spacing between dots. Kept loose: the on-screen overlap
 * check below does the real decluttering, this only limits how many candidates it looks at.
 */
export const LABEL_SPACING_PX = 60;
/** Most labels shown at once. */
const MAX_SHOWN = 350;
/** Levels from here on are in the second file, fetched on the first zoom-in. */
const NEAR_LEVEL = 6;
/** Hide places where the surface faces the camera at less than this cosine (the globe's edge). */
const MIN_FACING = 0.3;
/** Rough text width per character, by rank, for the overlap check (px). */
const CHAR_PX = [6.6, 7.2, 8];

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function overlaps(a: Box, list: Box[]): boolean {
  for (const b of list) if (a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0) return true;
  return false;
}

export function decodeCities(f: CityFile): City[] {
  return f.cities.map(([name, lon, lat, level, rank]) => ({
    name,
    lon: lon / 1e3,
    lat: lat / 1e3,
    level,
    rank,
  }));
}

/**
 * Deepest level to show when one screen pixel covers metresPerPx on the ground: the level whose
 * minimum spacing is still at least LABEL_SPACING_PX. -1 when even level 0 is too dense.
 */
export function maxLevel(metresPerPx: number, spacingKm: number, levels: number): number {
  const px = LABEL_SPACING_PX * metresPerPx;
  if (!(px > 0)) return levels - 1;
  const z = Math.floor(Math.log2((spacingKm * 1000) / px));
  return Math.max(-1, Math.min(levels - 1, z));
}

/** Is (lon, lat) in degrees inside rect (radians), including one that crosses the antimeridian. */
export function inRect(lon: number, lat: number, r: Rectangle | undefined): boolean {
  if (!r) return true;
  const x = CMath.toRadians(lon);
  const y = CMath.toRadians(lat);
  if (y < r.south || y > r.north) return false;
  return r.west <= r.east ? x >= r.west && x <= r.east : x >= r.west || x <= r.east;
}

/** Ground metres per screen pixel at the centre of the view, from the camera height. */
function metresPerPx(viewer: Viewer): number {
  const cam = viewer.camera;
  const h = Math.max(1, cam.positionCartographic.height);
  const fovy = cam.frustum instanceof PerspectiveFrustum ? (cam.frustum.fovy ?? 1) : 1;
  return (2 * h * Math.tan(fovy / 2)) / Math.max(1, viewer.scene.canvas.clientHeight);
}

const fileCache = new Map<string, Promise<{ spacingKm: number; levels: number; cities: City[] }>>();
function loadCities(which: 'far' | 'near') {
  let p = fileCache.get(which);
  if (!p) {
    p = fetch(`/boundaries/cities-${which}.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`cities ${r.status}`);
        return r.json() as Promise<CityFile>;
      })
      .then((f) => ({ spacingKm: f.spacingKm, levels: f.levels, cities: decodeCities(f) }));
    p.catch(() => fileCache.delete(which));
    fileCache.set(which, p);
  }
  return p;
}

const FILL = Color.fromCssColorString('#eef5fc');
const OUTLINE = Color.fromCssColorString('#05080c');
const FONTS = [
  '500 12px Inter, system-ui, sans-serif',
  '500 13px Inter, system-ui, sans-serif',
  '600 14px Inter, system-ui, sans-serif',
];

function create(ctx: LayerContext): LayerInstance {
  const { viewer } = ctx;
  const labels = viewer.scene.primitives.add(new LabelCollection({ scene: viewer.scene }));
  const unregister = registerUnpickable(labels);
  let cities: City[] = [];
  let spacingKm = 1600;
  let levels = 10;
  let nearState: 'none' | 'loading' | 'loaded' = 'none';
  const made = new Map<City, Label>();
  const positions = new Map<City, Cartesian3>();
  const posOf = (c: City) => {
    let p = positions.get(c);
    if (!p) positions.set(c, (p = Cartesian3.fromDegrees(c.lon, c.lat)));
    return p;
  };
  const scratchN = new Cartesian3();
  const scratchV = new Cartesian3();
  const shown = new Set<Label>();
  let visible = true;
  let opacity = 1;
  let destroyed = false;

  const style = (l: Label) => {
    l.fillColor = FILL.withAlpha(opacity);
    l.outlineColor = OUTLINE.withAlpha(0.85 * opacity);
  };

  const labelFor = (c: City) => {
    let l = made.get(c);
    if (!l) {
      l = labels.add({
        position: posOf(c),
        text: `• ${c.name}`,
        font: FONTS[c.rank] ?? FONTS[0],
        style: LabelStyle.FILL_AND_OUTLINE,
        outlineWidth: 3,
        horizontalOrigin: HorizontalOrigin.LEFT,
        verticalOrigin: VerticalOrigin.CENTER,
        // The bullet sits on the place; nudge left by about half its width.
        pixelOffset: new Cartesian2(-3, 0),
        // Over warning polygons and other overlays; the far side is already culled above.
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        show: false,
      });
      style(l);
      made.set(c, l);
    }
    return l;
  };

  const refresh = () => {
    if (destroyed) return;
    labels.show = visible;
    if (!visible || !cities.length) return;
    const z = maxLevel(metresPerPx(viewer), spacingKm, levels);
    if (z >= NEAR_LEVEL && nearState === 'none') {
      nearState = 'loading';
      loadCities('near')
        .then((f) => {
          if (destroyed) return;
          cities = cities.concat(f.cities);
          nearState = 'loaded';
          refresh();
        })
        .catch(() => (nearState = 'none'));
    }
    const rect = viewer.camera.computeViewRectangle();
    const camPos = viewer.camera.positionWC;
    const canvas = viewer.scene.canvas;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const boxes: Box[] = [];
    const next = new Set<Label>();
    // Cities are sorted by level, then importance: earlier ones win overlaps and the cap.
    for (const c of cities) {
      if (c.level > z) break;
      if (!inRect(c.lon, c.lat, rect)) continue;
      const pos = posOf(c);
      const n = Cartesian3.normalize(pos, scratchN);
      const v = Cartesian3.normalize(Cartesian3.subtract(camPos, pos, scratchV), scratchV);
      if (Cartesian3.dot(n, v) < MIN_FACING) continue;
      const win = SceneTransforms.worldToWindowCoordinates(viewer.scene, pos);
      if (!win || win.x < -20 || win.y < -20 || win.x > w + 20 || win.y > h + 20) continue;
      const half = 2 + c.rank;
      const box = {
        x0: win.x - 6,
        y0: win.y - 8 - half,
        x1: win.x + (c.name.length + 2) * (CHAR_PX[c.rank] ?? 7) + 4,
        y1: win.y + 8 + half,
      };
      if (overlaps(box, boxes)) continue;
      boxes.push(box);
      next.add(labelFor(c));
      if (next.size >= MAX_SHOWN) break;
    }
    for (const l of shown) if (!next.has(l)) l.show = false;
    for (const l of next) l.show = true;
    shown.clear();
    for (const l of next) shown.add(l);
    viewer.scene.requestRender();
  };

  viewer.camera.percentageChanged = Math.min(viewer.camera.percentageChanged, 0.2);
  const offChanged = viewer.camera.changed.addEventListener(refresh);
  const offMoveEnd = viewer.camera.moveEnd.addEventListener(refresh);

  ctx.report({ state: 'loading' });
  loadCities('far')
    .then((f) => {
      if (destroyed) return;
      cities = f.cities;
      spacingKm = f.spacingKm;
      levels = f.levels;
      refresh();
      ctx.report({ state: 'ready', message: 'more towns appear as you zoom in' });
    })
    .catch((e: Error) => ctx.report({ state: 'error', message: e.message }));

  return {
    update: () => {},
    setVisible: (v) => {
      visible = v;
      refresh();
      viewer.scene.requestRender();
    },
    setOpacity: (o) => {
      opacity = o;
      for (const l of made.values()) style(l);
      viewer.scene.requestRender();
    },
    destroy: () => {
      destroyed = true;
      offChanged();
      offMoveEnd();
      unregister();
      viewer.scene.primitives.remove(labels);
    },
  };
}

export const citiesLayer: LayerDef = {
  id: 'cities',
  label: 'City labels',
  group: 'Map',
  description:
    'Names of cities and towns; smaller towns appear as you zoom in. GeoNames data (CC BY 4.0).',
  attribution: 'GeoNames (CC BY 4.0), via all-the-cities',
  defaultOn: true,
  defaultOpacity: 1,
  create,
};
