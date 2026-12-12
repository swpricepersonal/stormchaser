import { describe, expect, it } from 'vitest';
import { ageText, fromAnchor, MAX_RADIUS_KM, MIN_RADIUS_KM, searchCircle } from './webcamsStore';

describe('webcams', () => {
  it('searches from the bbox centre with a clamped radius', () => {
    const small = searchCircle([-97.6, 35.2, -97.4, 35.4]);
    expect(small.lat).toBeCloseTo(35.3);
    expect(small.radius).toBe(MIN_RADIUS_KM);
    expect(searchCircle([-100, 30, -85, 40]).radius).toBe(MAX_RADIUS_KM);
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
