import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { bz2WasmPlugin } from './vite/bz2-wasm.ts';
import { swPrecachePlugin } from './vite/sw-precache.ts';

// Cesium's static assets are copied to public/cesium by scripts/copy-cesium.mjs.
export default defineConfig(({ mode }) => ({
  define: {
    CESIUM_BASE_URL: JSON.stringify('/cesium'),
  },
  plugins: [react(), bz2WasmPlugin(), swPrecachePlugin()],
  worker: {
    format: 'es', // the NEXRAD decoder uses top-level await
    plugins: () => [bz2WasmPlugin()],
  },
  optimizeDeps: {
    rolldownOptions: { plugins: [bz2WasmPlugin()] },
  },
  server: { port: 5173 },
  build: {
    chunkSizeWarningLimit: 6000,
    target: 'es2022',
    // `npm run build:spikes` also builds the Phase 0 spike pages (production check of workers).
    rolldownOptions:
      mode === 'spikes'
        ? {
            input: {
              main: 'index.html',
              'spikes/nexrad': 'spikes/nexrad.html',
              'spikes/data-access': 'spikes/data-access.html',
            },
          }
        : undefined,
  },
  test: { include: ['src/**/*.test.ts'] },
}));
