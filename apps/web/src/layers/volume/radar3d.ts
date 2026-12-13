import { BoundingSphere, Cartesian3, HeadingPitchRange, Math as CMath } from 'cesium';
import { useRadar3d } from '../../radar/radar3dStore';
import { MAX_SITE_KM, nearestSite, type RadarSite, volumeAt } from '../../radar/volumes';
import { RadarVolumePrimitive } from '../../radar/volumePrimitive';
import type { VolumeError, VolumeRequest, VolumeResult } from '../../radar/volume.worker';
import { selectedCell, selectedEvent, useEvents } from '../../storms/eventsStore';
import type { Cell } from '../../storms/types';
import { useClock } from '../../time/clockStore';
import type { LayerContext, LayerDef, LayerInstance, TimeState } from '../types';
import { Radar3dControls } from './Radar3dControls';

/** Gates farther than this from the storm are left out. */
const RADIUS_M = 110_000;
/** Lowest gate kept by the worker; the slider can only raise it. */
const DECODE_MIN_DBZ = 10;

/** Point budget by device: phones and small screens get fewer sprites. */
export function pointBudget(): number {
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  const small = typeof window !== 'undefined' && window.innerWidth < 900;
  return coarse || small ? 250_000 : 600_000;
}

/** Where to look: the selected cell, else the event's lead cell, else the event's centre. */
export function targetAt(t: number): { lat: number; lon: number } | null {
  const s = useEvents.getState();
  const e = selectedEvent(s);
  if (!e) return null;
  const at = (c: Cell | undefined) => {
    if (!c) return null;
    let p = c.track[0];
    for (const q of c.track) if (Date.parse(q.t) <= t) p = q;
    return p ? { lat: p.lat, lon: p.lon } : null;
  };
  const cell = at(selectedCell(s)) ?? at(e.cells?.[0]);
  if (cell) return cell;
  const [w, so, ea, n] = e.bbox;
  return { lat: (so + n) / 2, lon: (w + ea) / 2 };
}

/** East/north metres of a point from a radar (flat approximation, fine within 230 km). */
function enuOffset(site: RadarSite, lat: number, lon: number) {
  const north = (lat - site.lat) * 111_195;
  const east = (lon - site.lon) * 111_195 * Math.cos(CMath.toRadians(site.lat));
  return { east, north };
}

const hhmm = (iso: string) => iso.slice(11, 16) + 'Z';

function create(ctx: LayerContext): LayerInstance {
  const { viewer } = ctx;
  const worker = new Worker(new URL('../../radar/volume.worker.ts', import.meta.url), {
    type: 'module',
  });
  let prim: RadarVolumePrimitive | null = null;
  let visible = true;
  let opacity = 1;
  let wantKey = '';
  let reqId = 0;
  let time = useClock.getState().time;
  let destroyed = false;
  /** Site of the volume being decoded. */
  let pending: RadarSite | null = null;

  const applySettings = () => {
    if (!prim) return;
    const s = useRadar3d.getState();
    prim.minDbz = s.minDbz;
    prim.minAltM = s.minAltKm * 1000;
    prim.maxAltM = s.maxAltKm * 1000;
    prim.opacity = opacity;
    prim.show = visible;
    ctx.requestRender();
  };

  const replace = (next: RadarVolumePrimitive | null) => {
    if (prim) viewer.scene.primitives.remove(prim); // destroys it
    prim = next;
    if (prim) viewer.scene.primitives.add(prim);
    applySettings();
  };

  worker.onmessage = (e: MessageEvent<VolumeResult | VolumeError>) => {
    const m = e.data;
    if (destroyed || m.id !== reqId) return; // a newer request superseded this one
    if (!m.ok) {
      ctx.report({ state: 'error', message: m.error.slice(0, 80) });
      return;
    }
    const site = pending;
    if (!site) return;
    replace(
      new RadarVolumePrimitive({
        positions: m.positions,
        dbz: m.dbz,
        count: m.count,
        lat: m.lat ?? site.lat,
        lon: m.lon ?? site.lon,
        elevationM: m.elevationM ?? site.elevationM,
      }),
    );
    useRadar3d.setState({
      info: {
        site: site.icao,
        time: m.volumeTime,
        count: m.count,
        keptMinDbz: m.keptMinDbz,
        timings: m.timings,
      },
    });
    const k = m.count >= 1000 ? `${Math.round(m.count / 1000)}k` : String(m.count);
    ctx.report({
      state: 'ready',
      message: m.count
        ? `${site.icao} ${hhmm(m.volumeTime)} · ${k} points`
        : `${site.icao} ${hhmm(m.volumeTime)} · no echoes near the storm`,
    });
  };
  let gen = 0;
  const sync = async () => {
    const my = ++gen;
    const target = targetAt(time);
    if (!target) {
      wantKey = '';
      replace(null);
      useRadar3d.setState({ info: null });
      ctx.report({ state: 'idle', message: 'select a storm to load its radar volume' });
      return;
    }
    const site = nearestSite(target.lat, target.lon);
    if (!site) {
      wantKey = '';
      replace(null);
      ctx.report({ state: 'unavailable', message: `no radar within ${MAX_SITE_KM} km` });
      return;
    }
    const vol = await volumeAt(site.icao, time);
    if (my !== gen || destroyed) return;
    if (!vol) {
      wantKey = '';
      replace(null);
      ctx.report({ state: 'unavailable', message: `${site.icao}: no volume near this time` });
      return;
    }
    // Re-centre the crop only when the storm has moved ~20 km.
    const c = enuOffset(site, target.lat, target.lon);
    const key = `${vol.url}|${Math.round(c.east / 20_000)},${Math.round(c.north / 20_000)}`;
    if (key === wantKey) return;
    wantKey = key;
    pending = site;
    ctx.report({
      state: 'loading',
      message: `${site.icao} ${hhmm(new Date(vol.t).toISOString())} loading…`,
    });
    const req: VolumeRequest = {
      id: ++reqId,
      url: vol.url,
      minDbz: DECODE_MIN_DBZ,
      center: c,
      radiusM: RADIUS_M,
      maxPoints: pointBudget(),
    };
    worker.postMessage(req);
  };

  const run = () => void sync();
  const offEvents = useEvents.subscribe((s, p) => {
    if (
      s.selectedEventId !== p.selectedEventId ||
      s.selectedCellId !== p.selectedCellId ||
      s.events !== p.events
    )
      run();
  });
  const offSettings = useRadar3d.subscribe((s, p) => {
    if (s.minDbz !== p.minDbz || s.minAltKm !== p.minAltKm || s.maxAltKm !== p.maxAltKm)
      applySettings();
    if (s.tiltRequest !== p.tiltRequest && prim) {
      const t = targetAt(time);
      // Low and side-on, so the storm's vertical structure shows.
      if (t)
        viewer.camera.flyToBoundingSphere(
          new BoundingSphere(Cartesian3.fromDegrees(t.lon, t.lat, 4000), 1),
          {
            offset: new HeadingPitchRange(CMath.toRadians(20), CMath.toRadians(-22), 140_000),
            duration: 2,
          },
        );
    }
  });

  return {
    update(t: TimeState) {
      time = t.time;
      run();
    },
    setVisible(v) {
      visible = v;
      applySettings();
    },
    setOpacity(o) {
      opacity = o;
      applySettings();
    },
    destroy() {
      destroyed = true;
      offEvents();
      offSettings();
      worker.terminate();
      replace(null);
      useRadar3d.setState({ info: null });
    },
  };
}

export const radar3dLayer: LayerDef = {
  id: 'radar3d',
  label: '3D radar volume',
  group: 'Radar',
  description:
    'The full NEXRAD Level II volume scan from the radar nearest the selected storm, drawn in 3D: tilt the globe to see the core, hook echo and anvil. Slice by reflectivity and altitude. Loads on demand (a few seconds per volume).',
  attribution: 'NOAA NEXRAD Level II via the Unidata/AWS open data archive',
  defaultOn: false,
  defaultOpacity: 1,
  Controls: Radar3dControls,
  create,
};
