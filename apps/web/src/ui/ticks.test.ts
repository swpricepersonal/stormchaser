import { describe, expect, it } from 'vitest';
import { HOUR } from '../time/timeUtils';
import { ticks } from './Scrubber';

describe('scrubber ticks', () => {
  const range: [number, number] = [0, 6 * HOUR];
  it('uses a finer step on a wide track and a coarser one on a phone', () => {
    expect(ticks(range, 700).length).toBeGreaterThanOrEqual(7); // hourly or finer
    expect(ticks(range, 180).length).toBeLessThanOrEqual(4); // 2-hourly or coarser
  });
  it('never crowds labels closer than ~56 px', () => {
    for (const w of [120, 200, 320, 600, 1000]) {
      const n = ticks([0, 24 * HOUR], w).length;
      expect(n - 1).toBeLessThanOrEqual(Math.max(2, Math.floor(w / 56)));
    }
  });
});
