import { GIBS_PRODUCTS, gibsLayer } from './imagery/gibs';
import { radarLayer } from './imagery/radar';
import { hailSwathLayer, rotationTrackLayer } from './imagery/swaths';
import { radar3dLayer } from './volume/radar3d';
import type { LayerDef, LayerGroup } from './types';
import { cellsLayer } from './vector/cells';
import { hazardLayers } from './vector/hazards';
import { lightningLayer } from './vector/lightning';
import { stationsLayer } from './vector/stations';
import { webcamsLayer } from './vector/webcams';
import { windLayer } from './vector/wind';
import { boundariesLayer } from './vector/boundaries';
import { citiesLayer } from './vector/cities';

/**
 * Every map layer, bottom to top. Adding a layer = adding an entry here.
 * Array order is draw order (imagery z, and the order of the layer panel within a group).
 */
export const LAYERS: LayerDef[] = [
  ...GIBS_PRODUCTS.map(gibsLayer),
  radarLayer,
  radar3dLayer,
  hailSwathLayer,
  rotationTrackLayer,
  ...hazardLayers,
  cellsLayer,
  stationsLayer,
  webcamsLayer,
  lightningLayer,
  windLayer,
  boundariesLayer,
  citiesLayer,
];

export const GROUP_ORDER: LayerGroup[] = [
  'Hazards',
  'Radar',
  'Expert',
  'Observations',
  'Satellite',
  'Outlooks',
  'Map',
];

export const layerDefaults = () =>
  Object.fromEntries(LAYERS.map((l) => [l.id, { on: l.defaultOn, opacity: l.defaultOpacity }]));

export const layerExclusive = () => Object.fromEntries(LAYERS.map((l) => [l.id, l.exclusive]));
