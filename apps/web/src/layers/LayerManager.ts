import type { Viewer } from 'cesium';
import { JulianDate } from 'cesium';
import { useClock } from '../time/clockStore';
import { useLayers } from './layerStore';
import type { LayerDef, LayerInstance, TimeState } from './types';

/**
 * Keeps Cesium in sync with the clock and layer stores. A layer instance exists only while its
 * layer is switched on, so hidden layers cost nothing (no requests, no entities).
 */
export class LayerManager {
  private instances = new Map<string, LayerInstance>();
  private unsub: (() => void)[] = [];
  private lastTime: TimeState | undefined;
  private opacity = new Map<string, number>();

  constructor(
    private viewer: Viewer,
    private defs: LayerDef[],
  ) {
    const clock = viewer.clock;
    clock.shouldAnimate = false;

    const syncTime = () => {
      const { mode, time, range } = useClock.getState();
      const t: TimeState = { mode, time, range };
      const prev = this.lastTime;
      if (prev && prev.time === t.time && prev.range === t.range && prev.mode === t.mode) return;
      this.lastTime = t;
      clock.startTime = JulianDate.fromDate(new Date(range[0]));
      clock.stopTime = JulianDate.fromDate(new Date(range[1]));
      clock.currentTime = JulianDate.fromDate(new Date(time));
      for (const inst of this.instances.values()) inst.update(t);
      viewer.scene.requestRender();
    };

    const syncLayers = () => {
      const { user } = useLayers.getState();
      defs.forEach((def, i) => {
        const u = user[def.id];
        if (!u) return;
        let inst = this.instances.get(def.id);
        if (u.on && !inst) {
          inst = def.create({
            viewer,
            z: i,
            requestRender: () => viewer.scene.requestRender(),
            report: (s) => useLayers.getState().report(def.id, s),
          });
          this.instances.set(def.id, inst);
          this.opacity.delete(def.id);
          if (this.lastTime) inst.update(this.lastTime);
        } else if (!u.on && inst) {
          inst.destroy();
          this.instances.delete(def.id);
          this.opacity.delete(def.id);
          useLayers.getState().report(def.id, { state: 'idle' });
        }
        if (inst && this.opacity.get(def.id) !== u.opacity) {
          this.opacity.set(def.id, u.opacity);
          inst.setOpacity(u.opacity);
        }
      });
      viewer.scene.requestRender();
    };

    syncTime();
    syncLayers();
    this.unsub.push(
      useClock.subscribe(syncTime),
      // Status reports also live in this store; react only to on/off and opacity changes.
      useLayers.subscribe((s, prev) => s.user !== prev.user && syncLayers()),
    );
  }

  destroy() {
    this.unsub.forEach((u) => u());
    for (const inst of this.instances.values()) inst.destroy();
    this.instances.clear();
  }
}
