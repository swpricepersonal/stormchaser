// Builds the city lists for the "City labels" layer into public/boundaries (gitignored):
// cities-far.json (levels below NEAR_LEVEL, loaded at once) and cities-near.json (the rest, loaded on
// the first zoom-in).
// Runs before `dev` and `build`.
//
// Source: all-the-cities (GeoNames places of 1000+ people, CC BY 4.0).
//
// Each city gets a level: the zoom step at which it first appears. Cities are placed in order of
// importance; at level z a city must be at least SPACING_KM / 2^z from every city already shown at
// level ≤ z. So the label set thins out evenly at any zoom, big places first, and the client just
// shows the levels whose spacing is wider than a label at the current scale.
//
// Output, each file: { spacingKm, levels, cities: [[name, lon*1e3, lat*1e3, level, rank], ...] },
// sorted by level then importance. rank: 2 = capital or 1M+, 1 = 100k+, 0 = smaller.
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const all = require('all-the-cities');
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'boundaries');
await mkdir(out, { recursive: true });

export const SPACING_KM = 1600;
export const LEVELS = 10; // 1600 km down to ~3 km
export const NEAR_LEVEL = 6;

const SKIP = new Set(['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH']); // city sections, historical, abandoned
const NEAR = new Set(['CA', 'MX']);

const keep = all.filter((c) => {
  if (SKIP.has(c.featureCode)) return false;
  if (c.featureCode === 'PPLC') return true;
  if (c.country === 'US') return true; // storms are mostly here: every town of 1000+
  if (NEAR.has(c.country)) return c.population >= 10_000;
  return c.population >= 50_000;
});

const weight = (c) =>
  c.population * (c.featureCode === 'PPLC' ? 8 : c.featureCode === 'PPLA' ? 2 : 1);
keep.sort((a, b) => weight(b) - weight(a));

const EARTH_KM = 6371;
const placed = []; // per level: Map<cellKey, [x, y, z][]>
for (let z = 0; z < LEVELS; z++) placed.push(new Map());

// Points on a sphere in km; straight-line (chord) distance is within 1% of the surface distance
// up to ~1600 km. (A flat lon/lat projection is not: it warps east-west distances badly.)
function xyz(lon, lat) {
  const a = (lon * Math.PI) / 180;
  const b = (lat * Math.PI) / 180;
  return [
    EARTH_KM * Math.cos(b) * Math.cos(a),
    EARTH_KM * Math.cos(b) * Math.sin(a),
    EARTH_KM * Math.sin(b),
  ];
}
const keyOf = (p, d) => p.map((v) => Math.floor(v / d)).join(',');

function clearAt(level, p) {
  const d = SPACING_KM / 2 ** level;
  const grid = placed[level];
  const [cx, cy, cz] = p.map((v) => Math.floor(v / d));
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++)
      for (let k = -1; k <= 1; k++) {
        const cell = grid.get(`${cx + i},${cy + j},${cz + k}`);
        if (cell)
          for (const q of cell)
            if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < d) return false;
      }
  return true;
}

const cities = [];
for (const c of keep) {
  const [lon, lat] = c.loc.coordinates;
  const p = xyz(lon, lat);
  let level = -1;
  for (let z = 0; z < LEVELS; z++)
    if (clearAt(z, p)) {
      level = z;
      break;
    }
  if (level < 0) continue; // too close to a bigger place even at the closest zoom
  // Shown at this level and every closer one: it blocks space at all of them.
  for (let z = level; z < LEVELS; z++) {
    const key = keyOf(p, SPACING_KM / 2 ** z);
    const grid = placed[z];
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(p);
  }
  const rank = c.featureCode === 'PPLC' || c.population >= 1e6 ? 2 : c.population >= 1e5 ? 1 : 0;
  cities.push([c.name, Math.round(lon * 1e3), Math.round(lat * 1e3), level, rank]);
}
cities.sort((a, b) => a[3] - b[3]);

const write = async (name, list) => {
  const body = JSON.stringify({ spacingKm: SPACING_KM, levels: LEVELS, cities: list });
  await writeFile(join(out, name), body);
  return `${name} ${list.length} cities, ${(body.length / 1024).toFixed(0)} kB`;
};
const files = [
  await write(
    'cities-far.json',
    cities.filter((c) => c[3] < NEAR_LEVEL),
  ),
  await write(
    'cities-near.json',
    cities.filter((c) => c[3] >= NEAR_LEVEL),
  ),
];
if (process.argv.includes('--report')) {
  const per = Array.from({ length: LEVELS }, (_, z) => cities.filter((c) => c[3] === z).length);
  console.log(`cities: ${cities.length} of ${keep.length}, per level ${per.join(' ')}`);
  console.log(files.join('\n'));
  console.log(
    'level 0:',
    cities
      .filter((c) => c[3] === 0)
      .map((c) => c[0])
      .join(', '),
  );
}
