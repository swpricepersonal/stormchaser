import type { AlertSummary } from '@stormchaser/schema';
import { HAZARD_COLORS } from '../layers/vector/hazards';
import { useClock } from '../time/clockStore';
import { hhmmZ } from '../time/timeUtils';

const EVENT_COLOR: Record<string, string> = {
  'Tornado Warning': HAZARD_COLORS.TO,
  'Severe Thunderstorm Warning': HAZARD_COLORS.SV,
  'Flash Flood Warning': HAZARD_COLORS.FF,
};

/** Impact badges, strongest first (from the warning's impact tags). */
export function alertBadges(a: AlertSummary): string[] {
  const t = a.tags ?? {};
  const out: string[] = [];
  if (t.emergency) out.push('EMERGENCY');
  if (t.pds) out.push('PDS');
  if (t.tornado) out.push(`TORNADO ${String(t.tornado).toUpperCase()}`);
  if (t.damage) out.push(`${String(t.damage).toUpperCase()} DAMAGE`);
  if (t.hail) out.push(`HAIL ${t.hail}${/^[\d.]+$/.test(String(t.hail)) ? '″' : ''}`);
  if (t.wind) out.push(`WIND ${t.wind}${/^[\d.]+$/.test(String(t.wind)) ? ' MPH' : ''}`);
  return out;
}

export type AlertState = 'upcoming' | 'active' | 'expired';

export function alertState(a: AlertSummary, t: number): AlertState {
  if (t < Date.parse(a.issued)) return 'upcoming';
  return t < Date.parse(a.expires) ? 'active' : 'expired';
}

/** Warnings for the selected event. Active ones first; expired ones dimmed. */
export function AlertsList({ alerts }: { alerts: AlertSummary[] }) {
  const t = useClock((s) => Math.floor(s.time / 60_000) * 60_000);
  const rows = alerts
    .map((a) => ({ a, state: alertState(a, t) }))
    .filter((r) => r.state !== 'upcoming');
  if (!rows.length) return <p className="empty">No warnings for this storm at this time.</p>;
  const order: Record<AlertState, number> = { active: 0, expired: 1, upcoming: 2 };
  rows.sort((x, y) => order[x.state] - order[y.state]);
  return (
    <ul className="alert-list">
      {rows.map(({ a, state }) => {
        const color = a.tags?.emergency
          ? HAZARD_COLORS.emergency
          : (EVENT_COLOR[a.event] ?? '#8aa');
        return (
          <li key={a.id} className={`alert-row ${state}`} style={{ borderLeftColor: color }}>
            <div className="alert-head">
              <span className="alert-event">{a.event.replace(' Warning', '')}</span>
              {a.office && <span className="mono alert-office">{a.office}</span>}
              <span className="mono alert-time">
                {hhmmZ(Date.parse(a.issued))}–{hhmmZ(Date.parse(a.expires))}
                {state === 'expired' ? ' · expired' : ''}
              </span>
            </div>
            {alertBadges(a).length > 0 && (
              <div className="alert-badges">
                {alertBadges(a).map((b) => (
                  <span
                    key={b}
                    className={`alert-badge${b === 'EMERGENCY' || b === 'PDS' ? ' hot' : ''}`}
                  >
                    {b}
                  </span>
                ))}
              </div>
            )}
            {a.areas && <div className="alert-areas">{a.areas}</div>}
            {a.link && (
              <a className="alert-link" href={a.link} target="_blank" rel="noreferrer">
                Full text ↗
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
