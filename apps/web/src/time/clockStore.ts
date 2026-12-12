import { create } from 'zustand';
import { caseById, type StormCase } from './cases';
import { clamp, HOUR, MINUTE } from './timeUtils';

/**
 * The single source of truth for "what time is the app showing". Every layer reads `time`
 * and `range` from here (see docs/DEVELOPMENT_PLAN.md §2: everything is time-parameterized).
 */
export type ClockMode = 'live' | 'replay';

/** Data-minutes advanced per real second at 1x. 6 h of live history loops in 72 s at 1x. */
export const BASE_RATE_MIN_PER_S = 5;
export const SPEEDS = [1, 4, 16] as const;
export type Speed = (typeof SPEEDS)[number];
export const LIVE_WINDOW = 6 * HOUR;

export interface ClockState {
  mode: ClockMode;
  /** Displayed data time, ms since epoch (UTC). */
  time: number;
  /** Scrubbable window [start, end]. */
  range: [number, number];
  playing: boolean;
  speed: Speed;
  /** Live mode only: time tracks "now". Scrubbing or playing turns it off. */
  following: boolean;
  /** Replay of a library case, if any. */
  caseId: string | null;

  setTime(t: number): void;
  play(): void;
  pause(): void;
  togglePlay(): void;
  setSpeed(s: Speed): void;
  step(dir: 1 | -1, stepMin?: number): void;
  goLive(): void;
  /** Called every second by the clock driver while live. */
  tickNow(now: number): void;
  openCase(c: StormCase, at?: number): void;
  openReplay(at: number, range?: [number, number]): void;
}

export const useClock = create<ClockState>((set, get) => {
  const now = Date.now();
  return {
    mode: 'live',
    time: now,
    range: [now - LIVE_WINDOW, now],
    playing: false,
    speed: 1,
    following: true,
    caseId: null,

    setTime: (t) => set((s) => ({ time: clamp(t, s.range), following: false })),
    play: () => set({ playing: true, following: false }),
    pause: () => set({ playing: false }),
    togglePlay: () => (get().playing ? get().pause() : get().play()),
    setSpeed: (speed) => set({ speed }),
    step: (dir, stepMin = 5) =>
      set((s) => ({
        time: clamp(s.time + dir * stepMin * MINUTE, s.range),
        following: false,
        playing: false,
      })),
    goLive: () => {
      const t = Date.now();
      set({
        mode: 'live',
        caseId: null,
        time: t,
        range: [t - LIVE_WINDOW, t],
        following: true,
        playing: false,
      });
    },
    tickNow: (t) => {
      const s = get();
      if (s.mode !== 'live') return;
      set({ range: [t - LIVE_WINDOW, t], ...(s.following ? { time: t } : {}) });
    },
    openCase: (c, at) =>
      set({
        mode: 'replay',
        caseId: c.id,
        range: [c.start, c.end],
        time: clamp(at ?? c.peak, [c.start, c.end]),
        following: false,
        playing: false,
      }),
    openReplay: (at, range) =>
      set({
        mode: 'replay',
        caseId: null,
        range: range ?? [at - 3 * HOUR, at + 3 * HOUR],
        time: at,
        following: false,
        playing: false,
      }),
  };
});

export const activeCase = () => caseById(useClock.getState().caseId);
