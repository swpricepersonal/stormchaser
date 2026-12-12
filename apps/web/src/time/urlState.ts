import { caseById } from './cases';
import { useClock } from './clockStore';
import { isoMinutes, parseTime } from './timeUtils';

/**
 * URL <-> clock. `?case=<id>&t=<ISO>` opens a library case; `?t=<ISO>` alone opens a replay
 * around that time; no params = live. The URL is updated (replaceState) as the time changes,
 * so any view can be shared or bookmarked.
 */
export function applyUrl(search: string = window.location.search) {
  const q = new URLSearchParams(search);
  const t = parseTime(q.get('t'));
  const c = caseById(q.get('case'));
  if (c) useClock.getState().openCase(c, Number.isFinite(t) ? t : undefined);
  else if (Number.isFinite(t)) useClock.getState().openReplay(t);
}

export function urlFor(
  state: { mode: string; caseId: string | null; time: number },
  path = typeof window === 'undefined' ? '/' : window.location.pathname,
): string {
  if (state.mode === 'live') return path;
  const q = new URLSearchParams();
  if (state.caseId) q.set('case', state.caseId);
  q.set('t', isoMinutes(state.time));
  return `${path}?${q}`;
}

export function syncUrl() {
  let last = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  return useClock.subscribe((s) => {
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        const next = urlFor(s);
        if (next !== last) {
          last = next;
          window.history.replaceState(null, '', next);
        }
      },
      s.playing ? 1000 : 150,
    );
  });
}
