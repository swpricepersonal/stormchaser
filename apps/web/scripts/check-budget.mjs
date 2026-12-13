// Bundle size budget (docs/DEVELOPMENT_PLAN.md Phase 5). Run after `vite build`; fails CI when a
// chunk grows past its gzip budget. Chunk names come from vite.config.ts codeSplitting groups.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const KB = 1024;
/** gzip budgets, bytes. "app" = our own code (index-*.js). */
const BUDGETS = {
  cesium: 1500 * KB,
  vendor: 100 * KB,
  app: 120 * KB,
  css: 20 * KB,
  total: 1750 * KB,
};

const dir = new URL('../dist/assets/', import.meta.url);
const sizes = { cesium: 0, vendor: 0, app: 0, css: 0, other: 0 };
for (const f of readdirSync(dir)) {
  if (!/\.(js|css)$/.test(f) || f.includes('.worker')) continue;
  const gz = gzipSync(readFileSync(join(dir.pathname.replace(/^\/(\w:)/, '$1'), f))).length;
  const kind = f.endsWith('.css')
    ? 'css'
    : f.startsWith('cesium-')
      ? 'cesium'
      : f.startsWith('vendor-')
        ? 'vendor'
        : f.startsWith('index-')
          ? 'app'
          : 'other';
  sizes[kind] += gz;
}
const total = Object.values(sizes).reduce((a, b) => a + b, 0);
let failed = false;
for (const [k, budget] of Object.entries(BUDGETS)) {
  const used = k === 'total' ? total : sizes[k];
  const ok = used <= budget;
  failed ||= !ok;
  console.log(
    `${ok ? 'ok  ' : 'OVER'} ${k.padEnd(6)} ${(used / KB).toFixed(0).padStart(5)} kB / ${(budget / KB).toFixed(0)} kB gzip`,
  );
}
if (failed) {
  console.error('Bundle budget exceeded: lazy-load the new code or raise the budget on purpose.');
  process.exit(1);
}
