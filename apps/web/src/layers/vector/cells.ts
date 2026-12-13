import {
  CallbackProperty,
  Cartesian2,
  Cartesian3,
  Color,
  CustomDataSource,
  Entity,
  ExtrapolationType,
  DistanceDisplayCondition,
  HorizontalOrigin,
  JulianDate,
  LabelStyle,
  PolylineDashMaterialProperty,
  SampledPositionProperty,
  TimeInterval,
  TimeIntervalCollection,
  VerticalOrigin,
} from 'cesium';
import { cellNames } from '../../storms/cellNames';
import { useEvents } from '../../storms/eventsStore';
import { CELL_COLORS, cellThreat, motionText, THREAT_LABEL } from '../../storms/format';
import type { Cell, CellTrackPoint, StormEvent } from '../../storms/types';
import { hhmmZ, MINUTE } from '../../time/timeUtils';
import type { LayerContext, LayerDef, LayerInstance } from '../types';

/** A cell stays on the map this long after its last radar scan. */
const HOLD = 20 * MINUTE; // matches the tracker's "active" window
const PROJECT_MIN = 30;
const KT_TO_KMH = 1.852;
/** Highlight ring: cyan (the app's accent, absent from the radar colours) on a dark rim. */
const RING_COLOR = '#3de0ff';
const RING_PX = 40;
const PULSE_MS = 900;
/** Other cells fade to this while one is selected. */
const DIM = 0.4;
/** Cell names on the dots only show closer than this (camera distance, m). */
const NAME_MAX_M = 1_500_000;

let ring: HTMLCanvasElement | null = null;
function ringImage(): HTMLCanvasElement {
  if (ring) return ring;
  const c = document.createElement('canvas');
  c.width = c.height = RING_PX * 2;
  const g = c.getContext('2d')!;
  g.scale(2, 2);
  const r = RING_PX / 2;
  g.beginPath();
  g.arc(r, r, r - 4, 0, Math.PI * 2);
  g.lineWidth = 5;
  g.strokeStyle = 'rgba(6,8,11,0.8)';
  g.stroke();
  g.lineWidth = 2.5;
  g.strokeStyle = RING_COLOR;
  g.stroke();
  ring = c;
  return c;
}

/** Pulse: the ring shrinks from 2.2× to 1× over PULSE_MS after a new selection. */
export function pulseScale(sinceMs: number): number {
  if (!(sinceMs >= 0) || sinceMs >= PULSE_MS) return 1;
  const k = 1 - sinceMs / PULSE_MS;
  return 1 + 1.2 * k * k;
}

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

interface Look {
  selected: boolean;
  hovered: boolean;
  /** Another cell is selected: fade this one. */
  dimmed: boolean;
  /** Short name drawn by the dot (cells of the selected storm), else null. */
  name: string | null;
  pulseStart: number;
}

function cellEntities(c: Cell, e: StormEvent, rank: number, look: Look): Entity[] {
  const { selected, hovered, dimmed, name } = look;
  const track = c.track;
  if (!track.length) return [];
  const threat = cellThreat(c);
  const base = Color.fromCssColorString(CELL_COLORS[threat]);
  const color = dimmed && !hovered ? base.withAlpha(DIM) : base;
  const start = ms(track[0]!);
  const last = ms(track.at(-1)!);
  // A selected cell stays on the map after it ends, at its last position, so picking an
  // ended cell from the list still shows where it was.
  const end = selected ? last + 7 * 24 * 60 * MINUTE : last + HOLD;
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
    title: `${THREAT_LABEL[threat]} · Cell ${name ?? cellNames(e).get(c.id) ?? c.id}`,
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
  const fade = dimmed && !hovered ? DIM : 1;
  const current = () => track[Math.max(0, cachedIdx)];
  const extra: Entity[] = [];
  if (selected || hovered) {
    extra.push(
      new Entity({
        id: `cell-${c.id}-ring`,
        availability,
        position: samples,
        billboard: {
          image: ringImage(),
          width: RING_PX,
          height: RING_PX,
          color: hovered && !selected ? Color.WHITE.withAlpha(0.7) : Color.WHITE,
          scale: selected
            ? new CallbackProperty(() => pulseScale(performance.now() - look.pulseStart), false)
            : 1,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      }),
    );
  }
  if (selected) {
    // Name and what the cell is doing now, beside the ring.
    extra.push(
      new Entity({
        id: `cell-${c.id}-label`,
        availability,
        position: samples,
        label: {
          text: new CallbackProperty((time) => {
            refresh(time!);
            const p = current();
            if (JulianDate.toDate(time!).getTime() > last + HOLD)
              return `Cell ${name ?? c.id} · last seen ${hhmmZ(last)}`;
            return [
              `Cell ${name ?? c.id}`,
              p?.max_dbz !== undefined ? `${Math.round(p.max_dbz)} dBZ` : '',
              motionText(p).replace('→ ', ''),
            ]
              .filter(Boolean)
              .join(' · ');
          }, false),
          font: '600 13px Inter, system-ui, sans-serif',
          fillColor: Color.WHITE,
          showBackground: true,
          backgroundColor: Color.fromCssColorString('#0b1118').withAlpha(0.85),
          backgroundPadding: new Cartesian2(7, 4),
          horizontalOrigin: HorizontalOrigin.LEFT,
          verticalOrigin: VerticalOrigin.CENTER,
          pixelOffset: new Cartesian2(RING_PX / 2 + 4, 0),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      }),
    );
  } else if (name) {
    extra.push(
      new Entity({
        id: `cell-${c.id}-name`,
        availability,
        position: samples,
        label: {
          text: name,
          font: '600 11px Inter, system-ui, sans-serif',
          fillColor: Color.WHITE.withAlpha(dimmed && !hovered ? 0.55 : 0.95),
          outlineColor: Color.BLACK.withAlpha(0.85),
          outlineWidth: 3,
          style: LabelStyle.FILL_AND_OUTLINE,
          horizontalOrigin: HorizontalOrigin.LEFT,
          verticalOrigin: VerticalOrigin.CENTER,
          pixelOffset: new Cartesian2(8, 0),
          distanceDisplayCondition: new DistanceDisplayCondition(0, NAME_MAX_M),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      }),
    );
  }
  return [
    ...extra,
    new Entity({
      id: `cell-${c.id}`,
      availability,
      position: samples,
      properties,
      point: {
        pixelSize: selected ? 15 : strong ? 11 : rank < 3 ? 8 : 6,
        color,
        outlineColor: selected ? Color.WHITE : Color.BLACK.withAlpha(0.7 * fade),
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
        material: base.withAlpha(selected ? 1 : 0.6 * (dimmed && !hovered ? 0.5 : 1)),
      },
    }),
    new Entity({
      id: `cell-${c.id}-ahead`,
      availability,
      polyline: {
        positions: aheadPositions,
        width: lineWidth,
        material: new PolylineDashMaterialProperty({
          color: base.withAlpha(0.85 * fade),
          dashLength: 10,
        }),
      },
    }),
  ];
}

/** Last scanned position of a cell at or before time t, however old (for showing it). */
export function cellLastPositionAt(c: Cell, t: number): Cartesian3 | undefined {
  const p = c.track[pointIndexAt(c.track, t)];
  return p && pos(p);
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

  let pulseStart = -Infinity;
  let pulseFrame = 0;
  // The globe only redraws on request: keep asking while the ring pulses.
  const pulse = () => {
    pulseStart = performance.now();
    cancelAnimationFrame(pulseFrame);
    const tick = () => {
      ctx.requestRender();
      if (performance.now() - pulseStart < PULSE_MS) pulseFrame = requestAnimationFrame(tick);
    };
    tick();
  };

  const draw = () => {
    const { events, selectedEventId, selectedCellId, hoverCellId, state, error } =
      useEvents.getState();
    // Remove before batching: see replaceEntities.ts.
    ds.entities.removeAll();
    ds.entities.suspendEvents();
    let count = 0;
    events.forEach((e, rank) => {
      const names = e.id === selectedEventId ? cellNames(e) : null;
      for (const c of e.cells ?? []) {
        const look: Look = {
          selected: c.id === selectedCellId,
          hovered: c.id === hoverCellId,
          dimmed: selectedCellId !== null && c.id !== selectedCellId,
          name: names?.get(c.id) ?? null,
          pulseStart,
        };
        for (const ent of cellEntities(c, e, rank, look)) ds.entities.add(ent);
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
    const picked = s.selectedCellId !== prev.selectedCellId;
    if (picked && s.selectedCellId) pulse();
    if (
      s.events !== prev.events ||
      picked ||
      s.selectedEventId !== prev.selectedEventId ||
      s.hoverCellId !== prev.hoverCellId ||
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
      cancelAnimationFrame(pulseFrame);
      void ctx.viewer.dataSources.remove(ds, true);
    },
  };
}

export const cellsLayer: LayerDef = {
  id: 'cells',
  label: 'Storm cells',
  group: 'Hazards',
  description:
    'Storm cells tracked across radars: dot = current position (red tornado signature, amber rotation, green large hail), solid line = path so far, dashed = next 30 min if it keeps moving. The selected cell has a cyan ring; the selected storm’s cells show their short names.',
  attribution: 'NEXRAD storm attributes via Iowa Environmental Mesonet; tracking by Stormchaser',
  defaultOn: true,
  defaultOpacity: 1,
  create,
};
