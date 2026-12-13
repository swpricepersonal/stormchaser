import { describe, expect, it } from 'vitest';
import {
  ageText,
  cellPoints,
  fromAnchor,
  MIN_RADIUS_KM,
  NEAR_KM,
  nearCells,
  PER_CELL,
  searchCircles,
} from './webcamsStore';
import type { Webcam } from './api';

describe('webcams', () => {
  it('searches around the cells: close cells share a circle, far ones get their own', () => {
    const c = searchCircles([
      { id: 'a', lat: 32.1, lon: -93.9 },
      { id: 'b', lat: 32.5, lon: -94.0 },
      { id: 'c', lat: 29.0, lon: -88.0 },
    ]);
    expect(c).toHaveLength(2);
    expect(c[0]!.lat).toBeCloseTo(32.3);
    expect(c[0]!.radius).toBeGreaterThan(NEAR_KM);
    expect(c[1]!.radius).toBe(NEAR_KM);
    expect(searchCircles([{ id: 'x', lat: 0, lon: 0 }])[0]!.radius).toBeGreaterThanOrEqual(
      MIN_RADIUS_KM,
    );
  });
  it('uses each active cell’s latest position, or the bbox centre without cells', () => {
    const pt = (t: string, lat: number) => ({ t, lat, lon: -94 });
    const e = {
      bbox: [-95, 31, -93, 33] as [number, number, number, number],
      cells: [
        { id: 'live', track: [pt('2026-12-13T12:00:00Z', 31), pt('2026-12-13T12:28:00Z', 32)] },
        { id: 'dead', track: [pt('2026-12-13T11:20:00Z', 33)] },
      ],
    } as unknown as Parameters<typeof cellPoints>[0];
    expect(cellPoints(e)).toEqual([{ id: 'live', lat: 32, lon: -94 }]);
    expect(cellPoints({ ...e, cells: [] })).toEqual([{ id: '', lat: 32, lon: -94 }]);
  });
  it('keeps at most PER_CELL cameras for one cell', () => {
    const cams = Array.from(
      { length: 40 },
      (_, i) => ({ id: `c${i}`, title: `c${i}`, lat: 32 + i * 0.001, lon: -94, km: 0 }) as Webcam,
    );
    const r = nearCells(cams, [{ id: 'a', lat: 32, lon: -94 }]);
    expect(r).toHaveLength(PER_CELL);
    expect(r[0]!.id).toBe('c0');
  });
  it('keeps cameras near a cell, nearest cell first, without repeats', () => {
    const cam = (id: string, lat: number, title = id) =>
      ({ id, title, lat, lon: -94, km: 0 }) as Webcam;
    const r = nearCells(
      [cam('far', 33.5), cam('b', 32.3), cam('a', 31.6), cam('a', 31.6), cam('twin', 32.3, 'b')],
      [
        { id: 'north', lat: 32.5, lon: -94 },
        { id: 'south', lat: 31.5, lon: -94 },
      ],
    );
    expect(r.map((c) => [c.id, c.cellId])).toEqual([
      ['a', 'south'],
      ['b', 'north'],
    ]);
    expect(r[0]!.cellKm).toBeCloseTo(11.1, 0);
  });
  it('describes image age', () => {
    const now = Date.parse('2026-12-12T18:00:00Z');
    expect(ageText('2026-12-12T17:48:00Z', now)).toBe('12 min ago');
    expect(ageText('2026-12-12T14:00:00Z', now)).toBe('4 h ago');
    expect(ageText(null, now)).toBe('');
  });
});

describe('fromAnchor', () => {
  it('sorts by distance from the anchor and gives a bearing', () => {
    const cams = [
      { id: 'far', lat: 36.5, lon: -97.5, km: 1 },
      { id: 'near', lat: 35.3, lon: -97.4, km: 99 },
    ];
    const r = fromAnchor(cams, { lat: 35.2, lon: -97.5 });
    expect(r.map((c) => c.id)).toEqual(['near', 'far']);
    expect(r[1]!.bearing).toBeCloseTo(0, 0);
  });
  it('falls back to the server distance without an anchor', () => {
    expect(fromAnchor([{ id: 'a', lat: 0, lon: 0, km: 7 }], null)[0]!.distKm).toBe(7);
  });
});
