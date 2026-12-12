import {
  Cartesian3,
  Color,
  ColorMaterialProperty,
  ConstantProperty,
  CustomDataSource,
  Entity,
  JulianDate,
  PolygonHierarchy,
  TimeInterval,
  TimeIntervalCollection,
} from 'cesium';
import { MINUTE } from '../../time/timeUtils';
import type { LayerContext, LayerInstance, LayerStatus, TimeMarker, TimeState } from '../types';

/** Text shown on hover. Stored on each entity as `properties.tooltip`. */
export interface Tooltip {
  title: string;
  color: string;
  lines: string[];
  /** Optional small image (webcam thumbnail). */
  image?: string;
}

export interface VectorItem {
  id: string;
  /** Polygon rings ([lon, lat][]), outer ring first per polygon. Or a point. */
  polygons?: [number, number][][][];
  point?: [number, number];
  start: number;
  end: number;
  color: string;
  fillAlpha: number;
  outlineWidth?: number;
  /** Point size in px. */
  size?: number;
  tooltip: Tooltip;
}

export interface VectorFetchResult {
  items: VectorItem[];
  markers?: TimeMarker[];
  message?: string;
}

export interface VectorSource {
  /** Cache key for the data needed at this time state; refetch happens when it changes (see liveBucket). */
  key(t: TimeState): string;
  fetch(t: TimeState, signal: AbortSignal): Promise<VectorFetchResult>;
  /** Status line for the currently visible items. */
  summarize?(visible: VectorItem[], t: TimeState): string;
}

const julian = (t: number) => JulianDate.fromDate(new Date(t));

function toEntity(item: VectorItem): Entity[] {
  const color = Color.fromCssColorString(item.color);
  const availability = new TimeIntervalCollection([
    new TimeInterval({ start: julian(item.start), stop: julian(item.end), isStopIncluded: false }),
  ]);
  const properties = { tooltip: item.tooltip, layerItem: item.id };
  if (item.point) {
    return [
      new Entity({
        id: item.id,
        availability,
        position: Cartesian3.fromDegrees(item.point[0], item.point[1]),
        point: {
          pixelSize: item.size ?? 8,
          color: color.withAlpha(0.95),
          outlineColor: Color.BLACK.withAlpha(0.8),
          outlineWidth: 1.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties,
      }),
    ];
  }
  return (item.polygons ?? []).map(
    (rings, i) =>
      new Entity({
        id: `${item.id}#${i}`,
        availability,
        polygon: {
          hierarchy: new PolygonHierarchy(
            Cartesian3.fromDegreesArray(rings[0]!.flat()),
            rings.slice(1).map((h) => new PolygonHierarchy(Cartesian3.fromDegreesArray(h.flat()))),
          ),
          material: color.withAlpha(item.fillAlpha),
          height: 0,
          outline: false,
        },
        // Polygon outlines are 1 px on most GPUs; draw a polyline for a crisp, wider edge.
        polyline: {
          positions: Cartesian3.fromDegreesArray([...rings[0]!, rings[0]![0]!].flat()),
          width: item.outlineWidth ?? 2,
          material: color,
          clampToGround: false,
        },
        properties,
      }),
  );
}

/** Generic time-aware vector layer: fetch items for the clock's range, let Cesium show each by its availability. */
export class VectorLayer implements LayerInstance {
  private ds = new CustomDataSource();
  private items: VectorItem[] = [];
  private key = '';
  private fetchedAt = 0;
  private abort?: AbortController;
  private opacity = 1;
  private last?: TimeState;
  private markers: TimeMarker[] = [];
  private msg?: string;

  constructor(
    private ctx: LayerContext,
    private src: VectorSource,
  ) {
    void ctx.viewer.dataSources.add(this.ds);
  }

  update(t: TimeState) {
    this.last = t;
    const key = this.src.key(t);
    if (key !== this.key) void this.load(t, key);
    this.report();
  }

  private async load(t: TimeState, key: string) {
    this.abort?.abort();
    const ac = (this.abort = new AbortController());
    this.key = key;
    this.fetchedAt = Date.now();
    if (!this.items.length) this.ctx.report({ state: 'loading', message: 'Loading…' });
    try {
      const res = await this.src.fetch(t, ac.signal);
      if (ac.signal.aborted) return;
      this.items = res.items;
      this.markers = res.markers ?? [];
      this.msg = res.message;
      this.rebuild();
    } catch (err) {
      if (ac.signal.aborted) return;
      this.key = '';
      this.ctx.report({ state: 'error', message: String((err as Error).message ?? err) });
    } finally {
      if (this.abort === ac) this.abort = undefined;
    }
  }

  private rebuild() {
    const { entities } = this.ds;
    entities.suspendEvents();
    entities.removeAll();
    for (const item of this.items) for (const e of toEntity(item)) entities.add(e);
    entities.resumeEvents();
    this.applyOpacity();
    this.report();
    this.ctx.requestRender();
  }

  private report() {
    const t = this.last;
    if (!t || (!this.items.length && !this.fetchedAt)) return;
    const visible = this.items.filter((i) => i.start <= t.time && t.time < i.end);
    const s: LayerStatus = {
      state: 'ready',
      message: this.msg ?? this.src.summarize?.(visible, t) ?? `${visible.length} shown`,
      markers: this.markers,
    };
    this.ctx.report(s);
  }

  private applyOpacity() {
    const o = this.opacity;
    for (const e of this.ds.entities.values) {
      const item = this.items.find((i) => e.id === i.id || e.id.startsWith(i.id + '#'));
      if (!item) continue;
      const c = Color.fromCssColorString(item.color);
      if (e.polygon)
        e.polygon.material = new ColorMaterialProperty(c.withAlpha(item.fillAlpha * o));
      if (e.polyline) e.polyline.material = new ColorMaterialProperty(c.withAlpha(o));
      if (e.point) e.point.color = new ConstantProperty(c.withAlpha(0.95 * o));
    }
  }

  setVisible(v: boolean) {
    this.ds.show = v;
  }

  setOpacity(o: number) {
    if (o === this.opacity) return;
    this.opacity = o;
    this.applyOpacity();
    this.ctx.requestRender();
  }

  destroy() {
    this.abort?.abort();
    this.ctx.viewer.dataSources.remove(this.ds, true);
  }
}

/** GeoJSON Polygon/MultiPolygon → rings ([lon,lat][]) per polygon. */
export function geoRings(
  geom: { type: string; coordinates: unknown } | null,
): [number, number][][][] {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates as [number, number][][]];
  if (geom.type === 'MultiPolygon') return geom.coordinates as [number, number][][][];
  return [];
}

export async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
  return res.json() as Promise<T>;
}

/** Live refetch keys: bucket "now" so the key changes every `minutes`. */
export const liveBucket = (t: TimeState, minutes: number) =>
  t.mode === 'live'
    ? `live-${Math.floor(Date.now() / (minutes * MINUTE))}`
    : `${t.range[0]}-${t.range[1]}`;
