import type { ClusterPick } from '../layers/vector/clusters';
import type { Tooltip } from '../layers/vector/geojsonLayer';
import { STATION_COLOR } from '../layers/vector/stations';
import { WEBCAM_COLOR } from '../layers/vector/webcams';

const NAMES: Record<string, [string, string]> = {
  stations: ['weather station', STATION_COLOR],
  webcams: ['webcam', WEBCAM_COLOR],
};

export function clusterTooltip(c: ClusterPick): Tooltip {
  const [name, color] = NAMES[c.kind] ?? ['item', '#ffffff'];
  const titles = c.entities
    .map((e) => e.properties?.getValue()?.tooltip?.title as string | undefined)
    .filter(Boolean)
    .slice(0, 4) as string[];
  return {
    title: `${c.entities.length} ${name}s`,
    color,
    lines: [...titles, 'click to zoom in'],
  };
}
