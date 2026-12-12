import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

/**
 * Fills the service worker's precache list with this build's hashed bundles and derives its
 * cache version from them, so each deploy installs as a new version (and old caches are
 * dropped). public/sw.js holds the placeholders `const VERSION = 'dev'` and
 * `const PRECACHE = []`.
 */
export function swPrecachePlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'stormchaser-sw-precache',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    writeBundle(_options, bundle) {
      const files = Object.keys(bundle)
        .filter((f) => f.startsWith('assets/') && !f.endsWith('.map'))
        .sort()
        .map((f) => `/${f}`);
      const version = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 10);
      const path = join(outDir, 'sw.js');
      const src = readFileSync(path, 'utf8');
      if (!src.includes("const VERSION = 'dev';") || !src.includes('const PRECACHE = [];')) {
        throw new Error('sw.js placeholders not found');
      }
      writeFileSync(
        path,
        src
          .replace("const VERSION = 'dev';", `const VERSION = '${version}';`)
          .replace('const PRECACHE = [];', `const PRECACHE = ${JSON.stringify(files)};`),
      );
    },
  };
}
