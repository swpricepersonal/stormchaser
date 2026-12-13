import { describe, expect, it } from 'vitest';
import { barbParts } from './barbs';
import { bearingDeg, datesCovering, distanceKm, statesNear } from './geo';
import { buoysAvailable } from './api';
import { obAt, obSummary } from './stationsStore';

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

describe('buoys', () => {
  it('are available only within the days NDBC keeps online', () => {
    const now = Date.UTC(2026, 11, 13);
    expect(buoysAvailable(now - 3_600_000, now)).toBe(true);
    expect(buoysAvailable(now - 50 * 86_400_000, now)).toBe(false);
  });

  it('summarise readings without gaps for missing values', () => {
    expect(obSummary({ t: 0, sknt: 5, gust: 7 })).toBe('5G7 kt');
    expect(obSummary({ t: 0, tmpf: 68.4, dwpf: 66, sknt: 2, wvht: 4.9 })).toBe(
      '68°/66° · 2 kt · waves 4.9 ft',
    );
  });
});

describe('statesNear', () => {
  it('finds the networks that can hold nearby stations, offshore too', () => {
    expect(statesNear(29.05, -95.3, 200).sort()).toEqual(['LA', 'TX']); // off Freeport, TX
    expect(statesNear(35.3, -97.5, 200).sort()).toEqual(['KS', 'OK', 'TX']); // Moore, OK
    expect(statesNear(45, -40, 200)).toEqual([]); // mid-Atlantic
  });
});
