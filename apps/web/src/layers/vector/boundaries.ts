import {
  ArcType,
  Cartesian3,
  Color,
  GeometryInstance,
  Material,
  PolylineGeometry,
  PolylineMaterialAppearance,
  Primitive,
} from 'cesium';
import type { LayerContext, LayerDef, LayerInstance } from '../types';

/**
 * Political boundaries for orientation (built by scripts/build-boundaries.mjs): country borders and
 * coastlines and US state lines always, US county lines once zoomed in.
 *
 * Plain polylines at sea level, not draped ground polylines: draping all of them made 10–20% of
 * frames slow while the camera moved. With globe.depthTestAgainstTerrain off (the default), Cesium
 * draws them over terrain anyway and still hides those on the far side of the globe.
 */

interface LineFile {
  q: number;
  /** Delta-encoded [lon, lat, dlon, dlat, ...] in 1/q degrees. */
  lines: number[][];
}

/** Below this camera height (m) county lines show. */
const COUNTY_MAX_HEIGHT = 1_500_000;

const LINE = Color.fromCssColorString('#dbe9f7');
// State lines clearly stronger than county lines, so the two never read alike.
const STYLES = {
  countries: { color: LINE, alpha: 0.6, width: 1.6 },
  states: { color: LINE, alpha: 0.6, width: 1.6 },
  counties: { color: LINE, alpha: 0.2, width: 1 },
} as const;
type Kind = keyof typeof STYLES;

export function decodeLines(f: LineFile): number[][] {
  return f.lines.map((d) => {
    const out: number[] = [];
    let x = 0;
    let y = 0;
    for (let i = 0; i < d.length; i += 2) {
      x += d[i]!;
      y += d[i + 1]!;
      out.push(x / f.q, y / f.q);
    }
    return out;
  });
}

const fileCache = new Map<Kind, Promise<number[][]>>();
function loadLines(kind: Kind): Promise<number[][]> {
  let p = fileCache.get(kind);
  if (!p) {
    p = fetch(`/boundaries/${kind}.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`boundaries ${r.status}`);
        return r.json() as Promise<LineFile>;
      })
      .then(decodeLines);
    p.catch(() => fileCache.delete(kind));
    fileCache.set(kind, p);
  }
  return p;
}

function create(ctx: LayerContext): LayerInstance {
  const { viewer } = ctx;
  const prims = new Map<Kind, Primitive>();
  const materials = new Map<Kind, Material>();
  let visible = true;
  let opacity = 1;
  let destroyed = false;
  let countiesWanted = false;

  const applyOpacity = () => {
    for (const [kind, m] of materials) {
      const s = STYLES[kind];
      m.uniforms.color = s.color.withAlpha(s.alpha * opacity);
    }
  };

  const build = async (kind: Kind) => {
    if (prims.has(kind)) return;
    const lines = await loadLines(kind);
    if (destroyed || prims.has(kind)) return;
    const s = STYLES[kind];
    const material = Material.fromType('Color', { color: s.color.withAlpha(s.alpha * opacity) });
    materials.set(kind, material);
    const prim = new Primitive({
      geometryInstances: lines
        .filter((l) => l.length >= 4)
        .map(
          (l) =>
            new GeometryInstance({
              geometry: new PolylineGeometry({
                positions: Cartesian3.fromDegreesArray(l),
                width: s.width,
                // Rhumb lines follow lines of latitude, like the source data's straight segments.
                arcType: ArcType.RHUMB,
              }),
            }),
        ),
      appearance: new PolylineMaterialAppearance({ material }),
      asynchronous: true,
    });
    prim.show = visible && (kind !== 'counties' || countiesWanted);
    viewer.scene.primitives.add(prim);
    prims.set(kind, prim);
    viewer.scene.requestRender();
  };

  // County lines only when zoomed in (thousands of short lines are noise from far away).
  const onCamera = () => {
    const want = viewer.camera.positionCartographic.height < COUNTY_MAX_HEIGHT;
    if (want === countiesWanted) return;
    countiesWanted = want;
    const p = prims.get('counties');
    if (p) p.show = visible && want;
    else if (want && visible) void build('counties');
    viewer.scene.requestRender();
  };
  const unsubCamera = viewer.camera.changed.addEventListener(onCamera);
  viewer.camera.percentageChanged = Math.min(viewer.camera.percentageChanged, 0.2);

  ctx.report({ state: 'loading' });
  Promise.all([build('countries'), build('states')])
    .then(() => {
      if (destroyed) return;
      onCamera();
      ctx.report({ state: 'ready', message: 'countries, states · counties when zoomed in' });
    })
    .catch((e: Error) => ctx.report({ state: 'error', message: e.message }));

  return {
    update: () => {},
    setVisible: (v) => {
      visible = v;
      for (const [kind, p] of prims) p.show = v && (kind !== 'counties' || countiesWanted);
      if (v && countiesWanted && !prims.has('counties')) void build('counties');
      viewer.scene.requestRender();
    },
    setOpacity: (o) => {
      opacity = o;
      applyOpacity();
      viewer.scene.requestRender();
    },
    destroy: () => {
      destroyed = true;
      unsubCamera();
      for (const p of prims.values()) viewer.scene.primitives.remove(p);
      prims.clear();
    },
  };
}

export const boundariesLayer: LayerDef = {
  id: 'boundaries',
  label: 'Boundaries',
  group: 'Map',
  description:
    'Country borders and coastlines, US state lines, and county lines when zoomed in, to help you stay oriented. Natural Earth and US Census data.',
  attribution: 'Natural Earth; US Census Bureau (via world-atlas, us-atlas)',
  defaultOn: true,
  defaultOpacity: 1,
  create,
};
