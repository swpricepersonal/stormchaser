import { isoMinutes } from '../time/timeUtils';
import type { EventsResponse } from './types';

/** Stormchaser API (Cloudflare Worker). Local dev falls back to the deployed API. */
export const API_BASE = (
  import.meta.env.VITE_API_BASE || 'https://stormchaser-api.swprice22.workers.dev'
).replace(/\/$/, '');

export async function fetchEvents(t: number | null, signal?: AbortSignal): Promise<EventsResponse> {
  const url = `${API_BASE}/events${t === null ? '' : `?t=${isoMinutes(t)}`}`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`API ${res.status}`);
  return res.json() as Promise<EventsResponse>;
}
