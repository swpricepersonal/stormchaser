import {
  CallbackProperty,
  Cartesian3,
  Color,
  CustomDataSource,
  Entity,
  ExtrapolationType,
  JulianDate,
  PolylineDashMaterialProperty,
  SampledPositionProperty,
  TimeInterval,
  TimeIntervalCollection,
} from 'cesium';
import { useEvents } from '../../storms/eventsStore';
import { CELL_COLORS, cellThreat, motionText, THREAT_LABEL } from '../../storms/format';
import type { Cell, CellTrackPoint, StormEvent } from '../../storms/types';
import { MINUTE } from '../../time/timeUtils';
import type { LayerContext, LayerDef, LayerInstance } from '../types';

/** A cell stays on the map this long after its last radar scan. */
const HOLD = 12 * MINUTE;
const PROJECT_MIN = 30;
const KT_TO_KMH = 1.852;

const julian = (t: number) => JulianDate.fromDate(new Date(t));
const ms = (p: CellTrackPoint) => Date.parse(p.t);
const pos = (p: { lat: number; lon: number }) => Cartesian3.fromDegrees(p.lon, p.lat);

/** Point `km` along `bearingDeg` from (lat, lon), flat-earth approximation (fine for < 100 km). */
export function offset(
  lat: number,
  lon: number,
  bearingDeg: number,
  km: number,
): { lat: number; lon: number } {
  const b = (bearingDeg * Math.PI) / 180;
  return {
    lat: lat + (km * Math.cos(b)) / 111,
    lon: lon + (km * Math.sin(b)) / (111 * Math.max(0.2, Math.cos((lat * Math.PI) / 180))),
  };
}

/** Index of the last track point at or before t, or -1. */
export function pointIndexAt(track: CellTrackPoint[], t: number): number {
  let i = -1;
  for (let k = 0; k < track.length && ms(track[k]!) <= t; k++) i = k;
  return i;
}

function cellEntities(c: Cell, e: StormEvent, selected: boolean, rank: number): Entity[] {
  const track = c.track;
  if (!track.length) return [];
  const threat = cellThreat(c);
  const color = Color.fromCssColorString(CELL_COLORS[threat]);
  const start = ms(track[0]!);
  const end = ms(track.at(-1)!) + HOLD;
  const availability = new TimeIntervalCollection([
    new TimeInterval({ start: julian(start), stop: julian(end) }),
  ]);
  const samples = new SampledPositionProperty();
  // Hold the last scan's position until the next run arrives (runs are 10 min apart).
  samples.forwardExtrapolationType = ExtrapolationType.HOLD;
  for (const p of track) samples.addSample(julian(ms(p)), pos(p));
  if (track.length === 1) samples.addSample(julian(start + 1), pos(track[0]!));

  // Positions depend only on which scan is current; cache on that index.
  let cachedIdx = -2;
  let past: Cartesian3[] = [];
  let ahead: Cartesian3[] = [];
  const refresh = (time: JulianDate) => {
    const i = pointIndexAt(track, JulianDate.toDate(time).getTime());
    if (i === cachedIdx) return;
    cachedIdx = i;
    past = track.slice(0, i + 1).map(pos);
    const p = track[i];
    ahead =
      p && p.motion_kt && p.motion_dir_deg !== undefined
        ? [
            pos(p),
            pos(
              offset(p.lat, p.lon, p.motion_dir_deg, (p.motion_kt * KT_TO_KMH * PROJECT_MIN) / 60),
            ),
          ]
        : [];
  };
  const pastPositions = new CallbackProperty((time) => (refresh(time!), past), false);
  const aheadPositions = new CallbackProperty((time) => (refresh(time!), ahead), false);

  const sm = c.summary;
  const tooltip = {
    title: `${THREAT_LABEL[threat]} · ${c.id}`,
    color: CELL_COLORS[threat],
    lines: [
      e.name.split(' · ')[0]!,
      `${motionText(track.at(-1))} · max ${sm?.max_dbz ?? '–'} dBZ${sm?.max_hail_in ? ` · hail ${sm.max_hail_in.toFixed(2)} in` : ''}`,
      [
        sm?.tvs_steps ? `TVS on ${sm.tvs_steps} scans` : '',
        sm?.strong_meso_steps ? `meso on ${sm.strong_meso_steps}` : '',
      ]
        .filter(Boolean)
        .join(' · ') || `tracked ${sm?.duration_min ?? 0} min`,
    ],
  };
  const properties = {
    tooltip,
    layerItem: `cell-${c.id}`,
    select: { eventId: e.id, cellId: c.id },
  };
  const strong = threat === 'tornado' || threat === 'rotation';
  const lineWidth = selected ? 4 : strong ? 2.5 : 1.5;
  return [
    new Entity({
      id: `cell-${c.id}`,
      availability,
      position: samples,
      properties,
      point: {
        pixelSize: selected ? 15 : strong ? 11 : rank < 3 ? 8 : 6,
        color,
        outlineColor: selected ? Color.WHITE : Color.BLACK.withAlpha(0.7),
        outlineWidth: selected ? 3 : 1.5,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    }),
    new Entity({
      id: `cell-${c.id}-past`,
      availability,
      properties,
      polyline: {
        positions: pastPositions,
        width: lineWidth,
        material: color.withAlpha(selected ? 0.95 : 0.6),
      },
    }),
    new Entity({
      id: `cell-${c.id}-ahead`,
      availability,
      polyline: {
        positions: aheadPositions,
        width: lineWidth,
        material: new PolylineDashMaterialProperty({
          color: color.withAlpha(0.85),
          dashLength: 10,
        }),
      },
    }),
  ];
}

/** Current position of the selected cell at time t (for camera follow). */
export function cellPositionAt(c: Cell, t: number): Cartesian3 | undefined {
  const i = pointIndexAt(c.track, t);
  const p = c.track[i];
  return p && t - ms(p) <= HOLD ? pos(p) : undefined;
}

function create(ctx: LayerContext): LayerInstance {
  const ds = new CustomDataSource('storm-cells');
  void ctx.viewer.dataSources.add(ds);

  const draw = () => {
    const { events, selectedCellId, state, error } = useEvents.getState();
    ds.entities.suspendEvents();
    ds.entities.removeAll();
    let count = 0;
    events.forEach((e, rank) => {
      for (const c of e.cells ?? []) {
        for (const ent of cellEntities(c, e, c.id === selectedCellId, rank)) ds.entities.add(ent);
        count++;
      }
    });
    ds.entities.resumeEvents();
    ctx.report(
      state === 'error'
        ? { state: 'error', message: error }
        : {
            state: state === 'ready' ? 'ready' : 'loading',
            message: `${count} cells in ${events.length} storms`,
          },
    );
    ctx.requestRender();
  };

  draw();
  const unsub = useEvents.subscribe((s, prev) => {
    if (
      s.events !== prev.events ||
      s.selectedCellId !== prev.selectedCellId ||
      s.state !== prev.state
    )
      draw();
  });
  return {
    update: () => ctx.requestRender(),
    setVisible: (v) => {
      ds.show = v;
      ctx.requestRender();
    },
    setOpacity: () => {}, // cells always draw at full strength (they are small)
    destroy: () => {
      unsub();
      void ctx.viewer.dataSources.remove(ds, true);
    },
  };
}

export const cellsLayer: LayerDef = {
  id: 'cells',
  label: 'Storm cells',
  group: 'Hazards',
  description:
    'Storm cells tracked across radars: dot = current position (red tornado signature, amber rotation, green large hail), solid line = path so far, dashed = next 30 min if it keeps moving.',
  attribution: 'NEXRAD storm attributes via Iowa Environmental Mesonet; tracking by Stormchaser',
  defaultOn: true,
  defaultOpacity: 1,
  create,
};
