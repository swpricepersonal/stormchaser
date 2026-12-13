import { describe, expect, it } from 'vitest';
import { beamHeightM } from './geometry';
import { budgetPlan, capThreshold, decodeDbz, encodeDbz, keepPoint } from './points';
import { icaoFor, nearestSite, parseListing, pickVolume } from './volumes';

describe('3D radar', () => {
  it('stores dBZ in half-dB bytes', () => {
    expect(decodeDbz(encodeDbz(47.5))).toBe(47.5);
    expect(encodeDbz(-40)).toBe(0);
  });

  it('drops weak echoes first, then thins evenly once past 30 dBZ', () => {
    const val = Uint8Array.from([20, 25, 30, 40, 50, 55, 60, 65].map(encodeDbz));
    expect(capThreshold(val, 8, 4, encodeDbz(20))).toBe(encodeDbz(40) + 1); // keeps the top 4
    expect(budgetPlan(val, 8, 8, encodeDbz(20))).toEqual({ cut: encodeDbz(20), step: 1, kept: 8 });
    // Budget of 2: the floor stops at 30 dBZ (6 points left), then 1 in 3 is kept.
    expect(budgetPlan(val, 8, 2, encodeDbz(20))).toEqual({ cut: encodeDbz(30), step: 3, kept: 2 });
    let kept = 0;
    for (let i = 0; i < 30_000; i++) kept += keepPoint(i, 3) ? 1 : 0;
    expect(kept / 30_000).toBeGreaterThan(0.3);
    expect(kept / 30_000).toBeLessThan(0.37);
  });

  it('finds volume files and the one in force at a time', () => {
    const xml = `<ListBucketResult>
      <Key>2013/05/20/KTLX/KTLX20130520_195512_V06.gz</Key>
      <Key>2013/05/20/KTLX/KTLX20130520_200344_V06.gz</Key>
      <Key>2026/12/13/KHGX/KHGX20261213_015803_V06_MDM</Key>
      <Key>2026/12/13/KHGX/KHGX20261213_020506_V06</Key></ListBucketResult>`;
    const v = parseListing(xml);
    expect(v.map((x) => x.key.split('/').pop())).toEqual([
      'KTLX20130520_195512_V06.gz',
      'KTLX20130520_200344_V06.gz',
      'KHGX20261213_020506_V06',
    ]);
    const tlx = v.slice(0, 2);
    expect(pickVolume(tlx, Date.UTC(2013, 4, 20, 20, 8))?.key).toContain('200344');
    expect(pickVolume(tlx, Date.UTC(2013, 4, 20, 20, 0))?.key).toContain('195512');
    expect(pickVolume(tlx, Date.UTC(2013, 4, 20, 21, 0))).toBeNull(); // too old
  });

  it('picks the nearest radar and its ICAO id', () => {
    expect(nearestSite(35.33, -97.49)?.icao).toBe('KTLX'); // Moore
    expect(nearestSite(29.05, -95.3)?.icao).toBe('KHGX');
    expect(nearestSite(45, -40)).toBeNull();
    expect(icaoFor('JUA')).toBe('TJUA');
    expect(icaoFor('HKI')).toBe('PHKI');
    expect(icaoFor('ABC')).toBe('PABC');
  });

  it('beam geometry: the 0.5° beam is ~4 km up at 200 km', () => {
    expect(beamHeightM(200_000, 0.5) / 1000).toBeCloseTo(4.1, 0);
  });
});
