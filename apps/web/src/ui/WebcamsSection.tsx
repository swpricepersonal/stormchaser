import { useEffect, useState } from 'react';
import { useClock } from '../time/clockStore';
import { PinButton } from '../wall/Wall';
import { type Webcam, WINDY_CREDIT } from '../webcams/api';
import { cellName } from '../storms/cellNames';
import { selectedCell, selectedEvent, useEvents } from '../storms/eventsStore';
import { useStations } from '../stations/stationsStore';
import { compass } from '../storms/format';
import { ageText, fromAnchor, NEAR_KM, useWebcams } from '../webcams/webcamsStore';
import './WebcamsSection.css';

/** Where a camera's own page is, for its link. */
export const SOURCE_SITE: Record<Webcam['source'], string> = {
  Windy: 'Windy',
  TxDOT: 'TxDOT',
  KDOT: 'KanDrive',
  'KC Scout': 'KanDrive',
  VDOT: '511 Virginia',
};

/** Credits for the cameras shown: Windy's (required by its terms) and the state DOTs'. */
export function CamCredits({ cams }: { cams: Pick<Webcam, 'source'>[] }) {
  const dot = [...new Set(cams.map((c) => c.source).filter((s) => s !== 'Windy'))];
  return (
    <>
      {dot.length > 0 && (
        <p className="windy-credit">
          Highway cameras: {dot.map((s) => (s === 'KC Scout' ? 'KC Scout (MoDOT)' : s)).join(', ')}
        </p>
      )}
      {cams.some((c) => c.source === 'Windy') && <WindyCredit />}
    </>
  );
}

/** Required by Windy's terms next to any webcam images. */
export function WindyCredit() {
  return (
    <p className="windy-credit">
      Webcams provided by{' '}
      <a href={WINDY_CREDIT.site} target="_blank" rel="noreferrer">
        windy.com
      </a>{' '}
      —{' '}
      <a href={WINDY_CREDIT.add} target="_blank" rel="noreferrer">
        add a webcam
      </a>
    </p>
  );
}

/** A Windy image that asks for fresh links if its short-lived token has expired. */
export function CamImage({
  cam,
  size,
  onExpired = () => useWebcams.getState().refresh(),
}: {
  cam: Webcam;
  size: 'thumb' | 'preview';
  onExpired?: () => void;
}) {
  const src = size === 'thumb' ? cam.thumb : cam.preview;
  // Remember which URL failed, so fresh links (new tokens) are tried again.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) return <div className="cam-missing">image unavailable</div>;
  const dims = size === 'preview' ? cam.previewSize : null;
  return (
    <img
      className={`cam-img ${size}`}
      src={src}
      alt={cam.title}
      loading={size === 'thumb' ? 'lazy' : 'eager'}
      // Reserve the image's space so the viewer doesn't collapse while it loads.
      width={dims?.width}
      height={dims?.height}
      referrerPolicy="no-referrer"
      // Never stretch past the image's own size (Windy terms).
      style={dims ? { maxWidth: dims.width, maxHeight: dims.height } : undefined}
      onError={() => {
        setFailedSrc(src);
        onExpired();
      }}
    />
  );
}

export const camTile = (c: Webcam) => ({
  kind: 'webcam' as const,
  id: c.id,
  title: c.title,
  lat: c.lat,
  lon: c.lon,
});

const FIRST = 12;

export function WebcamsList() {
  const { webcams, state } = useWebcams();
  const anchor = useStations((s) => s.anchor);
  // With a cell picked, measure from it; otherwise from each camera's nearest cell.
  const cellPicked = useEvents((s) => !!selectedCell(s));
  const event = useEvents(selectedEvent);
  const replay = useClock((s) => s.mode !== 'live');
  const [all, setAll] = useState(false);
  if (state === 'unavailable')
    return <p className="empty">Webcams are not set up on the server yet.</p>;
  if (state === 'error')
    return <p className="empty">The webcam service is not responding. Retrying…</p>;
  if (state === 'loading' && !webcams.length) return <p className="empty">Looking for webcams…</p>;
  if (!webcams.length)
    return (
      <p className="empty">No public webcams within {NEAR_KM} km of this storm&rsquo;s cells.</p>
    );
  const sorted =
    cellPicked && anchor
      ? fromAnchor(webcams, anchor).map((c) => ({ ...c, from: null as string | null }))
      : webcams.map((c) => ({ ...c, distKm: c.cellKm, bearing: null, from: c.cellId }));
  const shown = all ? sorted : sorted.slice(0, FIRST);
  return (
    <>
      {replay && (
        <p className="cam-note">
          Webcams show the view now, not at the replay time. Each timelapse covers the last day.
        </p>
      )}
      <p className="cam-note">
        {cellPicked && anchor
          ? `Distance and direction from ${anchor.label}.`
          : `Cameras within ${NEAR_KM} km of a storm cell, nearest first.`}
      </p>
      <div className="cam-grid">
        {shown.map((c) => (
          <button
            key={c.id}
            className="cam-card"
            onClick={() => useWebcams.getState().open(c.id)}
            title={c.title}
          >
            <CamImage cam={c} size="thumb" />
            <span className="cam-title">{c.title}</span>
            <span className="cam-meta mono">
              {Math.round(c.distKm)} km{c.bearing !== null ? ` ${compass(c.bearing)}` : ''}
              {c.from ? ` of ${cellName(event, c.from)}` : ''}
              {c.source !== 'Windy' ? ` · ${c.source}` : ''}
              {c.updated ? ` · ${ageText(c.updated)}` : ''}
            </span>
          </button>
        ))}
      </div>
      {sorted.length > FIRST && (
        <button className="pin-btn cam-more" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${sorted.length}`}
        </button>
      )}
      <CamCredits cams={shown} />
    </>
  );
}

/** Larger view of one webcam with links to Windy (required) and its timelapse. */
export function WebcamViewer() {
  const { openId, webcams } = useWebcams();
  const event = useEvents(selectedEvent);
  const cam = webcams.find((c) => c.id === openId);
  const [timelapseFor, setTimelapseFor] = useState<string | null>(null);
  const timelapse = timelapseFor !== null && timelapseFor === openId;
  useEffect(() => {
    if (!openId) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && useWebcams.getState().open(null);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [openId]);
  if (!cam) return null;
  return (
    <div className="cam-viewer-back" onClick={() => useWebcams.getState().open(null)}>
      <div
        className="cam-viewer panel"
        role="dialog"
        aria-label={`Webcam: ${cam.title}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="cv-head">
          <div>
            <div className="cv-title">{cam.title}</div>
            <div className="cam-meta mono">
              {[
                cam.place,
                cam.cellId
                  ? `${Math.round(cam.cellKm)} km from ${cellName(event, cam.cellId)}`
                  : `${Math.round(cam.cellKm)} km from storm centre`,
                cam.updated && `image ${ageText(cam.updated)}`,
                cam.source !== 'Windy' && `camera: ${cam.source}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </div>
          <button
            className="cv-close"
            aria-label="Close"
            onClick={() => useWebcams.getState().open(null)}
          >
            ✕
          </button>
        </header>
        <div className="cv-body">
          {timelapse && cam.player ? (
            <iframe
              className="cv-player"
              src={cam.player}
              title={`${cam.title} timelapse`}
              allowFullScreen
            />
          ) : (
            <a
              href={cam.page}
              target="_blank"
              rel="noreferrer"
              title={`Open this camera on ${SOURCE_SITE[cam.source]}`}
            >
              <CamImage cam={cam} size="preview" />
            </a>
          )}
        </div>
        <footer className="cv-foot">
          {cam.player && (
            <button className="pin-btn" onClick={() => setTimelapseFor(timelapse ? null : openId)}>
              {timelapse ? 'Still image' : 'Timelapse (24 h)'}
            </button>
          )}
          <a className="pin-btn" href={cam.page} target="_blank" rel="noreferrer">
            Open on {SOURCE_SITE[cam.source]} ↗
          </a>
          <PinButton tile={camTile(cam)} />
          <span className="cv-spacer" />
          <CamCredits cams={[cam]} />
        </footer>
      </div>
    </div>
  );
}
