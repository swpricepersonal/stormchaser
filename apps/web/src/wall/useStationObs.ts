import { useEffect, useState } from 'react';
import { type Ob, type StationMeta, fetchObsDay } from '../stations/api';
import { datesCovering } from '../stations/geo';
import { HISTORY } from '../stations/stationsStore';
import { useClock } from '../time/clockStore';
import { MINUTE } from '../time/timeUtils';

/** Observations for one station around the clock time (refreshing every 5 min when live). */
export function useStationObs(station: StationMeta): Ob[] | null {
  const time = useClock((s) => s.time);
  const live = useClock((s) => s.mode === 'live' && s.following);
  const dates = datesCovering(time - HISTORY, time).join(',');
  const [tick, setTick] = useState(0);
  const [obs, setObs] = useState<Ob[] | null>(null);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setTick((n) => n + 1), 5 * MINUTE);
    return () => clearInterval(id);
  }, [live]);
  useEffect(() => {
    let alive = true;
    Promise.all(dates.split(',').map((d) => fetchObsDay(station, d, live))).then((parts) => {
      if (alive) setObs(parts.flat().sort((a, b) => a.t - b.t));
    });
    return () => {
      alive = false;
    };
  }, [station, dates, live, tick]);
  return obs;
}
