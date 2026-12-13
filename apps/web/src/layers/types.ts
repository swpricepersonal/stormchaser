import type { Viewer } from 'cesium';
import type { ComponentType } from 'react';
import type { ClockMode } from '../time/clockStore';

export type LayerGroup =
  'Satellite' | 'Radar' | 'Expert' | 'Hazards' | 'Observations' | 'Outlooks' | 'Base';

export interface TimeState {
  mode: ClockMode;
  time: number;
  range: [number, number];
}

/** A tick on the time scrubber (e.g. a tornado warning issued, a tornado report). */
export interface TimeMarker {
  t: number;
  kind: 'tornado-warning' | 'severe-warning' | 'tornado-report' | 'hail-report' | 'wind-report';
}

export interface LayerStatus {
  state: 'idle' | 'loading' | 'ready' | 'error' | 'unavailable';
  /** Short text for the layer panel: "12 active", "frame 20:00Z", an error, or why it's unavailable. */
  message?: string;
  markers?: TimeMarker[];
}

export interface LayerContext {
  viewer: Viewer;
  requestRender(): void;
  report(status: LayerStatus): void;
  /** Imagery stacking: higher z draws on top. */
  z: number;
}

export interface LayerInstance {
  /** Called whenever time/range/mode change (and once after creation). Cheap when nothing changed. */
  update(t: TimeState): void;
  setVisible(v: boolean): void;
  setOpacity(o: number): void;
  destroy(): void;
}

export interface LayerDef {
  id: string;
  label: string;
  group: LayerGroup;
  description: string;
  attribution: string;
  defaultOn: boolean;
  defaultOpacity: number;
  /** Layers sharing an exclusive group behave like radio buttons (e.g. satellite products). */
  exclusive?: string;
  /** Extra settings shown under the layer row while it is on. */
  Controls?: ComponentType;
  create(ctx: LayerContext): LayerInstance;
}
