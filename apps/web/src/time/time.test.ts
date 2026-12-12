import { beforeEach, describe, expect, it } from 'vitest';
import { frameAt } from '../layers/imagery/frames';
import { parseDomain } from '../layers/imagery/gibs';
import { outlookCycle } from '../layers/vector/hazards';
import { CASES } from './cases';
import { LIVE_WINDOW, useClock } from './clockStore';
import { compact, floorTo, MINUTE, parseDuration, parseTime } from './timeUtils';
import { urlFor } from './urlState';

const T = (s: string) => parseTime(s);

describe('time utils', () => {
  it('parses times without a zone as UTC', () => {
    expect(T('2013-05-20T20:00')).toBe(Date.UTC(2013, 4, 20, 20));
    expect(Number.isNaN(T('nope'))).toBe(true);
  });
  it('parses ISO durations', () => {
    expect(parseDuration('PT10M')).toBe(10 * MINUTE);
    expect(parseDuration('PT1H30M')).toBe(90 * MINUTE);
  });
  it('formats IEM compact times and floors to steps', () => {
    expect(compact(T('2013-05-20T20:03Z'))).toBe('201305202003');
    expect(floorTo(T('2013-05-20T20:04Z'), 5)).toBe(T('2013-05-20T20:00Z'));
  });
});

describe('frames', () => {
  const frames = [T('2026-12-12T17:40Z'), T('2026-12-12T17:50Z'), T('2026-12-12T18:00Z')];
  it('shows the latest frame at or before the clock, never a future one', () => {
    expect(frameAt(frames, T('2026-12-12T17:55Z'), 20 * MINUTE)).toBe(frames[1]);
    expect(frameAt(frames, T('2026-12-12T17:39Z'), 20 * MINUTE)).toBeUndefined();
  });
  it('stops showing a frame once it is too old', () => {
    expect(frameAt(frames, T('2026-12-12T18:25Z'), 20 * MINUTE)).toBeUndefined();
  });
  it('expands GIBS DescribeDomains lists with gaps', () => {
    const d = parseDomain(
      '2026-12-12T17:00:00Z/2026-12-12T17:20:00Z/PT10M,2026-12-12T17:40:00Z/2026-12-12T18:00:00Z/PT10M',
    );
    expect(d.map((t) => new Date(t).toISOString().slice(11, 16))).toEqual([
      '17:00',
      '17:10',
      '17:20',
      '17:40',
      '17:50',
      '18:00',
    ]);
  });
});

describe('SPC outlook cycle', () => {
  const pick = (s: string) => outlookCycle(T(s))[0]!;
  it('uses the 20Z outlook in the evening', () => {
    expect(pick('2013-05-20T21:00Z')).toMatchObject({ day: '2013-05-20', cycle: 20 });
  });
  it('uses the 01Z update after midnight UTC, filed under the previous convective day', () => {
    expect(pick('2013-05-21T03:00Z')).toMatchObject({ day: '2013-05-20', cycle: 1 });
  });
  it('switches to the new day at the 06Z issuance', () => {
    expect(pick('2013-05-21T06:30Z')).toMatchObject({ day: '2013-05-21', cycle: 6 });
    expect(pick('2013-05-20T16:00Z')).toMatchObject({ day: '2013-05-20', cycle: 13 });
  });
});

describe('clock store', () => {
  beforeEach(() => useClock.getState().goLive());

  it('starts live, pinned to now, with a 6 h window', () => {
    const s = useClock.getState();
    expect(s.mode).toBe('live');
    expect(s.following).toBe(true);
    expect(s.range[1] - s.range[0]).toBe(LIVE_WINDOW);
  });

  it('stops following now when scrubbed, and clamps to the window', () => {
    const s = useClock.getState();
    s.setTime(s.range[0] - 10 * LIVE_WINDOW);
    expect(useClock.getState().time).toBe(s.range[0]);
    expect(useClock.getState().following).toBe(false);
  });

  it('opens a case at its peak and puts it in the URL', () => {
    const c = CASES.find((x) => x.id === '2013-05-20-moore-ok')!;
    useClock.getState().openCase(c);
    const s = useClock.getState();
    expect(s.mode).toBe('replay');
    expect(s.time).toBe(T('2013-05-20T20:00Z'));
    expect(s.range).toEqual([c.start, c.end]);
    expect(urlFor(s)).toContain('case=2013-05-20-moore-ok');
    expect(urlFor(s)).toContain('t=2013-05-20T20%3A00Z');
  });

  it('steps by 5 minutes and pauses', () => {
    const c = CASES[0]!;
    useClock.getState().openCase(c);
    useClock.getState().play();
    useClock.getState().step(1);
    expect(useClock.getState().time).toBe(c.peak + 5 * MINUTE);
    expect(useClock.getState().playing).toBe(false);
  });
});
