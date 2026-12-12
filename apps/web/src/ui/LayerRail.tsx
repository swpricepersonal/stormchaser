import { OVERLAYS, type OverlayId } from '../globe/imagery';
import './LayerRail.css';

interface Props {
  overlays: Record<OverlayId, boolean>;
  onToggle: (id: OverlayId) => void;
}

export function LayerRail({ overlays, onToggle }: Props) {
  return (
    <aside className="layer-rail panel" aria-label="Layers">
      <h2>Layers</h2>
      <ul>
        {(Object.keys(OVERLAYS) as OverlayId[]).map((id) => (
          <li key={id}>
            <label>
              <input type="checkbox" checked={overlays[id]} onChange={() => onToggle(id)} />
              <span>{OVERLAYS[id].label}</span>
            </label>
          </li>
        ))}
      </ul>
      <p className="mono note">Phase 0 · satellite via NASA GIBS</p>
    </aside>
  );
}
