import { selectedCell, selectedEvent, useEvents } from './eventsStore';
import type { Cell } from './types';

/** Where to look: the selected cell, else the event's lead cell, else the event's centre. */
export function targetAt(t: number): { lat: number; lon: number } | null {
  const s = useEvents.getState();
  const e = selectedEvent(s);
  if (!e) return null;
  const at = (c: Cell | undefined) => {
    if (!c) return null;
    let p = c.track[0];
    for (const q of c.track) if (Date.parse(q.t) <= t) p = q;
    return p ? { lat: p.lat, lon: p.lon } : null;
  };
  const cell = at(selectedCell(s)) ?? at(e.cells?.[0]);
  if (cell) return cell;
  const [w, so, ea, n] = e.bbox;
  return { lat: (so + n) / 2, lon: (w + ea) / 2 };
}
