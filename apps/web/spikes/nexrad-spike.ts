import type { DecodeRequest, DecodeResult } from '../src/radar/nexrad.worker';

const BUCKET = 'https://unidata-nexrad-level2.s3.amazonaws.com';
const CASES: Record<string, string> = {
  'KTLX 2013-05-20 20:03Z · Moore EF5 (gzip, legacy)': `${BUCKET}/2013/05/20/KTLX/KTLX20130520_200356_V06.gz`,
  'KICT 2024-05-06 05:05Z · large modern volume': `${BUCKET}/2024/05/06/KICT/KICT20240506_050522_V06`,
  'KTLX 2026-12-11 16:45Z · quiet winter day': `${BUCKET}/2026/12/11/KTLX/KTLX20261211_164549_V06`,
};

const sel = document.querySelector<HTMLSelectElement>('#case')!;
for (const k of Object.keys(CASES)) sel.add(new Option(k, CASES[k]));
const status = document.querySelector('#status')!;
const out = document.querySelector('#out')!;

// NWS-style reflectivity ramp.
const RAMP: [number, string][] = [
  [5, '#04e9e7'],
  [10, '#019ff4'],
  [15, '#0300f4'],
  [20, '#02fd02'],
  [25, '#01c501'],
  [30, '#008e00'],
  [35, '#fdf802'],
  [40, '#e5bc00'],
  [45, '#fd9500'],
  [50, '#fd0000'],
  [55, '#d40000'],
  [60, '#bc0000'],
  [65, '#f800fd'],
  [70, '#9854c6'],
  [75, '#fdfdfd'],
];
const color = (dbz: number) => {
  let c: string | null = null;
  for (const [t, col] of RAMP) if (dbz >= t) c = col;
  return c;
};

function drawPPI(r: DecodeResult) {
  const cv = document.querySelector<HTMLCanvasElement>('#ppi')!;
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, cv.width, cv.height);
  const maxR = 120_000;
  const scale = cv.width / 2 / maxR;
  const { azimuths, firstGateM, gateSizeM, gates, dbz } = r.ppi;
  const cx = cv.width / 2,
    cy = cv.height / 2;
  for (let i = 0; i < azimuths.length; i++) {
    const a0 = ((azimuths[i]! - 0.5 - 90) * Math.PI) / 180;
    const a1 = ((azimuths[i]! + 0.5 - 90) * Math.PI) / 180;
    for (let g = 0; g < gates; g++) {
      const v = dbz[i * gates + g]!;
      if (Number.isNaN(v)) continue;
      const c = color(v);
      if (!c) continue;
      const r0 = (firstGateM + g * gateSizeM) * scale;
      if (r0 > cv.width / 2) break;
      const r1 = r0 + gateSizeM * scale + 0.4;
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(cx, cy, r1, a0, a1);
      ctx.arc(cx, cy, r0, a1, a0, true);
      ctx.fill();
    }
  }
  ctx.strokeStyle = 'rgba(61,224,255,.25)';
  for (const km of [30, 60, 90, 120]) {
    ctx.beginPath();
    ctx.arc(cx, cy, km * 1000 * scale, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function drawSide(r: DecodeResult) {
  const cv = document.querySelector<HTMLCanvasElement>('#side')!;
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, cv.width, cv.height);
  const { positions, dbz, count } = r.points;
  const step = Math.max(1, Math.floor(count / 200_000));
  for (let i = 0; i < count; i += step) {
    const x = positions[i * 3]!,
      z = positions[i * 3 + 2]!;
    if (Math.abs(x) > 120_000 || z > 18_000) continue;
    const c = color(dbz[i]! / 2 - 32);
    if (!c) continue;
    ctx.fillStyle = c;
    ctx.fillRect(
      ((x + 120_000) / 240_000) * cv.width,
      cv.height - (z / 18_000) * cv.height,
      1.2,
      1.2,
    );
  }
}

const worker = new Worker(new URL('../src/radar/nexrad.worker.ts', import.meta.url), {
  type: 'module',
});
let started = 0;
worker.onmessage = (e: MessageEvent<DecodeResult | { ok: false; error: string }>) => {
  const r = e.data;
  const wall = Math.round(performance.now() - started);
  if (!r.ok) {
    status.textContent = 'failed';
    out.textContent = r.error;
    (window as unknown as { __nexrad: unknown }).__nexrad = r;
    return;
  }
  status.textContent = `done in ${wall} ms`;
  drawPPI(r);
  drawSide(r);
  const summary = {
    site: r.site,
    volumeTime: r.volumeTime,
    vcp: r.vcp,
    tilts: r.elevations.map((x) => `${x.angle.toFixed(1)}°×${x.radials}`).join(' '),
    timings: { ...r.timings, wallMs: wall },
    MB: {
      download: +(r.bytes.download / 1e6).toFixed(2),
      raw: +(r.bytes.raw / 1e6).toFixed(2),
      points: +(r.bytes.points / 1e6).toFixed(2),
    },
    pointsOver20dBZ: r.points.count,
  };
  out.textContent = JSON.stringify(summary, null, 2);
  (window as unknown as { __nexrad: unknown }).__nexrad = summary;
};

function run() {
  status.textContent = 'decoding…';
  (window as unknown as { __nexrad: unknown }).__nexrad = null;
  started = performance.now();
  worker.postMessage({ url: sel.value, minDbz: 20 } satisfies DecodeRequest);
}
document.querySelector('#go')!.addEventListener('click', run);
run();
