import { retryEvents, useEvents } from '../storms/eventsStore';
import { pct } from '../storms/format';
import { useClock } from '../time/clockStore';
import { hhmmZ } from '../time/timeUtils';
import { MinorTag } from './MinorTag';
import { useUi } from './uiStore';

export function TopStorms() {
  const { events, state, error, validTime, selectedEventId } = useEvents();
  const mode = useClock((s) => s.mode);
  if (state === 'loading' && !events.length) return <p className="empty">Loading storms…</p>;
  if (state === 'error')
    return (
      <div className="empty error" role="alert">
        <p>
          Can’t reach the storm service{navigator.onLine ? '' : ' (you’re offline)'}. Trying again
          every 30 s.
        </p>
        <button className="empty-btn" onClick={retryEvents}>
          Retry now
        </button>
        <span className="sr-only">{error}</span>
      </div>
    );
  if (!events.length)
    return (
      <p className="empty">
        {mode === 'live' ? (
          <>
            No significant storms right now.{' '}
            <button className="link-btn" onClick={() => useUi.getState().setCaseMenu(true)}>
              Replay a historic outbreak
            </button>{' '}
            from the case library.
          </>
        ) : (
          'No tracked storms at this time. Storm tracking for this case may not have been backfilled yet.'
        )}
      </p>
    );
  return (
    <>
      <ol className="storm-list">
        {events.slice(0, 8).map((e, i) => (
          <li key={e.id}>
            <button
              className={`storm-item${e.id === selectedEventId ? ' selected' : ''}`}
              onClick={() => useEvents.getState().select(e.id === selectedEventId ? null : e.id)}
            >
              <span className="storm-rank mono">{i + 1}</span>
              <span className="storm-main">
                <span className="storm-name">
                  {e.featured && (
                    <span className="star" aria-label="Featured">
                      ★{' '}
                    </span>
                  )}
                  {e.name.split(' · ')[0]}
                </span>
                <span className="storm-meta mono">
                  <span className={`st-dot ${e.status}`} aria-hidden />
                  {e.minor && <MinorTag />}
                  {e.stats?.cells ?? 0} {e.stats?.cells === 1 ? 'cell' : 'cells'}
                  {e.stats?.tornado_warnings ? ` · ${e.stats.tornado_warnings} TOR` : ''}
                  {e.stats?.tornado_reports ? ` · ${e.stats.tornado_reports} tor rpt` : ''}
                </span>
                <span className="score-bar" aria-hidden>
                  <span style={{ width: `${pct(e.score)}%` }} />
                </span>
              </span>
              <span className="storm-score mono" title="Score (0–100)">
                {pct(e.score)}
              </span>
            </button>
          </li>
        ))}
      </ol>
      {validTime && <p className="storm-asof mono">tracked as of {hhmmZ(Date.parse(validTime))}</p>}
    </>
  );
}
