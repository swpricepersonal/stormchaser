import { useEffect } from 'react';
import { obAt } from '../stations/stationsStore';
import { useEvents } from '../storms/eventsStore';
import { CELL_COLORS, cellThreat, motionText, pct, THREAT_LABEL } from '../storms/format';
import { compass } from '../storms/format';
import { useClock } from '../time/clockStore';
import { hhmmZ } from '../time/timeUtils';
import { AlertsList } from '../ui/AlertsSection';
import { FlashRateChart } from '../ui/FlashRateChart';
import { CHARTS, MiniChart } from '../ui/StationsSection';
import { type Tile, tileKey, useWall } from './wallStore';
import { useStationObs } from './useStationObs';
import { CamCredits, CamImage, SOURCE_SITE } from '../ui/WebcamsSection';
import { useWebcamById } from './useWebcamById';
import { ageText } from '../webcams/webcamsStore';
import './Wall.css';

function EventTile({ id }: { id: string }) {
  const e = useEvents((s) => s.events.find((x) => x.id === id));
  if (!e) return <p className="empty">Not active at this time.</p>;
  const s = e.stats;
  return (
    <>
      <div className="wt-big">
        <span className="mono wt-score">{pct(e.score)}</span>
        <span className="wt-sub mono">
          {s?.cells ?? 0} cells · {s?.tornado_warnings ?? 0} TOR · {s?.tornado_reports ?? 0} tor rpt
          {s?.max_flash_rate ? ` · ⚡${Math.round(s.max_flash_rate)}/min` : ''}
        </span>
      </div>
      <AlertsList alerts={(e.alerts ?? []).slice(0, 4)} />
    </>
  );
}

function CellTile({ id, eventId }: { id: string; eventId: string }) {
  const cell = useEvents(
    (s) =>
      s.events.find((x) => x.id === eventId)?.cells?.find((c) => c.id === id) ??
      s.events.flatMap((x) => x.cells ?? []).find((c) => c.id === id),
  );
  if (!cell) return <p className="empty">Cell not tracked at this time.</p>;
  const threat = cellThreat(cell);
  const last = cell.track.at(-1);
  return (
    <>
      <div className="wt-big">
        <span className="wt-dot" style={{ background: CELL_COLORS[threat] }} />
        <span>{THREAT_LABEL[threat]}</span>
        <span className="wt-sub mono">
          {motionText(last)} · {last?.max_dbz ?? '–'} dBZ
        </span>
      </div>
      <FlashRateChart cell={cell} />
      <p className="dr-foot mono">
        TVS on {cell.summary?.tvs_steps ?? 0} scans · strong meso on{' '}
        {cell.summary?.strong_meso_steps ?? 0} · tracked {cell.summary?.duration_min ?? 0} min
      </p>
    </>
  );
}

function StationTile({ tile }: { tile: Extract<Tile, { kind: 'station' }> }) {
  const obs = useStationObs(tile.station);
  const t = useClock((s) => Math.floor(s.time / 60_000) * 60_000);
  if (!obs) return <p className="empty">Loading…</p>;
  const o = obAt(obs, t);
  return (
    <>
      <div className="wt-big">
        <span className="mono wt-temp">
          {o?.tmpf !== undefined ? `${Math.round(o.tmpf)}°F` : '–'}
        </span>
        <span className="wt-sub mono">
          {o
            ? `dew ${o.dwpf !== undefined ? Math.round(o.dwpf) + '°' : '–'} · ${
                o.sknt !== undefined
                  ? `${o.drct !== undefined ? compass(o.drct) + ' ' : ''}${Math.round(o.sknt)}${o.gust ? 'G' + Math.round(o.gust) : ''} kt`
                  : 'wind –'
              }${o.wx ? ' · ' + o.wx : ''} · ${hhmmZ(o.t)}`
            : 'no recent observation'}
        </span>
      </div>
      {CHARTS.map((c) => (
        <MiniChart key={c.label} obs={obs} t={t} series={c} />
      ))}
    </>
  );
}

function WebcamTile({ tile }: { tile: Extract<Tile, { kind: 'webcam' }> }) {
  const { cam, state } = useWebcamById(tile.id, tile.lat, tile.lon);
  if (!cam)
    return (
      <p className="empty">
        {state === 'loading' ? 'Loading…' : 'Webcam not available right now.'}
      </p>
    );
  return (
    <>
      <a
        href={cam.page}
        target="_blank"
        rel="noreferrer"
        title={`Open this camera on ${SOURCE_SITE[cam.source]}`}
        className="wt-cam"
      >
        <CamImage cam={cam} size="preview" onExpired={() => undefined} />
      </a>
      <span className="wt-sub mono">
        {[cam.place, cam.updated && `image ${ageText(cam.updated)}`, 'live view']
          .filter(Boolean)
          .join(' · ')}
      </span>
      <CamCredits cams={[cam]} />
    </>
  );
}

function TileView({ tile, index, count }: { tile: Tile; index: number; count: number }) {
  const key = tileKey(tile);
  const { unpin, move } = useWall.getState();
  const kindLabel = { event: 'Storm', cell: 'Cell', station: 'Station', webcam: 'Webcam' }[
    tile.kind
  ];
  return (
    <section className="wall-tile panel" aria-label={`${kindLabel}: ${tile.title}`}>
      <header className="wt-head">
        <span className="wt-kind mono">{kindLabel}</span>
        <span className="wt-title">{tile.title}</span>
        <button aria-label="Move earlier" disabled={index === 0} onClick={() => move(key, -1)}>
          ‹
        </button>
        <button aria-label="Move later" disabled={index === count - 1} onClick={() => move(key, 1)}>
          ›
        </button>
        <button aria-label="Remove from wall" onClick={() => unpin(key)}>
          ✕
        </button>
      </header>
      <div className="wt-body">
        {tile.kind === 'event' && <EventTile id={tile.id} />}
        {tile.kind === 'cell' && <CellTile id={tile.id} eventId={tile.eventId} />}
        {tile.kind === 'station' && <StationTile tile={tile} />}
        {tile.kind === 'webcam' && <WebcamTile tile={tile} />}
      </div>
    </section>
  );
}

/** Monitor wall: everything pinned, in a grid that follows the clock. */
export function Wall() {
  const { open, tiles } = useWall();
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && useWall.getState().toggle(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);
  if (!open) return null;
  return (
    <div className="wall" role="region" aria-label="Monitor wall">
      {tiles.length === 0 ? (
        <div className="wall-empty panel">
          <h2>Monitor wall</h2>
          <p>
            Pin storms, cells, weather stations and webcams from the storm drawer (the <b>Pin</b>{' '}
            buttons) to watch them side by side here. Live streams will join them. The wall follows
            the time slider, in live and replay.
          </p>
        </div>
      ) : (
        <div className={`wall-grid n${Math.min(tiles.length, 9)}`}>
          {tiles.map((t, i) => (
            <TileView key={tileKey(t)} tile={t} index={i} count={tiles.length} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Pin/unpin toggle used in the drawer. */
export function PinButton({ tile, label = 'Pin' }: { tile: Tile; label?: string }) {
  const key = tileKey(tile);
  const pinned = useWall((s) => s.tiles.some((t) => tileKey(t) === key));
  return (
    <button
      className={`pin-btn${pinned ? ' on' : ''}`}
      aria-pressed={pinned}
      title={pinned ? 'Remove from the monitor wall' : 'Add to the monitor wall'}
      onClick={(e) => {
        e.stopPropagation();
        if (pinned) useWall.getState().unpin(key);
        else useWall.getState().pin(tile);
      }}
    >
      {pinned ? 'Pinned' : label}
    </button>
  );
}
