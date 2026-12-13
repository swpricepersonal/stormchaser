import { useEffect, useState } from 'react';
import { useEvents } from '../storms/eventsStore';
import { targetAt } from '../storms/target';
import { useClock } from '../time/clockStore';
import { SkewT } from './SkewT';
import { indices, type Sounding, soundingFor } from './sounding';
import { type EventSwaths, fetchSwaths, MRMS_START, swathSlot, windowLabel } from './swaths';
import './Expert.css';

const HOUR = 3_600_000;

function SwathPeaks({ eventId }: { eventId: string }) {
  const mode = useClock((s) => s.mode);
  const time = useClock((s) => s.time);
  const slot = time < MRMS_START ? '' : swathSlot(mode, time);
  const key = `${slot}|${eventId}`;
  // Keyed result: while it belongs to another key, we're loading (no setState in the effect body).
  const [res, setRes] = useState<{ key: string; sw: EventSwaths | null }>();
  useEffect(() => {
    if (!slot) return;
    let live = true;
    fetchSwaths(slot).then(
      (f) => live && setRes({ key, sw: f.events[eventId] ?? null }),
      () => live && setRes({ key, sw: null }),
    );
    return () => {
      live = false;
    };
  }, [slot, eventId, key]);
  const sw = res?.key === key ? res.sw : undefined;

  if (!slot) return <p className="ex-note">MRMS swaths start in October 2020.</p>;
  if (sw === undefined) return <p className="ex-note">Loading swaths…</p>;
  if (!sw || (!sw.rot && !sw.mesh))
    return <p className="ex-note">No MRMS swaths for this storm at this time.</p>;
  return (
    <div className="ex-peaks">
      <div>
        <span className="ex-k">Peak rotation</span>
        <span className="mono">{sw.rot ? `${sw.rot.peak.toFixed(3)} s⁻¹` : '–'}</span>
      </div>
      <div>
        <span className="ex-k">Largest hail (MESH)</span>
        <span className="mono">{sw.mesh ? `${sw.mesh.peak.toFixed(2)} in` : '–'}</span>
      </div>
      <p className="ex-note">
        {windowLabel(sw.window_min)} · turn on Rotation tracks / Hail swaths under Expert in Layers
        to see them on the globe
      </p>
    </div>
  );
}

function SoundingView() {
  const mode = useClock((s) => s.mode);
  // Soundings change at most every few hours: re-pick on the hour.
  const hour = useClock((s) => Math.floor(s.time / HOUR) * HOUR);
  const eventId = useEvents((s) => s.selectedEventId);
  const key = `${hour}|${mode}|${eventId}`;
  const [res, setRes] = useState<{ key: string; s: Sounding | null; err?: string }>();
  useEffect(() => {
    const at = targetAt(hour);
    if (!at) return;
    let live = true;
    soundingFor(at.lat, at.lon, hour + HOUR - 1, mode === 'live').then(
      (s) => live && setRes({ key, s }),
      (e: Error) => live && setRes({ key, s: null, err: e.message }),
    );
    return () => {
      live = false;
    };
  }, [hour, mode, eventId, key]);
  const state = res?.key === key ? res : undefined;

  if (!state) return <p className="ex-note">Finding the nearest sounding…</p>;
  if (!state.s)
    return (
      <p className="ex-note">
        {state.err ? `Sounding unavailable (${state.err}).` : 'No sounding within 500 km and 18 h.'}
      </p>
    );
  const s = state.s;
  const ix = indices(s.levels);
  return (
    <div className="ex-sounding">
      <p className="ex-head mono">
        {s.station} · {s.valid.slice(5, 10).replace('-', '/')} {s.valid.slice(11, 13)}Z · {s.distKm}{' '}
        km away
      </p>
      <SkewT levels={s.levels} />
      {ix && (
        <div className="ex-indices mono">
          <span title="Surface-based CAPE">CAPE {ix.sbcape}</span>
          <span title="Surface-based CIN">CIN {ix.sbcin}</span>
          <span title="Lifting condensation level above ground">LCL {ix.lclM} m</span>
          <span title="0–1 km bulk shear">0–1 km {ix.shear01 ?? '–'} kt</span>
          <span title="0–6 km bulk shear">0–6 km {ix.shear06 ?? '–'} kt</span>
        </div>
      )}
      <p className="ex-note">
        Weather balloon (observed). Red temperature, green dewpoint, dashed surface parcel.
      </p>
    </div>
  );
}

export function ExpertPanel({ eventId }: { eventId: string }) {
  return (
    <>
      <h4 className="ex-sub">MRMS swaths</h4>
      <SwathPeaks eventId={eventId} />
      <h4 className="ex-sub">Sounding</h4>
      <SoundingView />
    </>
  );
}
