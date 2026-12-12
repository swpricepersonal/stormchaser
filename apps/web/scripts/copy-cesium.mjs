// Copies third-party static assets into public/ (gitignored). Runs before `dev` and `build`.
//  - Cesium's prebuilt workers/assets/widgets -> public/cesium
//  - the bzip2 wasm used by nexrad-level-2-data -> public/wasm/bz2.wasm (see vite.config.ts)
import { cp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const pkgPath = require.resolve('cesium/package.json');
const { version } = JSON.parse(await readFile(pkgPath, 'utf8'));
const src = join(dirname(pkgPath), 'Build', 'Cesium');
const dest = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'cesium');
const stamp = join(dest, '.version');

const bz2Src = join(
  dirname(require.resolve('@foxglove/wasm-bz2/package.json')),
  'wasm',
  'module.wasm',
);
const wasmDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'wasm');
await mkdir(wasmDir, { recursive: true });
await cp(bz2Src, join(wasmDir, 'bz2.wasm'));

const current = await readFile(stamp, 'utf8').catch(() => '');
if (current === version) process.exit(0);

await mkdir(dest, { recursive: true });
for (const dir of ['ThirdParty', 'Workers', 'Assets', 'Widgets']) {
  await cp(join(src, dir), join(dest, dir), { recursive: true });
}
await writeFile(stamp, version);
console.log(`copied Cesium ${version} assets to public/cesium`);
