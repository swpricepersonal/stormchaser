/**
 * Frame-rate harness (docs/DEVELOPMENT_PLAN.md Phase 5): open the app with `?bench` (or
 * `?bench=low|medium|high` to force a tier). It runs fixed scenes with continuous rendering and a
 * slow camera orbit, then shows median / p95 frame time per scene. Layer and quality settings are
 * put back afterwards. Numbers only mean something with the tab visible (hidden tabs throttle).
 */
import { Cartesian3, Math as CMath, type Viewer } from 'cesium';
import { useLayers } from '../layers/layerStore';
import { useClock } from '../time/clockStore';
import { useQuality, type Tier } from './tier';

interface Scene {
  name: string;
  layers: string[];
  play?: boolean;
  /** Camera height, m (looks at the central US). */
  height: number;
}

const SCENES: Scene[] = [
  { name: 'Globe only', layers: [], height: 9_000_000 },
  {
    name: 'Satellite + radar, playing 4x',
    layers: ['geocolor', 'radar-n0q', 'cells', 'warnings'],
    play: true,
    height: 4_000_000,
  },
  { name: 'Wind particles (surface)', layers: ['wind'], height: 9_000_000 },
  {
    name: 'Wind + satellite + radar',
    layers: ['wind', 'geocolor', 'radar-n0q'],
    height: 4_000_000,
  },
];
const WARMUP_MS = 3000;
const MEASURE_MS = 8000;

export interface BenchResult {
  scene: string;
  tier: Tier;
  frames: number;
  medianMs: number;
  p95Ms: number;
  /** Share of frames slower than 33 ms (below 30 fps). */
  slowPct: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Frame times while rendering every frame and orbiting the camera. */
function measure(viewer: Viewer, ms: number): Promise<number[]> {
  return new Promise((resolve) => {
    const deltas: number[] = [];
    const end = performance.now() + ms;
    let last = 0;
    const frame = (t: number) => {
      if (last) deltas.push(t - last);
      last = t;
      viewer.camera.rotate(Cartesian3.UNIT_Z, CMath.toRadians(0.03));
      viewer.scene.requestRender();
      if (t < end) requestAnimationFrame(frame);
      else resolve(deltas);
    };
    requestAnimationFrame(frame);
  });
}

function setLayers(on: string[]) {
  const s = useLayers.getState();
  for (const [id, u] of Object.entries(s.user)) {
    if (u.on !== on.includes(id)) useLayers.getState().toggle(id);
  }
}

function show(results: BenchResult[], done: boolean) {
  let el = document.getElementById('bench-panel');
  if (!el) {
    el = document.createElement('div');
    el.id = 'bench-panel';
    el.className = 'panel';
    el.setAttribute('role', 'status');
    Object.assign(el.style, {
      position: 'absolute',
      left: '50%',
      top: '72px',
      transform: 'translateX(-50%)',
      zIndex: '50',
      padding: '12px 16px',
      font: '12px var(--font-mono)',
      whiteSpace: 'pre',
    });
    document.body.appendChild(el);
  }
  const rows = results.map(
    (r) =>
      `${r.scene.padEnd(32)} ${r.tier.padEnd(6)} ${r.medianMs.toFixed(1).padStart(5)} ms  p95 ${r.p95Ms.toFixed(1).padStart(5)}  ${(1000 / r.medianMs).toFixed(0).padStart(3)} fps  slow ${r.slowPct.toFixed(0)}%`,
  );
  el.textContent = `Frame-rate bench${done ? ' (done)' : ' (running…)'}\n` + rows.join('\n');
}

export async function runBench(force?: string): Promise<BenchResult[]> {
  let viewer: Viewer | undefined;
  while (
    !(viewer = (window as unknown as { __stormchaser?: { viewer: Viewer } }).__stormchaser?.viewer)
  )
    await sleep(200);
  const savedLayers = Object.fromEntries(
    Object.entries(useLayers.getState().user).map(([id, u]) => [id, u.on]),
  );
  const q = useQuality.getState();
  const savedPref = q.pref;
  if (force === 'low' || force === 'medium' || force === 'high') q.setPref(force);
  const tier = useQuality.getState().tier;
  const results: BenchResult[] = [];
  await sleep(2000);
  for (const sc of SCENES) {
    setLayers(sc.layers);
    viewer.camera.setView({ destination: Cartesian3.fromDegrees(-97, 37, sc.height) });
    const clock = useClock.getState();
    if (sc.play) {
      clock.setSpeed(4);
      clock.play();
    }
    await sleep(WARMUP_MS);
    const d = (await measure(viewer, MEASURE_MS)).sort((a, b) => a - b);
    if (sc.play) useClock.getState().pause();
    results.push({
      scene: sc.name,
      tier,
      frames: d.length,
      medianMs: d[d.length >> 1] ?? 0,
      p95Ms: d[Math.floor(d.length * 0.95)] ?? 0,
      slowPct: (100 * d.filter((x) => x > 33.4).length) / Math.max(1, d.length),
    });
    show(results, false);
  }
  setLayers(Object.keys(savedLayers).filter((id) => savedLayers[id]));
  useQuality.getState().setPref(savedPref);
  show(results, true);
  console.table(results);
  (window as unknown as { __bench?: BenchResult[] }).__bench = results;
  return results;
}
