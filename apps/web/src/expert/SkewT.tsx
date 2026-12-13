import { barbParts } from '../stations/barbs';
import { type Level, parcelAt } from './sounding';

/**
 * A compact skew-T log-p diagram: temperature (red), dewpoint (green), the surface parcel
 * (dashed), dry adiabats, and wind barbs on the right.
 */
const W = 300;
const H = 300;
const PW = 250; // plot width; barbs to the right
const P_BOT = 1050;
const P_TOP = 100;
const T_MIN = -40;
const T_MAX = 50;
const SKEW = 0.7; // x pixels per y pixel up: isotherms lean right, so real profiles stand upright

/** Pixels from the top: log-pressure, 1050 hPa at the bottom. */
const y = (p: number) => (H * Math.log(p / P_TOP)) / Math.log(P_BOT / P_TOP);
const x = (tc: number, p: number) => ((tc - T_MIN) / (T_MAX - T_MIN)) * PW + SKEW * (H - y(p));

const path = (pts: [number, number][]) =>
  pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('');

function Barb({ l, at }: { l: Level; at: number }) {
  const { pennants, barbs, half } = barbParts(l.sknt!);
  const len = 22;
  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (let i = 0; i < pennants; i++, pos += 6)
    parts.push(<path key={`p${i}`} d={`M0,${-len + pos}l9,3l-9,3z`} />);
  for (let i = 0; i < barbs; i++, pos += 4)
    parts.push(<line key={`b${i}`} x1={0} y1={-len + pos} x2={9} y2={-len + pos - 3} />);
  if (half) {
    if (!pennants && !barbs) pos = 4;
    parts.push(<line key="h" x1={0} y1={-len + pos} x2={5} y2={-len + pos - 2} />);
  }
  return (
    <g transform={`translate(${PW + 26},${at}) rotate(${l.drct})`}>
      {l.sknt! < 2.5 ? (
        <circle r={3} fill="none" />
      ) : (
        <>
          <line x1={0} y1={0} x2={0} y2={-len} />
          {parts}
        </>
      )}
    </g>
  );
}

export function SkewT({ levels }: { levels: Level[] }) {
  const prof = levels
    .filter((l) => l.pres >= P_TOP && l.pres <= P_BOT)
    .sort((a, b) => b.pres - a.pres);
  const temp = prof.filter((l) => l.tmpc !== null);
  const dew = prof.filter((l) => l.dwpc !== null);
  const sfc = prof.find((l) => l.tmpc !== null && l.dwpc !== null);
  const parcel: [number, number][] = [];
  if (sfc) {
    for (let p = sfc.pres; p >= P_TOP + 50; p -= 10) {
      parcel.push([x(parcelAt(sfc.tmpc!, sfc.dwpc!, sfc.pres, p), p), y(p)]);
    }
  }
  // Barbs: about every 40 px of height.
  const winds: Level[] = [];
  let lastY = Infinity;
  for (const l of prof) {
    if (l.drct === null || l.sknt === null) continue;
    if (Math.abs(y(l.pres) - lastY) >= 20) {
      winds.push(l);
      lastY = y(l.pres);
    }
  }
  const isobars = [1000, 850, 700, 500, 400, 300, 200];
  const isotherms: number[] = [];
  for (let t = -100; t <= 50; t += 10) isotherms.push(t);
  const adiabats = [-20, 0, 20, 40, 60, 80].map((theta) => {
    const pts: [number, number][] = [];
    for (let p = P_BOT; p >= P_TOP; p -= 25) {
      pts.push([x((theta + 273.15) * Math.pow(p / 1000, 0.286) - 273.15, p), y(p)]);
    }
    return pts;
  });
  return (
    <svg
      className="skewt"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="Skew-T diagram of the sounding"
    >
      <defs>
        <clipPath id="skewt-clip">
          <rect x={0} y={0} width={PW} height={H} />
        </clipPath>
      </defs>
      <rect x={0} y={0} width={PW} height={H} className="skewt-bg" />
      <g clipPath="url(#skewt-clip)">
        {adiabats.map((pts, i) => (
          <path key={i} d={path(pts)} className="skewt-adiabat" />
        ))}
        {isotherms.map((t) => (
          <line
            key={t}
            x1={x(t, P_BOT)}
            y1={H}
            x2={x(t, P_TOP)}
            y2={0}
            className={t === 0 ? 'skewt-zero' : 'skewt-iso'}
          />
        ))}
        {isobars.map((p) => (
          <line key={p} x1={0} y1={y(p)} x2={PW} y2={y(p)} className="skewt-iso" />
        ))}
        {parcel.length > 1 && <path d={path(parcel)} className="skewt-parcel" />}
        <path d={path(dew.map((l) => [x(l.dwpc!, l.pres), y(l.pres)]))} className="skewt-dew" />
        <path d={path(temp.map((l) => [x(l.tmpc!, l.pres), y(l.pres)]))} className="skewt-temp" />
      </g>
      {isobars.map((p) => (
        <text key={p} x={3} y={y(p) - 2} className="skewt-label">
          {p}
        </text>
      ))}
      <g className="skewt-barbs">
        {winds.map((l) => (
          <Barb key={l.pres} l={l} at={y(l.pres)} />
        ))}
      </g>
    </svg>
  );
}
