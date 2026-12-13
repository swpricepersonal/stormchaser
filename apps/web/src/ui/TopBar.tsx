import { useEffect, useRef, useState } from 'react';
import { CASES } from '../time/cases';
import { useClock } from '../time/clockStore';
import { dayLabel, hhmmZ } from '../time/timeUtils';
import { useEvents } from '../storms/eventsStore';
import { useTour } from '../tour/tourStore';
import { useWall } from '../wall/wallStore';
import { isNarrow, useUi } from './uiStore';
import './TopBar.css';

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function CaseMenu() {
  const open = useUi((s) => s.caseMenuOpen);
  const setOpen = useUi.getState().setCaseMenu;
  const ref = useRef<HTMLDivElement>(null);
  const caseId = useClock((s) => s.caseId);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => ref.current?.contains(e.target as Node) || setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open, setOpen]);

  return (
    <div className="case-menu" ref={ref}>
      <button
        className="tb-btn"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen(!open)}
      >
        <span className="long">Case library</span>
        <span className="short">Cases</span> <span aria-hidden>▾</span>
      </button>
      {open && (
        <div className="case-list panel" role="menu">
          <p className="case-hint">
            Replay a historic outbreak. Live data returns with the LIVE button.
          </p>
          {CASES.map((c) => (
            <button
              key={c.id}
              role="menuitem"
              className={`case-item${c.id === caseId ? ' active' : ''}`}
              onClick={() => {
                useClock.getState().openCase(c);
                setOpen(false);
                if (isNarrow()) useUi.getState().setRail(false); // let the globe show the case
              }}
            >
              <span className="case-name">{c.name}</span>
              <span className="case-meta mono">
                {dayLabel(c.peak)} · peak {hhmmZ(c.peak)} · {c.states.join(', ')}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function TopBar() {
  const now = useNow();
  const mode = useClock((s) => s.mode);
  const following = useClock((s) => s.following);
  const time = useClock((s) => s.time);
  const caseId = useClock((s) => s.caseId);
  const caseName = CASES.find((c) => c.id === caseId)?.name;
  const railOpen = useUi((s) => s.railOpen);
  const wallOpen = useWall((s) => s.open);
  const pinned = useWall((s) => s.tiles.length);
  const live = mode === 'live';
  const touring = useTour((s) => s.active);
  const hasStorms = useEvents((s) => s.events.length > 0);
  const behind = live && !following ? Math.round((now - time) / 60000) : 0;

  return (
    <header className="topbar panel">
      <div className="brand">
        <img src="/favicon.svg" alt="" width={22} height={22} />
        <span>STORMCHASER</span>
      </div>
      <button
        className="tb-btn rail-btn"
        aria-expanded={railOpen}
        onClick={() => useUi.getState().toggleRail()}
        title="Show or hide layers"
        aria-label="Layers"
      >
        <span className="long">Layers</span>
        <span className="short" aria-hidden>
          ☰
        </span>
      </button>
      {live ? (
        <button
          className={`mode live${following ? '' : ' paused'}`}
          onClick={() => useClock.getState().goLive()}
          title={following ? 'Showing live data' : 'Jump back to now (L)'}
        >
          <span className="live-dot" aria-hidden /> LIVE
          {behind > 0 && <span className="mono behind">−{behind} min</span>}
        </button>
      ) : (
        <div className="mode replay" title={caseName}>
          REPLAY{caseName && <span className="case-title">{caseName}</span>}
        </div>
      )}
      <CaseMenu />
      <button
        className={`tb-btn tour-btn${touring ? ' on' : ''}`}
        aria-pressed={touring}
        disabled={!hasStorms && !touring}
        onClick={() => (touring ? useTour.getState().stop() : useTour.getState().start())}
        title={hasStorms ? 'Tour the top storms (T)' : 'No storms to tour'}
        aria-label="Tour the top storms"
      >
        <span className="long">Tour</span>
        <span className="short" aria-hidden>
          ◉
        </span>
      </button>
      <button
        className={`tb-btn wall-btn${wallOpen ? ' on' : ''}`}
        aria-pressed={wallOpen}
        onClick={() => useWall.getState().toggle()}
        title="Monitor wall (W)"
        aria-label={`Monitor wall${pinned ? `, ${pinned} pinned` : ''}`}
      >
        <span className="long">Wall</span>
        <span className="short" aria-hidden>
          ▦
        </span>
        {pinned > 0 && <span className="mono wall-count">{pinned}</span>}
      </button>
      <div className="tb-time">
        <span className="tb-day">{dayLabel(time)}</span>
        <time className="mono clock" dateTime={new Date(time).toISOString()}>
          {new Date(time).toISOString().slice(11, 16)}
          <span className="sec">{new Date(time).toISOString().slice(16, 19)}</span>Z
        </time>
      </div>
    </header>
  );
}
