import {
  Credit,
  ImageryLayer,
  WebMapTileServiceImageryProvider,
  WebMercatorTilingScheme,
} from 'cesium';
import { compact, floorTo, hhmmZ, MINUTE } from '../../time/timeUtils';
import type { LayerContext, LayerDef, LayerInstance, TimeState } from '../types';
import { frameAt, frameIntervals } from './frames';
import { addImagery, removeImagery } from './stack';

/**
 * US NEXRAD base reflectivity mosaic (IEM, 5-minute frames, archive back to 2010+).
 * Tiles: mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::USCOMP-N0Q-YYYYMMDDHHMI/{z}/{x}/{y}.png
 */
const STEP_MIN = 5;
const HOLD = 10 * MINUTE;
const credit = new Credit('NEXRAD mosaic: Iowa Environmental Mesonet');

class RadarInstance implements LayerInstance {
  private layer?: ImageryLayer;
  private frames: number[] = [];
  private key = '';
  private visible = true;
  private opacity = 0.8;

  constructor(private ctx: LayerContext) {}

  update(t: TimeState) {
    // Live: the newest frame is usually ready within ~5 min.
    const end = floorTo(
      t.mode === 'live' ? Math.min(t.range[1], Date.now() - 5 * MINUTE) : t.range[1],
      STEP_MIN,
    );
    const start = floorTo(t.range[0], STEP_MIN);
    const key = `${start}-${end}`;
    if (key !== this.key) {
      this.key = key;
      this.frames = [];
      for (let f = start; f <= end; f += STEP_MIN * MINUTE) this.frames.push(f);
      this.rebuild();
    }
    const f = frameAt(this.frames, t.time, HOLD);
    if (this.layer) this.layer.show = this.visible && f !== undefined;
    this.ctx.report(
      f === undefined
        ? { state: 'unavailable', message: 'No mosaic frame for this time yet' }
        : { state: 'ready', message: `frame ${hhmmZ(f)}` },
    );
  }

  private rebuild() {
    const { viewer, z } = this.ctx;
    removeImagery(viewer, this.layer);
    const provider = new WebMapTileServiceImageryProvider({
      url: 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::USCOMP-N0Q-{Time}/{TileMatrix}/{TileCol}/{TileRow}.png',
      layer: 'nexrad',
      style: 'default',
      format: 'image/png',
      tileMatrixSetID: 'GoogleMapsCompatible',
      tilingScheme: new WebMercatorTilingScheme(),
      maximumLevel: 8,
      credit,
      clock: viewer.clock,
      times: frameIntervals(this.frames, (t) => ({ Time: compact(t) }), HOLD),
    });
    this.layer = addImagery(viewer, new ImageryLayer(provider, { alpha: this.opacity }), z);
  }

  setVisible(v: boolean) {
    this.visible = v;
    if (this.layer) this.layer.show = v;
  }

  setOpacity(o: number) {
    this.opacity = o;
    if (this.layer) this.layer.alpha = o;
    this.ctx.requestRender();
  }

  destroy() {
    removeImagery(this.ctx.viewer, this.layer);
    this.layer = undefined;
  }
}

export const radarLayer: LayerDef = {
  id: 'radar-n0q',
  label: 'NEXRAD reflectivity (US mosaic)',
  group: 'Radar',
  description: 'Lowest-tilt base reflectivity from all US radars, 5-minute frames.',
  attribution: 'NOAA NEXRAD via Iowa Environmental Mesonet',
  defaultOn: true,
  defaultOpacity: 0.8,
  create: (ctx) => new RadarInstance(ctx),
};
