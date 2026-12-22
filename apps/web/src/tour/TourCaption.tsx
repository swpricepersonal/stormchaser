import { useEvents } from '../storms/eventsStore';
import { pct } from '../storms/format';
import { MinorTag } from '../ui/MinorTag';
import { captionFor } from './caption';
import { DWELL_MS, useTour } from './tourStore';
import './TourCaption.css';

/** Lower third shown during a tour: storm name, place, key facts, progress and controls. */
export function TourCaption() {
  const { active, ids, index, paused, visit } = useTour();
  const ev = useEvents((s) => s.events.find((e) => e.id === ids[index]));
  if (!active || !ev) return null;
  const c = captionFor(ev);
  const t = useTour.getState();
  return (
    <section className="tour-caption panel" aria-live="polite" aria-label="Storm tour">
      <div className="tc-head mono">
        <span className="tc-tag">TOUR</span>
        <span>
          {index + 1}/{ids.length}
        </span>
        <span className={`tc-status ${ev.status}`}>{ev.status}</span>
        {ev.minor && <MinorTag />}
        <span className="tc-score" title="Score (0–100)">
          {pct(ev.score)}
        </span>
      </div>
      <h2 className="tc-title">{c.title}</h2>
      <p className="tc-place mono">{[c.place, c.date].filter(Boolean).join(' · ')}</p>
      {c.facts.length > 0 && (
        <ul className="tc-facts">
          {c.facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
      {ev.curator_note && <p className="tc-note">{ev.curator_note}</p>}
      <div className="tc-foot">
        <div className="tc-progress" aria-hidden>
          <span
            key={visit}
            style={{
              animationDuration: `${DWELL_MS}ms`,
              animationPlayState: paused ? 'paused' : 'running',
            }}
          />
        </div>
        <div className="tc-buttons">
          <button onClick={() => t.go(-1)} title="Previous storm" aria-label="Previous storm">
            ⏮
          </button>
          <button
            onClick={() => t.togglePause()}
            title={paused ? 'Resume tour' : 'Pause tour'}
            aria-label={paused ? 'Resume tour' : 'Pause tour'}
          >
            {paused ? '▶' : '⏸'}
          </button>
          <button onClick={() => t.go(1)} title="Next storm" aria-label="Next storm">
            ⏭
          </button>
          <button onClick={() => t.stop()} title="End tour (Esc)" aria-label="End tour">
            ✕
          </button>
        </div>
      </div>
    </section>
  );
}
