import { useUi } from './uiStore';
import './Drawer.css';

const SECTIONS = ['Overview', 'Cells', 'Radar', 'Satellite', 'Sources', 'Alerts', 'Expert'];

/** Storm drawer (right side on desktop, bottom sheet on mobile). Filled in Phases 2–3. */
export function Drawer() {
  const open = useUi((s) => s.drawerOpen);
  return (
    <aside className={`drawer panel${open ? ' open' : ''}`} aria-label="Storm details">
      <button
        className="drawer-head"
        aria-expanded={open}
        onClick={() => useUi.getState().toggleDrawer()}
      >
        <span className="grabber" aria-hidden />
        <span className="drawer-title">No storm selected</span>
        <span className="drawer-toggle" aria-hidden>
          {open ? '›' : '‹'}
        </span>
      </button>
      <div className="drawer-body">
        <p className="empty">
          Select a storm on the globe or in Top storms to see its cells, radar, satellite loop,
          webcams, live streams, stations and alerts here.
        </p>
        <ul className="drawer-sections">
          {SECTIONS.map((s) => (
            <li key={s}>
              <span>{s}</span>
              <span className="mono soon">—</span>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
