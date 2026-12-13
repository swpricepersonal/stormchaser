import { describe, expect, it } from 'vitest';
import { cellName, cellNames } from './cellNames';
import type { StormEvent } from './types';

const ev = (ids: string[]) => ({ id: 'E', cells: ids.map((id) => ({ id })) }) as StormEvent;

describe('cell names', () => {
  it('gives short stable names that do not depend on order', () => {
    const a = cellNames(ev(['Md829c50', 'M9a52261', 'Mf9fb25f']));
    const b = cellNames(ev(['Mf9fb25f', 'Md829c50', 'M9a52261']));
    expect(a.get('Md829c50')).toMatch(/^[A-HJ-NP-Z]\d$/);
    expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
  });
  it('never repeats a name within a storm', () => {
    const ids = Array.from({ length: 300 }, (_, i) => `M${i.toString(16)}`);
    const names = [...cellNames(ev(ids)).values()];
    expect(new Set(names).size).toBe(ids.length);
  });
  it('falls back to the id for unknown cells', () => {
    expect(cellName(ev(['A']), 'zzz')).toBe('Cell zzz');
    expect(cellName(undefined, 'zzz')).toBe('Cell zzz');
  });
});
