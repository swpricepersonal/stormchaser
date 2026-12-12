import { useEffect } from 'react';
import { BASE_RATE_MIN_PER_S, useClock } from './clockStore';
import { MINUTE } from './timeUtils';

/** Drives playback (requestAnimationFrame) and keeps live mode pinned to "now". */
export function useClockDriver() {
  useEffect(() => {
    const id = setInterval(() => useClock.getState().tickNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const playing = useClock((s) => s.playing);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const frame = (nowMs: number) => {
      const dt = Math.min(0.25, (nowMs - last) / 1000); // avoid jumps after a hidden tab
      last = nowMs;
      const s = useClock.getState();
      const [a, b] = s.range;
      let t = s.time + dt * BASE_RATE_MIN_PER_S * s.speed * MINUTE;
      if (t > b) t = a; // loop
      useClock.setState({ time: t });
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
}
