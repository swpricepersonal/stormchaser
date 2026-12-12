import { useState } from 'react';
import { GlobeView } from './globe/GlobeView';
import { TopBar } from './ui/TopBar';
import { LayerRail } from './ui/LayerRail';
import { DEFAULT_OVERLAYS, type OverlayId } from './globe/imagery';
import './App.css';

export function App() {
  const [overlays, setOverlays] = useState<Record<OverlayId, boolean>>(DEFAULT_OVERLAYS);
  return (
    <div className="app">
      <GlobeView overlays={overlays} />
      <TopBar />
      <LayerRail
        overlays={overlays}
        onToggle={(id) => setOverlays((o) => ({ ...o, [id]: !o[id] }))}
      />
    </div>
  );
}
