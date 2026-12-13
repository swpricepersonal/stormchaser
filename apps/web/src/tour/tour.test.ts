import { describe, expect, it } from 'vitest';
import type { StormEvent } from '../storms/types';
import { captionFor } from './caption';
import { viewRange } from './tourCamera';
import { tourStops } from './tourStore';

const ev = (id: string, score: number, extra: Partial<StormEvent> = {}): StormEvent => ({
  id,
  kind: 'convective',
  name: `Storm ${id} · 7 May 2024`,
  status: 'active',
  start: '2024-05-07T00:00:00Z',
  bbox: [-98, 35, -96, 37],
  score,
  ...extra,
});

describe('tour', () => {
  it('visits the top storms, best first, ended ones last', () => {
    const events = [ev('a', 0.4), ev('b', 0.9, { status: 'ended' }), ev('c', 0.7), ev('d', 0.5)];
    expect(tourStops(events, 3)).toEqual(['c', 'd', 'a']);
    expect(tourStops(events)).toEqual(['c', 'd', 'a', 'b']);
  });

  it('captions lead with the most notable facts', () => {
    const c = captionFor(
      ev('a', 0.9, {
        states: ['KS', 'OK'],
        stats: {
          cells: 84,
          rotating_cells: 51,
          tornado_warnings: 11,
          tornado_reports: 1,
          max_hail_in: 2.5,
          max_flash_rate: 48.2,
          warnings: 30,
        },
      }),
    );
    expect(c).toEqual({
      title: 'Storm a',
      date: '7 May 2024',
      place: 'KS · OK',
      facts: ['1 tornado report', '11 tornado warnings', '51 rotating storms', 'hail to 2.50″'],
    });
    expect(captionFor(ev('q', 0.2, { stats: { cells: 3 } })).facts).toEqual(['3 storm cells']);
  });

  it('frames small storms closer than big outbreaks, within limits', () => {
    const small = viewRange([-97.6, 35.2, -97.4, 35.4]);
    const big = viewRange([-100, 33, -90, 40]);
    expect(small).toBe(160_000);
    expect(big).toBe(1_400_000);
    expect(viewRange([-98, 35, -96, 37])).toBeGreaterThan(small);
  });
});
