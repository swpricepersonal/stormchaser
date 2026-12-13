import { Rectangle } from 'cesium';
import { describe, expect, it } from 'vitest';
import { decodeCities, inRect, maxLevel, overlaps, LABEL_SPACING_PX } from './cities';

describe('cities', () => {
  it('decodes rows', () => {
    const [c] = decodeCities({
      spacingKm: 1600,
      levels: 10,
      cities: [['Tulsa', -95993, 36154, 3, 1]],
    });
    expect(c).toEqual({ name: 'Tulsa', lon: -95.993, lat: 36.154, level: 3, rank: 1 });
  });

  it('shows deeper levels as the scale shrinks', () => {
    // A label-width of screen covering exactly 1600 km → level 0 only.
    expect(maxLevel((1600 * 1000) / LABEL_SPACING_PX, 1600, 10)).toBe(0);
    expect(maxLevel((400 * 1000) / LABEL_SPACING_PX, 1600, 10)).toBe(2);
    expect(maxLevel((5000 * 1000) / LABEL_SPACING_PX, 1600, 10)).toBe(-1);
    expect(maxLevel(1, 1600, 10)).toBe(9);
  });

  it('handles view rectangles across the antimeridian', () => {
    const r = Rectangle.fromDegrees(170, -10, -170, 10);
    expect(inRect(175, 0, r)).toBe(true);
    expect(inRect(-175, 0, r)).toBe(true);
    expect(inRect(0, 0, r)).toBe(false);
    expect(inRect(0, 0, undefined)).toBe(true);
  });

  it('detects overlapping label boxes', () => {
    const placed = [{ x0: 0, y0: 0, x1: 100, y1: 20 }];
    expect(overlaps({ x0: 90, y0: 10, x1: 150, y1: 30 }, placed)).toBe(true);
    expect(overlaps({ x0: 100, y0: 0, x1: 150, y1: 20 }, placed)).toBe(false);
    expect(overlaps({ x0: 0, y0: 20, x1: 100, y1: 40 }, placed)).toBe(false);
  });
});
