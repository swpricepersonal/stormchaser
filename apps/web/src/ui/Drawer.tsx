import { useState } from 'react';
import { cellName } from '../storms/cellNames';
import { selectedEvent, useEvents } from '../storms/eventsStore';
import {
  BREAKDOWN_LABELS,
  CELL_COLORS,
  cellThreat,
  motionText,
  pct,
  THREAT_LABEL,
} from '../storms/format';
import type { Cell, StormEvent } from '../storms/types';
import { MinorTag } from './MinorTag';
import { hhmmZ } from '../time/timeUtils';
import { ExpertPanel } from '../expert/ExpertSection';
import { AlertsList } from './AlertsSection';
import { FlashRateChart } from './FlashRateChart';
import { StationsList } from './StationsSection';
import { PinButton } from '../wall/Wall';
import { WebcamsList } from './WebcamsSection';
import { TopStorms } from './TopStorms';
import { useNarrow, useUi } from './uiStore';
import { useSheetDrag } from './useSheetDrag';
import './Drawer.css';

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section className="dr-section">
      <h3 className="dr-h">
        <button className="dr-section-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span>{title}</span>
          {count !== undefined && <span className="mono dr-count">{count}</span>}
          <span aria-hidden className="dr-caret">
            {open ? '–' : '+'}
          </span>
        </button>
      </h3>
      {open && <div className="dr-section-body">{children}</div>}
    </section>
  );
}

function Overview({ e }: { e: StormEvent }) {
  const s = e.stats;
  const stats: [string, string | number][] = [
    ['Cells', s?.cells ?? 0],
    ['Rotating', s?.rotating_cells ?? 0],
    ['Warnings', s?.warnings ?? 0],
    ['Tornado warn.', s?.tornado_warnings ?? 0],
    ['Tornado rpts', s?.tornado_reports ?? 0],
    ['Hail / wind rpts', `${s?.hail_reports ?? 0} / ${s?.wind_reports ?? 0}`],
    ['Max hail', `${(s?.max_hail_in ?? 0).toFixed(2)} in`],
    ['Max dBZ', s?.max_dbz ?? '–'],
  ];
  return (
    <>
      {e.curator_note && <p className="curator">{e.curator_note}</p>}
      <div className="breakdown">
        {Object.entries(e.score_breakdown ?? {}).map(([k, v]) => (
          <div key={k} className="bd-row">
            <span>{BREAKDOWN_LABELS[k] ?? k}</span>
            <span className="bd-bar">
              <span style={{ width: `${pct(v)}%` }} />
            </span>
            <span className="mono">{pct(v)}</span>
          </div>
        ))}
      </div>
      <dl className="stat-grid">
        {stats.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className="mono">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="dr-foot mono">
        {e.states?.join(', ')} · {hhmmZ(Date.parse(e.start))}–
        {e.end ? hhmmZ(Date.parse(e.end)) : 'now'} · {e.status}
      </p>
    </>
  );
}

function CellRow({
  c,
  eventId,
  name,
  selected,
}: {
  c: Cell;
  eventId: string;
  name: string;
  selected: boolean;
}) {
  const hover = (on: boolean) => useEvents.getState().setHoverCell(on ? c.id : null);
  const threat = cellThreat(c);
  const last = c.track.at(-1);
  const sm = c.summary;
  return (
    <li>
      <button
        className={`cell-row${selected ? ' selected' : ''}`}
        onClick={() => useEvents.getState().select(eventId, selected ? null : c.id)}
        onMouseEnter={() => hover(true)}
        onMouseLeave={() => hover(false)}
        onFocus={() => hover(true)}
        onBlur={() => hover(false)}
      >
        <span
          className="cell-swatch"
          style={{ background: CELL_COLORS[threat] }}
          title={THREAT_LABEL[threat]}
        />
        <span className="cell-main">
          <span className="cell-id mono" title={`Tracker id ${c.id}`}>
            {name}
          </span>
          <span className="cell-meta mono">
            {motionText(last)} · {sm?.max_dbz ?? '–'} dBZ
            {sm?.max_hail_in ? ` · ${sm.max_hail_in.toFixed(2)}″` : ''}
            {(last?.lightning_rate_fpm ?? 0) >= 0.5
              ? ` · ⚡${Math.round(last!.lightning_rate_fpm!)}/min`
              : ''}
            {c.status !== 'active' && last ? ` · last seen ${hhmmZ(Date.parse(last.t))}` : ''}
          </span>
        </span>
        <span className="cell-flags mono">
          {sm?.tvs_steps ? <span className="flag tvs">TVS×{sm.tvs_steps}</span> : null}
          {sm?.strong_meso_steps ? (
            <span className="flag meso">M×{sm.strong_meso_steps}</span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

/** Storm drawer (right side on desktop, bottom sheet on phones). */
export function Drawer() {
  const open = useUi((s) => s.drawerOpen);
  const full = useUi((s) => s.sheetFull);
  const narrow = useNarrow();
  const stormCount = useEvents((s) => s.events.length);
  const sheetDrag = useSheetDrag();
  const event = useEvents(selectedEvent);
  const selectedId = useEvents((s) => s.selectedEventId);
  const selectedCellId = useEvents((s) => s.selectedCellId);
  const following = useEvents((s) => s.following);
  const cells = event?.cells ?? [];
  const selectedCell = cells.find((c) => c.id === selectedCellId);
  return (
    <aside
      className={`drawer panel${open ? ' open' : ''}${full ? ' full' : ''}`}
      aria-label="Storm details"
    >
      <button
        className="drawer-head"
        aria-expanded={open}
        aria-controls="drawer-body"
        title="Show or hide storm details (drag to resize on a phone)"
        onClick={() => useUi.getState().toggleDrawer()}
        {...sheetDrag}
      >
        <span className="grabber" aria-hidden />
        <span className="drawer-title">
          {event
            ? event.name
            : selectedId
              ? 'Storm not active at this time'
              : narrow
                ? stormCount
                  ? `Top storms · ${stormCount}`
                  : 'Top storms'
                : 'No storm selected'}
        </span>
        {event?.minor && <MinorTag />}
        {event && <span className="drawer-score mono">{pct(event.score)}</span>}
        <span className="drawer-toggle" aria-hidden>
          {open ? '›' : '‹'}
        </span>
      </button>
      <div className="drawer-body" id="drawer-body">
        {!event && narrow ? (
          // Phone: with no storm open, the sheet is where the storm list lives.
          <>
            {selectedId && <p className="empty">This storm isn’t tracked at the time shown.</p>}
            <TopStorms />
          </>
        ) : !event ? (
          <p className="empty">
            {selectedId
              ? 'This storm isn’t tracked at the time shown. Move the time slider back, or pick another storm.'
              : 'Pick a storm from Top storms or click a storm cell on the globe to see its score, cells, alerts and soundings here.'}
          </p>
        ) : (
          <>
            <div className="dr-actions">
              {narrow && (
                <button
                  className="back-btn"
                  onClick={() => useEvents.getState().select(null, null, false)}
                >
                  ‹ All storms
                </button>
              )}
              <PinButton
                tile={{ kind: 'event', id: event.id, title: event.name.split(' · ')[0]! }}
                label="Pin storm"
              />
            </div>
            <Section title="Overview">
              <Overview e={event} />
            </Section>
            <Section title="Cells" count={cells.length}>
              {selectedCellId && (
                <div className="follow-bar">
                  <span className="mono" title={`Tracker id ${selectedCellId}`}>
                    {cellName(event, selectedCellId)}
                  </span>
                  <button
                    className={`follow-btn${following ? ' on' : ''}`}
                    aria-pressed={following}
                    onClick={() => useEvents.getState().setFollowing(!following)}
                  >
                    {following ? 'Following' : 'Follow cell'}
                  </button>
                  <PinButton
                    tile={{
                      kind: 'cell',
                      id: selectedCellId,
                      eventId: event.id,
                      title: cellName(event, selectedCellId),
                    }}
                  />
                </div>
              )}
              {selectedCell && <FlashRateChart cell={selectedCell} />}
              <ul className="cell-list">
                {cells.slice(0, 25).map((c) => (
                  <CellRow
                    key={c.id}
                    c={c}
                    eventId={event.id}
                    name={cellName(event, c.id)}
                    selected={c.id === selectedCellId}
                  />
                ))}
              </ul>
              {cells.length > 25 && (
                <p className="dr-foot mono">+{cells.length - 25} weaker cells</p>
              )}
            </Section>
            <Section title="Alerts" count={event.alerts?.length ?? 0}>
              <AlertsList alerts={event.alerts ?? []} />
            </Section>
            <Section title="Stations">
              <StationsList />
            </Section>
            <Section title="Webcams">
              <WebcamsList />
            </Section>
            <Section title="Expert">
              <ExpertPanel eventId={event.id} />
            </Section>
          </>
        )}
      </div>
    </aside>
  );
}
