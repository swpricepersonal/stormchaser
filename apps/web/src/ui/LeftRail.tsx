import { useState } from 'react';
import { useLayers } from '../layers/layerStore';
import { GROUP_ORDER, LAYERS } from '../layers/registry';
import type { LayerDef } from '../layers/types';
import { QualitySection } from './QualitySection';
import { TopStorms } from './TopStorms';
import { useUi } from './uiStore';
import './LeftRail.css';

/** Layers in panel order; the 1–9 shortcuts follow this order. */
export const PANEL_LAYERS: LayerDef[] = GROUP_ORDER.flatMap((g) =>
  LAYERS.filter((l) => l.group === g),
);

function LayerRow({ def, index }: { def: LayerDef; index: number }) {
  const u = useLayers((s) => s.user[def.id]);
  const status = useLayers((s) => s.status[def.id]);
  if (!u) return null;
  const state = u.on ? (status?.state ?? 'loading') : 'off';
  return (
    <li className={`layer-row ${state}`}>
      <label title={def.description}>
        <input
          type={def.exclusive ? 'radio' : 'checkbox'}
          name={def.exclusive}
          checked={u.on}
          onChange={() => useLayers.getState().toggle(def.id)}
          onClick={() => def.exclusive && u.on && useLayers.getState().toggle(def.id)}
        />
        <span className="layer-label">{def.label}</span>
        {index < 9 && <kbd className="mono">{index + 1}</kbd>}
      </label>
      {u.on && (
        <div className="layer-detail">
          <span className={`status-dot ${state}`} aria-hidden />
          <span className="status-msg mono">{status?.message ?? '…'}</span>
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={u.opacity}
            aria-label={`${def.label} opacity`}
            onChange={(e) => useLayers.getState().setOpacity(def.id, Number(e.target.value))}
          />
        </div>
      )}
      {u.on && def.Controls && <def.Controls />}
    </li>
  );
}

export function LeftRail() {
  const open = useUi((s) => s.railOpen);
  const [stormsOpen, setStormsOpen] = useState(true);
  return (
    <aside className={`left-rail panel${open ? ' open' : ''}`} aria-label="Layers">
      <section className="rail-section rail-storms">
        <button
          className="rail-head"
          aria-expanded={stormsOpen}
          onClick={() => setStormsOpen(!stormsOpen)}
        >
          Top storms <span aria-hidden>{stormsOpen ? '–' : '+'}</span>
        </button>
        {stormsOpen && <TopStorms />}
      </section>
      <section className="rail-section layers">
        <h2 className="rail-head static">Layers</h2>
        {GROUP_ORDER.map((g) => (
          <div key={g} className="layer-group">
            <h3>{g}</h3>
            <ul>
              {PANEL_LAYERS.map(
                (def, i) => def.group === g && <LayerRow key={def.id} def={def} index={i} />,
              )}
            </ul>
          </div>
        ))}
      </section>
      <section className="rail-section">
        <h2 className="rail-head static">Display</h2>
        <QualitySection />
      </section>
    </aside>
  );
}
