import { create } from 'zustand';
import { useEvents } from '../storms/eventsStore';
import type { StormEvent } from '../storms/types';

/**
 * Tour mode (docs/DEVELOPMENT_PLAN.md, Phase 4.5): fly to each of the top storms in turn,
 * with a lower-third caption, until the user stops it or takes the camera.
 */
export const TOUR_SIZE = 5;
export const DWELL_MS = 14_000;

interface TourState {
  active: boolean;
  /** Event ids, best first, fixed when the tour starts. */
  ids: string[];
  index: number;
  paused: boolean;
  /** Bumped on every stop change, so the camera flies even when revisiting a stop. */
  visit: number;
  start(): void;
  stop(): void;
  go(step: number): void;
  togglePause(): void;
}

/** The tour's stops: the highest-scoring events, best first (ended ones last). */
export function tourStops(events: StormEvent[], n = TOUR_SIZE): string[] {
  const rank = (e: StormEvent) => (e.status === 'ended' ? 1 : 0);
  return [...events]
    .sort((a, b) => rank(a) - rank(b) || b.score - a.score)
    .slice(0, n)
    .map((e) => e.id);
}

let timer: ReturnType<typeof setTimeout> | undefined;
let dwellStart = 0;
let remaining = DWELL_MS;

const clear = () => {
  clearTimeout(timer);
  timer = undefined;
};

function schedule(ms: number) {
  clear();
  dwellStart = Date.now();
  remaining = ms;
  timer = setTimeout(() => useTour.getState().go(1), ms);
}

/** Select the current stop (the tour's camera does the flying, not the selection). */
function show(ids: string[], index: number) {
  useEvents.getState().select(ids[index] ?? null, null, false);
}

export const useTour = create<TourState>((set, get) => ({
  active: false,
  ids: [],
  index: 0,
  paused: false,
  visit: 0,
  start: () => {
    const ids = tourStops(useEvents.getState().events);
    if (!ids.length) return;
    set((s) => ({ active: true, ids, index: 0, paused: false, visit: s.visit + 1 }));
    show(ids, 0);
    schedule(DWELL_MS);
  },
  stop: () => {
    clear();
    if (get().active) set({ active: false, paused: false });
  },
  go: (step) => {
    const s = get();
    if (!s.active) return;
    // Skip stops whose event has gone from the latest run.
    const live = new Set(useEvents.getState().events.map((e) => e.id));
    const ids = s.ids.filter((id) => live.has(id));
    if (!ids.length) return get().stop();
    const cur = ids.indexOf(s.ids[s.index] ?? '');
    const from = cur < 0 ? (step > 0 ? -1 : 0) : cur;
    const index = (((from + step) % ids.length) + ids.length) % ids.length;
    set({ ids, index, visit: s.visit + 1 });
    show(ids, index);
    if (!s.paused) schedule(DWELL_MS);
  },
  togglePause: () => {
    const s = get();
    if (!s.active) return;
    if (s.paused) {
      schedule(remaining);
    } else {
      clear();
      remaining = Math.max(1000, remaining - (Date.now() - dwellStart));
    }
    set({ paused: !s.paused });
  },
}));

/** Picking another storm yourself ends the tour. */
useEvents.subscribe((s, prev) => {
  const t = useTour.getState();
  if (
    t.active &&
    s.selectedEventId !== prev.selectedEventId &&
    s.selectedEventId !== t.ids[t.index]
  )
    t.stop();
});
