// Builds compact boundary line files for the "Boundaries" layer into public/boundaries
// (gitignored). Runs before `dev` and `build` (from copy-cesium.mjs).
//
// Sources (public domain data, ISC-licensed packaging):
//  - world-atlas countries-50m (Natural Earth): country borders and coastlines
//  - us-atlas counties-10m (US Census cartographic boundaries): state and county lines
//
// Output format, per file: { lines: number[][] } where each line is delta-encoded
// [lon0, lat0, dlon1, dlat1, ...] in units of 1e-4 degrees (≈ 11 m).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mesh } from 'topojson-client';

const require = createRequire(import.meta.url);
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'boundaries');
await mkdir(out, { recursive: true });

const load = async (pkg, file) =>
  JSON.parse(await readFile(join(dirname(require.resolve(`${pkg}/package.json`)), file), 'utf8'));

const Q = 1e4;

/** Douglas–Peucker simplification in degrees (tolerance tol). */
function simplify(line, tol) {
  if (line.length < 3) return line;
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack = [[0, line.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    const [ax, ay] = line[i];
    const [bx, by] = line[j];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-12;
    let worst = -1;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const d = Math.abs(dy * (line[k][0] - ax) - dx * (line[k][1] - ay)) / len;
      if (d > worst) [worst, at] = [d, k];
    }
    if (worst > tol) {
      keep[at] = 1;
      stack.push([i, at], [at, j]);
    }
  }
  return line.filter((_, k) => keep[k]);
}

function encode(multiLine, tol) {
  return multiLine.coordinates.map((raw) => {
    const line = simplify(raw, tol);
    const flat = [];
    let px = 0;
    let py = 0;
    for (const [lon, lat] of line) {
      const x = Math.round(lon * Q);
      const y = Math.round(lat * Q);
      if (flat.length && x === px && y === py) continue;
      flat.push(x - px, y - py);
      px = x;
      py = y;
    }
    return flat;
  });
}

async function write(name, multiLine, tol) {
  const lines = encode(multiLine, tol);
  const body = JSON.stringify({ q: Q, lines });
  await writeFile(join(out, `${name}.json`), body);
  const points = lines.reduce((a, l) => a + l.length / 2, 0);
  return `${name}: ${lines.length} lines, ${points} points, ${(body.length / 1024).toFixed(0)} kB`;
}

const world = await load('world-atlas', 'countries-50m.json');
const us = await load('us-atlas', 'counties-10m.json');
const report = [
  // Every country arc: borders and coastlines.
  // Tolerances (degrees): ~2 km for countries and coasts, ~500 m for states, ~300 m for counties.
  await write('countries', mesh(world, world.objects.countries), 0.02),
  // State lines inside the US (the national border comes from countries).
  await write(
    'states',
    mesh(us, us.objects.states, (a, b) => a !== b),
    0.005,
  ),
  // County lines that aren't also state lines.
  await write(
    'counties',
    mesh(us, us.objects.counties, (a, b) => a !== b && a.id.slice(0, 2) === b.id.slice(0, 2)),
    0.003,
  ),
];
if (process.argv.includes('--report')) console.log(report.join('\n'));
