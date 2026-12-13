import {
  CallbackProperty,
  Cartesian2,
  Cartesian3,
  Color,
  CustomDataSource,
  Entity,
  HorizontalOrigin,
  JulianDate,
  LabelStyle,
  Matrix4,
  Transforms,
  VerticalOrigin,
} from 'cesium';
import { barbCanvas } from '../../stations/barbs';
import { obAt, type StationView, useStations } from '../../stations/stationsStore';
import { compass } from '../../storms/format';
import type { LayerContext, LayerDef, LayerInstance } from '../types';
import { enableClustering } from './clusters';

export const STATION_COLOR = '#e8f1f8';

export function obLine(s: StationView, t: number): string[] {
  const o = obAt(s.obs, t);
  if (!o) return ['no recent observation'];
  const lines = [
    [
      o.tmpf !== undefined && `${Math.round(o.tmpf)}°F`,
      o.dwpf !== undefined && `dew ${Math.round(o.dwpf)}°F`,
    ]
      .filter(Boolean)
      .join(' · '),
    o.sknt !== undefined
      ? `wind ${o.drct !== undefined ? compass(o.drct) + ' ' : ''}${Math.round(o.sknt)} kt${o.gust ? ` G${Math.round(o.gust)}` : ''}`
      : '',
    [o.mslp !== undefined && `${o.mslp.toFixed(1)} hPa`, o.wx].filter(Boolean).join(' · '),
    [
      o.wvht !== undefined && `waves ${o.wvht.toFixed(1)} ft`,
      o.wtmp !== undefined && `water ${Math.round(o.wtmp)}°F`,
    ]
      .filter(Boolean)
      .join(' · '),
  ].filter(Boolean);
  const age = Math.round((t - o.t) / 60_000);
  lines.push(`${new Date(o.t).toISOString().slice(11, 16)}Z (${age} min old)`);
  return lines;
}

function create(ctx: LayerContext): LayerInstance {
  const ds = new CustomDataSource('stations');
  void ctx.viewer.dataSources.add(ds);
  const offCluster = enableClustering(ds, STATION_COLOR, 'stations');
  const clockMs = (time: JulianDate) => JulianDate.toDate(time).getTime();

  const draw = () => {
    const { stations, state } = useStations.getState();
    // Remove before batching: see replaceEntities.ts.
    ds.entities.removeAll();
    ds.entities.suspendEvents();
    for (const s of stations) {
      const position = Cartesian3.fromDegrees(s.lon, s.lat);
      // Billboard "up" = local north, so rotating by -direction points the staff into the wind.
      const north = Matrix4.multiplyByPointAsVector(
        Transforms.eastNorthUpToFixedFrame(position),
        Cartesian3.UNIT_Y,
        new Cartesian3(),
      );
      ds.entities.add(
        new Entity({
          id: `stn-${s.network}-${s.id}`,
          position,
          properties: {
            layerItem: `stn-${s.id}`,
            tooltip: new CallbackProperty(
              (time) => ({
                title: `${s.id} · ${s.name}`,
                color: STATION_COLOR,
                lines: [...obLine(s, clockMs(time!)), 'click for charts'],
              }),
              false,
            ),
            station: s.id,
          },
          billboard: {
            image: new CallbackProperty((time) => {
              const o = obAt(s.obs, clockMs(time!));
              return barbCanvas(o?.sknt, o ? STATION_COLOR : '#6b7c8c');
            }, false),
            rotation: new CallbackProperty((time) => {
              const d = obAt(s.obs, clockMs(time!))?.drct;
              return d === undefined ? 0 : (-d * Math.PI) / 180;
            }, false),
            alignedAxis: north,
            width: 44,
            height: 44,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: new CallbackProperty((time) => {
              const o = obAt(s.obs, clockMs(time!));
              return o?.tmpf !== undefined ? `${Math.round(o.tmpf)}°` : '';
            }, false),
            font: '600 11px "JetBrains Mono", monospace',
            fillColor: Color.fromCssColorString('#ff9a6b'),
            outlineColor: Color.BLACK.withAlpha(0.85),
            outlineWidth: 3,
            style: LabelStyle.FILL_AND_OUTLINE,
            horizontalOrigin: HorizontalOrigin.RIGHT,
            verticalOrigin: VerticalOrigin.BOTTOM,
            pixelOffset: new Cartesian2(-6, -4),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        }),
      );
    }
    ds.entities.resumeEvents();
    ctx.report({
      state: state === 'loading' ? 'loading' : 'ready',
      message: stations.length
        ? `${stations.length} stations near the selected storm`
        : 'select a storm to show stations',
    });
    ctx.requestRender();
  };

  draw();
  const unsub = useStations.subscribe(
    (s, p) => (s.stations !== p.stations || s.state !== p.state) && draw(),
  );
  return {
    update: () => ctx.requestRender(),
    setVisible: (v) => {
      ds.show = v;
      ctx.requestRender();
    },
    setOpacity: () => {},
    destroy: () => {
      unsub();
      offCluster();
      void ctx.viewer.dataSources.remove(ds, true);
    },
  };
}

export const stationsLayer: LayerDef = {
  id: 'stations',
  label: 'Weather stations',
  group: 'Observations',
  description:
    'The 10 weather stations nearest the selected storm (airport ASOS, plus NDBC buoys and coastal stations within the last 45 days): wind barb (staff points into the wind; each full barb 10 kt), temperature in °F.',
  attribution: 'ASOS observations via Iowa Environmental Mesonet; buoys: NOAA NDBC',
  defaultOn: true,
  defaultOpacity: 1,
  create,
};
