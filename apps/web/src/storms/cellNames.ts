import type { StormEvent } from './types';

/** Letters that can't be misread as digits (no I or O). */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function hash(s: string, seed: number): number {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function code(id: string, digits: number): string {
  const h = hash(id, digits);
  return LETTERS[h % LETTERS.length]! + String((h >>> 8) % 10 ** digits).padStart(digits, '0');
}

const cache = new WeakMap<StormEvent, Map<string, string>>();

/**
 * Short names for a storm's cells, like "D8": the same for everyone and across runs (they come
 * from the tracker's id, not the cell's rank, which changes every 10 minutes). Two cells of one
 * storm never share a name: the later id (in sort order) gets a longer one.
 */
export function cellNames(e: StormEvent): Map<string, string> {
  let names = cache.get(e);
  if (names) return names;
  names = new Map();
  const used = new Set<string>();
  for (const id of (e.cells ?? []).map((c) => c.id).sort()) {
    let n = code(id, 1);
    for (let d = 2; used.has(n) && d < 6; d++) n = code(id, d);
    if (used.has(n)) n = id;
    used.add(n);
    names.set(id, n);
  }
  cache.set(e, names);
  return names;
}

/** "Cell D8" for a cell of `e`; the raw id when the cell isn't in it. */
export function cellName(e: StormEvent | undefined, cellId: string): string {
  return `Cell ${(e && cellNames(e).get(cellId)) ?? cellId}`;
}
