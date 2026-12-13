import { useEffect, useState } from 'react';
import { type Ob, type StationMeta, fetchStationObs } from '../stations/api';
import { HISTORY } from '../stations/stationsStore';
import { useClock } from '../time/clockStore';
import { MINUTE } from '../time/timeUtils';

/** Observations for one station around the clock time (refreshing every 5 min when live). */
export function useStationObs(station: StationMeta): Ob[] | null {
  const time = useClock((s) => s.time);
  const live = useClock((s) => s.mode === 'live' && s.following);
  // Refetch per 10 minutes of clock time (cached for replay, refreshed every 5 min when live).
  const slot = Math.floor(time / (10 * MINUTE));
  const [tick, setTick] = useState(0);
  const [obs, setObs] = useState<Ob[] | null>(null);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setTick((n) => n + 1), 5 * MINUTE);
    return () => clearInterval(id);
  }, [live]);
  useEffect(() => {
    let alive = true;
    const end = (slot + 1) * 10 * MINUTE;
    fetchStationObs(station, end - HISTORY - 10 * MINUTE, end, live).then((o) => {
      if (alive) setObs(o);
    });
    return () => {
      alive = false;
    };
  }, [station, slot, live, tick]);
  return obs;
}
