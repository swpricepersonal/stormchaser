import { useEffect, useRef } from 'react';
import { barbCanvas } from '../stations/barbs';
import { BUOY_NETWORK, type Ob } from '../stations/api';
import { HISTORY, obAt, obSummary, type StationView, useStations } from '../stations/stationsStore';
import { compass } from '../storms/format';
import { useClock } from '../time/clockStore';
import { hhmmZ } from '../time/timeUtils';
import { PinButton } from '../wall/Wall';

interface Series {
  label: string;
  unit: string;
  lines: { key: keyof Ob; color: string; name: string }[];
  /** Shown only for stations that report it (buoys). */
  optional?: boolean;
}

export const CHARTS: Series[] = [
  {
    label: 'Temperature / dewpoint',
    unit: '°F',
    lines: [
      { key: 'tmpf', color: '#ff7a59', name: 'temp' },
      { key: 'dwpf', color: '#33d17a', name: 'dew' },
    ],
  },
  {
    label: 'Wind / gust',
    unit: 'kt',
    lines: [
      { key: 'sknt', color: '#3de0ff', name: 'wind' },
      { key: 'gust', color: '#ffb020', name: 'gust' },
    ],
  },
  { label: 'Pressure', unit: 'hPa', lines: [{ key: 'mslp', color: '#c6a7ff', name: 'MSLP' }] },
  {
    label: 'Wave height',
    unit: 'ft',
    lines: [{ key: 'wvht', color: '#4da3ff', name: 'waves' }],
    optional: true,
  },
];

const W = 280;
const H = 64;
const PAD = 4;

/** Small line chart of the last HISTORY before t, with a cursor at t. */
export function MiniChart({ obs, t, series }: { obs: Ob[]; t: number; series: Series }) {
  const from = t - HISTORY;
  const pts = obs.filter((o) => o.t >= from && o.t <= t);
  const vals = pts.flatMap((o) =>
    series.lines.map((l) => o[l.key]).filter((v): v is number => typeof v === 'number'),
  );
  if (vals.length < 2) {
    return (
      <div className="mini-chart empty-chart">
        <span>{series.label}</span>
        <span className="mono">no data</span>
      </div>
    );
  }
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (hi - lo < 4) {
    const mid = (hi + lo) / 2;
    lo = mid - 2;
    hi = mid + 2;
  }
  const x = (tt: number) => PAD + ((tt - from) / HISTORY) * (W - 2 * PAD);
  const y = (v: number) => H - PAD - ((v - lo) / (hi - lo)) * (H - 2 * PAD);
  // Newest value of each line (special reports often skip some fields, e.g. pressure).
  const latestOf = (k: keyof Ob) =>
    [...pts].reverse().find((o) => typeof o[k] === 'number')?.[k] as number | undefined;
  return (
    <figure className="mini-chart">
      <figcaption>
        <span>{series.label}</span>
        <span className="mono">
          {series.lines
            .map((l) => latestOf(l.key))
            .filter((v) => v !== undefined)
            .map((v) => Math.round(v!))
            .join(' / ')}{' '}
          {series.unit}
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label={series.label}>
        {series.lines.map((l) => {
          const d = pts
            .filter((o) => typeof o[l.key] === 'number')
            .map(
              (o, i) => `${i ? 'L' : 'M'}${x(o.t).toFixed(1)},${y(o[l.key] as number).toFixed(1)}`,
            )
            .join('');
          return <path key={l.name} d={d} fill="none" stroke={l.color} strokeWidth={1.6} />;
        })}
        <line
          x1={x(t)}
          x2={x(t)}
          y1={0}
          y2={H}
          stroke="rgba(61,224,255,0.6)"
          strokeDasharray="2 3"
        />
        <text x={PAD} y={H - 2} className="axis">
          {Math.round(lo)}
        </text>
        <text x={PAD} y={10} className="axis">
          {Math.round(hi)}
        </text>
      </svg>
    </figure>
  );
}

function StationRow({ s, t, open }: { s: StationView; t: number; open: boolean }) {
  const o = obAt(s.obs, t);
  const buoy = s.network === BUOY_NETWORK;
  const charts = CHARTS.filter(
    (c) => !c.optional || s.obs.some((ob) => c.lines.some((l) => ob[l.key] !== undefined)),
  );
  const barb = barbCanvas(o?.sknt, o ? '#e8f1f8' : '#6b7c8c').toDataURL();
  const ref = useRef<HTMLLIElement>(null);
  // Bring the row into view when it opens (also when opened from a globe pin).
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [open]);
  return (
    <li ref={ref} className={`stn-row${open ? ' open' : ''}`}>
      <button
        className="stn-head"
        aria-expanded={open}
        onClick={() => useStations.getState().setOpen(open ? null : s.id)}
      >
        <img
          src={barb}
          alt=""
          className="stn-barb"
          style={{ transform: `rotate(${o?.drct ?? 0}deg)` }}
          width={28}
          height={28}
        />
        <span className="stn-main">
          <span className="stn-name">
            <span className="mono">{s.id}</span> {s.name.toLowerCase()}
          </span>
          <span className="stn-meta mono">
            {Math.round(s.distKm)} km {compass(s.bearing)}
            {o ? ` · ${obSummary(o)}` : ' · no recent ob'}
          </span>
        </span>
        {buoy ? (
          <span className="stn-wx mono">{s.kind === 'buoy' ? 'buoy' : 'coastal'}</span>
        ) : (
          o?.wx && <span className="stn-wx mono">{o.wx}</span>
        )}
      </button>
      {open && (
        <div className="stn-charts">
          {charts.map((c) => (
            <MiniChart key={c.label} obs={s.obs} t={t} series={c} />
          ))}
          {o?.raw && <p className="stn-raw mono">{o.raw}</p>}
          <div className="stn-foot">
            <span className="dr-foot mono">
              last {hhmmZ(t - HISTORY)}–{hhmmZ(t)}
            </span>
            <PinButton
              tile={{
                kind: 'station',
                id: s.id,
                title: `${s.id} · ${s.name.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase())}`,
                station: { id: s.id, name: s.name, network: s.network, lat: s.lat, lon: s.lon },
              }}
            />
          </div>
        </div>
      )}
    </li>
  );
}

/** Weather stations nearest the selected cell (or the event's centre). */
export function StationsList() {
  const { stations, state, anchor, openId } = useStations();
  const t = useClock((s) => Math.floor(s.time / 60_000) * 60_000);
  if (state === 'loading' && !stations.length) return <p className="empty">Loading stations…</p>;
  if (!stations.length) return <p className="empty">No weather stations or buoys within 200 km.</p>;
  return (
    <>
      <p className="dr-foot mono stn-anchor">nearest to {anchor?.label}</p>
      <ul className="stn-list">
        {stations.map((s) => (
          <StationRow key={`${s.network}-${s.id}`} s={s} t={t} open={s.id === openId} />
        ))}
      </ul>
    </>
  );
}
