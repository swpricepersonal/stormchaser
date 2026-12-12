import type { Cell } from '../storms/types';
import { useClock } from '../time/clockStore';
import { hhmmZ } from '../time/timeUtils';

const W = 280;
const H = 56;
const PAD = 4;

/** Points of a cell's track that have a flash rate, up to time t. */
export function flashSeries(c: Cell, t: number): { t: number; v: number }[] {
  return c.track
    .filter(
      (p) =>
        p.lightning_rate_fpm !== undefined && p.lightning_rate_fpm !== null && Date.parse(p.t) <= t,
    )
    .map((p) => ({ t: Date.parse(p.t), v: p.lightning_rate_fpm as number }));
}

/** Flash rate (flashes/min within 15 km) along the selected cell's track. A rising rate
 * ("lightning jump") often comes before severe weather. */
export function FlashRateChart({ cell }: { cell: Cell }) {
  const t = useClock((s) => Math.floor(s.time / 60_000) * 60_000);
  const pts = flashSeries(cell, t);
  if (pts.length < 2) {
    return (
      <p className="dr-foot mono">
        {cell.summary?.max_flash_rate === null || cell.summary?.max_flash_rate === undefined
          ? 'No lightning data for this cell (GLM starts in 2017).'
          : 'Not enough lightning history yet.'}
      </p>
    );
  }
  const from = pts[0]!.t;
  const to = Math.max(pts.at(-1)!.t, from + 1);
  const hi = Math.max(10, ...pts.map((p) => p.v));
  const x = (tt: number) => PAD + ((tt - from) / (to - from)) * (W - 2 * PAD);
  const y = (v: number) => H - PAD - (v / hi) * (H - 2 * PAD);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const area = `${d}L${x(to).toFixed(1)},${H - PAD}L${x(from).toFixed(1)},${H - PAD}Z`;
  return (
    <figure className="mini-chart flash-chart">
      <figcaption>
        <span>Lightning · flashes/min</span>
        <span className="mono">
          now {Math.round(pts.at(-1)!.v)} · peak {Math.round(Math.max(...pts.map((p) => p.v)))}
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label="Flash rate">
        <path d={area} fill="rgba(255, 242, 122, 0.15)" />
        <path d={d} fill="none" stroke="#fff27a" strokeWidth={1.6} />
        <text x={PAD} y={10} className="axis">
          {Math.round(hi)}
        </text>
        <text x={W - PAD} y={H - 2} className="axis" textAnchor="end">
          {hhmmZ(to)}
        </text>
        <text x={PAD + 14} y={H - 2} className="axis">
          {hhmmZ(from)}
        </text>
      </svg>
    </figure>
  );
}
