import { useEffect, useState } from 'react';
import { fetchWebcams, type Webcam } from '../webcams/api';
import { REFRESH_MS } from '../webcams/webcamsStore';

/** One pinned webcam with image links renewed before they expire. */
export function useWebcamById(id: string, lat: number, lon: number) {
  const [cam, setCam] = useState<Webcam | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    const ctrl = new AbortController();
    const load = () =>
      fetchWebcams(lat, lon, 10, ctrl.signal)
        .then((r) => {
          setCam(r.webcams.find((w) => w.id === id) ?? null);
          setState('ready');
        })
        .catch(() => !ctrl.signal.aborted && setState('error'));
    void load();
    const timer = setInterval(
      () => document.visibilityState === 'visible' && void load(),
      REFRESH_MS,
    );
    return () => {
      ctrl.abort();
      clearInterval(timer);
    };
  }, [id, lat, lon]);
  return { cam, state };
}
