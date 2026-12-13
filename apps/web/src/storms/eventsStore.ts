import { create } from 'zustand';
import { useClock } from '../time/clockStore';
import { floorTo, MINUTE } from '../time/timeUtils';
import { fetchEvents } from './api';
import type { Cell, StormEvent } from './types';

/**
 * Storm events for the clock time. Live: the newest ingest run, refreshed every 2 min.
 * Replay: the run in force at the clock time (runs are every 10 min), cached per run time.
 */
interface EventsState {
  events: StormEvent[];
  validTime: string | null;
  state: 'idle' | 'loading' | 'ready' | 'error';
  error?: string;
  selectedEventId: string | null;
  selectedCellId: string | null;
  /** Bumped when the user picks something, so the globe flies there (not on data refresh). */
  flyRequest: number;
  /** Camera keeps the selected cell centered as the clock moves. */
  following: boolean;
  setFollowing(on: boolean): void;
  /** Cell under the pointer in the cell list (highlighted on the map). */
  hoverCellId: string | null;
  setHoverCell(id: string | null): void;
  select(eventId: string | null, cellId?: string | null, fly?: boolean): void;
}

export const useEvents = create<EventsState>((set) => ({
  events: [],
  validTime: null,
  state: 'idle',
  selectedEventId: null,
  selectedCellId: null,
  flyRequest: 0,
  following: false,
  setFollowing: (on) => set({ following: on }),
  hoverCellId: null,
  setHoverCell: (id) => set({ hoverCellId: id }),
  select: (eventId, cellId = null, fly = true) =>
    set((s) => ({
      selectedEventId: eventId,
      selectedCellId: cellId,
      following: cellId !== null && cellId === s.selectedCellId ? s.following : false,
      flyRequest: fly ? s.flyRequest + 1 : s.flyRequest,
    })),
}));

export function selectedEvent(s: EventsState): StormEvent | undefined {
  return s.events.find((e) => e.id === s.selectedEventId);
}

export function selectedCell(s: EventsState): Cell | undefined {
  return selectedEvent(s)?.cells?.find((c) => c.id === s.selectedCellId);
}

const RUN_STEP_MIN = 10;
const LIVE_REFRESH_MS = 2 * MINUTE;
const cache = new Map<string, Promise<Awaited<ReturnType<typeof fetchEvents>>>>();

/** Key for the data needed at the current clock state; a change triggers a fetch. */
function keyFor(): { key: string; t: number | null } {
  const { mode, following, time } = useClock.getState();
  if (mode === 'live' && following)
    return { key: `live-${Math.floor(Date.now() / LIVE_REFRESH_MS)}`, t: null };
  // Any time inside a 10-min run slot shows that slot's run (the API picks the run at or before t).
  const slot = floorTo(time, RUN_STEP_MIN);
  return { key: `t-${slot}`, t: slot + (RUN_STEP_MIN - 1) * MINUTE };
}

let resync: (() => void) | null = null;
/** Try the storm list again now (after an error) instead of waiting for the next poll. */
export const retryEvents = () => resync?.();

export function startEventsSync(): () => void {
  let current = '';
  const sync = () => {
    const { key, t } = keyFor();
    if (key === current) return;
    current = key;
    if (!cache.has(key)) {
      cache.set(key, fetchEvents(t));
      if (cache.size > 200) cache.delete(cache.keys().next().value!);
    }
    if (!useEvents.getState().events.length) useEvents.setState({ state: 'loading' });
    cache.get(key)!.then(
      (res) => {
        if (current !== key) return;
        const sel = useEvents.getState().selectedEventId;
        useEvents.setState({
          events: res.events,
          validTime: res.valid_time,
          state: 'ready',
          error: undefined,
          // Keep the selection while the event still exists at this time.
          ...(sel && !res.events.some((e) => e.id === sel)
            ? { selectedCellId: null, following: false }
            : {}),
        });
      },
      (err: Error) => {
        cache.delete(key);
        if (current === key) {
          current = '';
          useEvents.setState({ state: 'error', error: err.message });
        }
      },
    );
  };
  sync();
  resync = () => {
    current = '';
    sync();
  };
  const unsub = useClock.subscribe(sync);
  const timer = setInterval(sync, 30_000);
  return () => {
    resync = null;
    unsub();
    clearInterval(timer);
  };
}
