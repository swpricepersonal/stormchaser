import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import './styles/global.css';
import { App } from './App';
import { setupPwa } from './pwa/pwaStore';

setupPwa();

// Frame-rate harness: ?bench or ?bench=low|medium|high (perf/bench.ts). Loaded only when asked.
const bench = new URLSearchParams(location.search).get('bench');
if (bench !== null) void import('./perf/bench').then((m) => m.runBench(bench));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
