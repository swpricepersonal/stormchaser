import { useEffect, useMemo, useRef, useState } from 'react';
import { useLayers } from '../layers/layerStore';
import type { TimeMarker } from '../layers/types';
import { SPEEDS, useClock } from '../time/clockStore';
import { hhmmZ, HOUR } from '../time/timeUtils';
import './Scrubber.css';

const MARKER_ORDER: TimeMarker['kind'][] = [
  'severe-warning',
  'hail-report',
  'wind-report',
  'tornado-warning',
  'tornado-report',
];

function useMarkers(): TimeMarker[] {
  const status = useLayers((s) => s.status);
  const user = useLayers((s) => s.user);
  return useMemo(() => {
    const all: TimeMarker[] = [];
    for (const [id, st] of Object.entries(status))
      if (user[id]?.on && st.markers) all.push(...st.markers);
    // Draw tornado markers last so they sit on top.
    return all.sort((a, b) => MARKER_ORDER.indexOf(a.kind) - MARKER_ORDER.indexOf(b.kind));
  }, [status, user]);
}

const TICK_STEPS = [0.5, 1, 2, 3, 6, 12, 24].map((h) => h * HOUR);
/** Room one "03:00Z" label needs, px. */
const TICK_PX = 56;

/** Tick times: the finest step that fits the track's width. */
export function ticks([a, b]: [number, number], widthPx = 600): number[] {
  const span = b - a;
  const max = Math.max(2, Math.floor(widthPx / TICK_PX));
  const step = TICK_STEPS.find((s) => span / s <= max) ?? TICK_STEPS[TICK_STEPS.length - 1]!;
  const out: number[] = [];
  for (let t = Math.ceil(a / step) * step; t <= b; t += step) out.push(t);
  return out;
}

export function Scrubber() {
  const { mode, time, range, playing, speed, following } = useClock();
  const trackRef = useRef<HTMLDivElement>(null);
  const markers = useMarkers();
  const [trackW, setTrackW] = useState(600);
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setTrackW(e!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [a, b] = range;
  const pct = (t: number) => ((t - a) / (b - a)) * 100;

  const seek = (clientX: number) => {
    const r = trackRef.current!.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    const t = a + f * (b - a);
    // Dropping the handle at the right edge in live mode means "back to live".
    if (mode === 'live' && f > 0.995) useClock.getState().goLive();
    else useClock.getState().setTime(t);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    useClock.getState().pause();
    seek(e.clientX);
  };

  const clock = useClock.getState();
  return (
    <div className="scrubber panel" role="region" aria-label="Time controls">
      <div className="sc-buttons">
        <button
          className="sc-btn"
          onClick={() => clock.step(-1)}
          aria-label="Step back 5 minutes"
          title="Back 5 min (←)"
        >
          ◀
        </button>
        <button
          className="sc-btn play"
          onClick={() => clock.togglePlay()}
          aria-label={playing ? 'Pause' : 'Play'}
          title="Play/pause (space)"
        >
          {playing ? '❚❚' : '▶'}
        </button>
        <button
          className="sc-btn"
          onClick={() => clock.step(1)}
          aria-label="Step forward 5 minutes"
          title="Forward 5 min (→)"
        >
          ▶
        </button>
      </div>

      <div
        className="sc-track"
        ref={trackRef}
        onPointerDown={onPointerDown}
        onPointerMove={(e) => e.buttons === 1 && seek(e.clientX)}
        role="slider"
        tabIndex={0}
        aria-label="Time"
        aria-valuemin={a}
        aria-valuemax={b}
        aria-valuenow={Math.round(time)}
        aria-valuetext={`${hhmmZ(time)}`}
      >
        <div className="sc-rail">
          <div className="sc-fill" style={{ width: `${pct(time)}%` }} />
        </div>
        {markers.map((m, i) => (
          <span key={i} className={`sc-marker ${m.kind}`} style={{ left: `${pct(m.t)}%` }} />
        ))}
        {ticks(range, trackW).map((t) => (
          <span key={t} className="sc-tick mono" style={{ left: `${pct(t)}%` }}>
            {hhmmZ(t)}
          </span>
        ))}
        <div className="sc-head" style={{ left: `${pct(time)}%` }}>
          <span className="sc-head-label mono">{hhmmZ(time)}</span>
        </div>
      </div>

      <div className="sc-speeds" role="radiogroup" aria-label="Playback speed">
        {SPEEDS.map((s) => (
          <button
            key={s}
            role="radio"
            aria-checked={speed === s}
            className={`sc-speed mono${speed === s ? ' on' : ''}`}
            onClick={() =>
              clock.setSpeed(speed === s ? SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length]! : s)
            }
          >
            {s}x
          </button>
        ))}
      </div>
      <button
        className={`sc-live${mode === 'live' && following ? ' on' : ''}`}
        onClick={() => clock.goLive()}
        title="Back to live (L)"
      >
        LIVE
      </button>
    </div>
  );
}
