import type { Plugin } from 'vite';

/**
 * nexrad-level-2-data uses @foxglove/wasm-bz2, an emscripten build that loads its wasm with
 * webpack-style `require("./module.wasm")`. Vite would treat that as an ES-module wasm import
 * and fail ("Failed to resolve import env"). This rewrites it to the static copy at
 * /wasm/bz2.wasm (made by scripts/copy-cesium.mjs).
 *
 * It is used both as a Vite plugin (production build, incl. workers) and as a rolldown plugin
 * in the dev dependency optimizer.
 */
const NEEDLE = 'require("./module.wasm")';
const isBz2Module = (id: string) => /@foxglove[\\/]wasm-bz2[\\/]wasm[\\/]module\.js$/.test(id);

export function bz2WasmTransform(code: string, id: string): string | null {
  if (!isBz2Module(id) || !code.includes(NEEDLE)) return null;
  return code.replace(NEEDLE, '(self.location.origin + "/wasm/bz2.wasm")');
}

export const bz2WasmPlugin = (): Plugin => ({
  name: 'stormchaser:bz2-wasm',
  enforce: 'pre',
  transform(code, id) {
    const out = bz2WasmTransform(code, id);
    return out == null ? null : { code: out, map: null };
  },
});
