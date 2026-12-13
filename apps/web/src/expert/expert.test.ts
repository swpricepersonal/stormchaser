import { describe, expect, it } from 'vitest';
import {
  indices,
  launchTimes,
  lcl,
  moistLift,
  nearestSites,
  parcelAt,
  type Level,
} from './sounding';
import { swathSlot, windowLabel } from './swaths';

const HOUR = 3_600_000;

describe('sounding physics', () => {
  it('LCL: ~125 m per °C of dewpoint depression', () => {
    const l = lcl(30, 20, 1000);
    expect(l.p).toBeGreaterThan(860);
    expect(l.p).toBeLessThan(880);
    expect(l.tc).toBeCloseTo(17.6, 0);
  });

  it('moist adiabat: a 20 °C saturated parcel at 1000 hPa is near −7 °C at 500 hPa', () => {
    expect(moistLift(20, 1000, 500)).toBeGreaterThan(-9);
    expect(moistLift(20, 1000, 500)).toBeLessThan(-5);
  });

  it('dry below the LCL', () => {
    // θ conserved: 30 °C at 1000 hPa is ~21 °C at 900 hPa.
    expect(parcelAt(30, 5, 1000, 900)).toBeCloseTo(21.1, 0);
  });

  it('CAPE, CIN and shear from a loaded-gun profile', () => {
    const lv = (
      pres: number,
      hght: number,
      tmpc: number,
      dwpc: number,
      drct: number,
      sknt: number,
    ): Level => ({
      pres,
      hght,
      tmpc,
      dwpc,
      drct,
      sknt,
    });
    const levels = [
      lv(1000, 100, 30, 22, 160, 15),
      lv(925, 800, 24, 20, 180, 35),
      lv(850, 1500, 19, 15, 200, 40),
      lv(700, 3100, 8, -5, 230, 45),
      lv(500, 5800, -10, -30, 250, 60),
      lv(300, 9400, -38, -55, 260, 80),
      lv(200, 12000, -55, -70, 260, 90),
      lv(150, 13800, -60, -80, 260, 80),
    ];
    const ix = indices(levels)!;
    expect(ix.sbcape).toBeGreaterThan(2000);
    expect(ix.sbcin).toBeLessThanOrEqual(0);
    expect(ix.lclM).toBeGreaterThan(500);
    expect(ix.shear06).toBeGreaterThan(40);
    expect(ix.shear01).toBeGreaterThan(15);
  });
});

describe('sounding sites and launch times', () => {
  it('Moore uses Norman (KOUN)', () => {
    expect(nearestSites(35.33, -97.49)[0]!.id).toBe('KOUN');
    expect(nearestSites(45, -40)).toEqual([]);
  });

  it('tries 6-hourly launches newest first; live waits for data to arrive', () => {
    const t = Date.UTC(2013, 4, 20, 20, 8);
    expect(launchTimes(t, false).map((x) => new Date(x).getUTCHours())).toEqual([18, 12, 6]);
    const lt = launchTimes(Date.UTC(2026, 11, 12, 0, 40), true).map((x) =>
      new Date(x).getUTCHours(),
    );
    expect(lt[0]).toBe(18); // 00Z not in yet
    expect(launchTimes(t, false).every((x) => t - x <= 18 * HOUR)).toBe(true);
  });
});

describe('swaths', () => {
  it('window labels and run slots', () => {
    expect(windowLabel(30)).toBe('last 30 min');
    expect(windowLabel(120)).toBe('last 2 h');
    expect(windowLabel(1440)).toBe('last 24 h');
    const t = Date.UTC(2024, 4, 7, 3, 7);
    expect(swathSlot('replay', t)).toBe(`t-${Date.UTC(2024, 4, 7, 3, 0)}`);
  });
});
