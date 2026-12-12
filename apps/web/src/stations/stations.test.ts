import { describe, expect, it } from 'vitest';
import { barbParts } from './barbs';
import { bearingDeg, datesCovering, distanceKm } from './geo';
import { obAt } from './stationsStore';

describe('stations', () => {
  it('splits wind speed into barbs (5 kt rounding)', () => {
    expect(barbParts(3)).toEqual({ pennants: 0, barbs: 0, half: true });
    expect(barbParts(27)).toEqual({ pennants: 0, barbs: 2, half: true });
    expect(barbParts(65)).toEqual({ pennants: 1, barbs: 1, half: true });
  });
  it('measures distance and bearing', () => {
    expect(distanceKm(35, -97, 36, -97)).toBeCloseTo(111.2, 0);
    expect(bearingDeg(35, -97, 36, -97)).toBeCloseTo(0, 3);
    expect(bearingDeg(35, -97, 35, -96)).toBeCloseTo(89.7, 0);
  });
  it('covers the local dates of a UTC window', () => {
    // 01:00-04:00Z on 11 Dec is still 10 Dec in US local time (04:00Z is midnight at UTC-4).
    expect(datesCovering(Date.parse('2021-12-11T01:00Z'), Date.parse('2021-12-11T04:00Z'))).toEqual(
      ['2021-12-10', '2021-12-11'],
    );
    expect(datesCovering(Date.parse('2013-05-20T17:00Z'), Date.parse('2013-05-20T20:00Z'))).toEqual(
      ['2013-05-20'],
    );
  });
  it('picks the latest recent observation', () => {
    const obs = [{ t: 0 }, { t: 30 * 60_000 }, { t: 90 * 60_000 }];
    expect(obAt(obs, 60 * 60_000)?.t).toBe(30 * 60_000);
    expect(obAt(obs, 10 * 60 * 60_000)).toBeUndefined();
  });
});

describe('lightning', async () => {
  const { visibleBins } = await import('../layers/vector/lightning');
  const { flashSeries } = await import('../ui/FlashRateChart');
  it('shows the last two 5-min bins at a time', () => {
    const bins = {
      '2021-12-11T03:05:00Z': [],
      '2021-12-11T03:10:00Z': [],
      '2021-12-11T03:15:00Z': [],
    };
    expect(visibleBins(bins, Date.parse('2021-12-11T03:17:00Z')).sort()).toEqual([
      '2021-12-11T03:10:00Z',
      '2021-12-11T03:15:00Z',
    ]);
  });
  it('builds a flash-rate series up to the clock time', () => {
    const cell = {
      id: 'C1',
      track: [
        { t: '2021-12-11T03:00:00Z', lat: 0, lon: 0, lightning_rate_fpm: 12 },
        { t: '2021-12-11T03:05:00Z', lat: 0, lon: 0 },
        { t: '2021-12-11T03:10:00Z', lat: 0, lon: 0, lightning_rate_fpm: 30 },
      ],
    } as never;
    expect(flashSeries(cell, Date.parse('2021-12-11T03:06:00Z'))).toEqual([
      { t: Date.parse('2021-12-11T03:00:00Z'), v: 12 },
    ]);
    expect(flashSeries(cell, Date.parse('2021-12-11T03:20:00Z'))).toHaveLength(2);
  });
});
