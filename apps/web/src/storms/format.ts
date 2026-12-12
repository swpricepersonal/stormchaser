import type { Cell, CellTrackPoint } from './types';

export const CELL_COLORS = {
  tornado: '#ff2a2a',
  rotation: '#ffb020',
  hail: '#33d17a',
  storm: '#3de0ff',
} as const;

const STRONG_MESO = 5;

/** Radar flags flicker scan to scan, so a cell's threat looks at its recent scans. */
const RECENT_MS = 15 * 60_000;

/** What a cell is doing now: the strongest signal in its last 15 min of scans (up to `t`). */
export function cellThreat(c: Cell, t = Infinity): keyof typeof CELL_COLORS {
  const upTo = c.track.filter((p) => Date.parse(p.t) <= t);
  const last = upTo.at(-1);
  if (!last) return 'storm';
  const recent = upTo.filter((p) => Date.parse(last.t) - Date.parse(p.t) <= RECENT_MS);
  if (recent.some((p) => p.tvs_flag)) return 'tornado';
  if (recent.some((p) => (p.meso_rank ?? 0) >= STRONG_MESO)) return 'rotation';
  if (recent.some((p) => (p.mesh_in ?? 0) >= 1.5)) return 'hail';
  return 'storm';
}

export const THREAT_LABEL = {
  tornado: 'Tornado signature',
  rotation: 'Rotating',
  hail: 'Large hail',
  storm: 'Strong storm',
} as const;

const COMPASS = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
];
export const compass = (deg: number) => COMPASS[Math.round(deg / 22.5) % 16]!;

export function motionText(p: CellTrackPoint | undefined): string {
  if (!p?.motion_kt || p.motion_dir_deg === undefined) return 'stationary';
  return `→ ${compass(p.motion_dir_deg)} ${Math.round(p.motion_kt)} kt`;
}

export const pct = (x: number | undefined) => `${Math.round((x ?? 0) * 100)}`;

export const BREAKDOWN_LABELS: Record<string, string> = {
  warnings: 'Warnings',
  rotation: 'Rotation',
  reports: 'Reports',
  hail: 'Hail',
  breadth: 'Breadth',
  lightning: 'Lightning',
};
