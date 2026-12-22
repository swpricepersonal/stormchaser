import { afterEach, describe, expect, it, vi } from 'vitest';
import { MINUTE } from '../../time/timeUtils';
import { CHECK_WITHIN, FrameChecker, tilePath } from './availability';
import { frameMessage } from './gibs';

const NOW = Date.UTC(2026, 11, 22, 6, 30);
const at = (min: number) => NOW - min * MINUTE;
const signal = new AbortController().signal;
const checker = () => new FrameChecker((t, path) => `${t}/${path}`, [[35, -97]]);

/** Stubs fetch with a status per URL (or an error). */
function stub(status: (url: string) => number | Error) {
  const f = vi.fn((url: string) => {
    const s = status(url);
    return s instanceof Error ? Promise.reject(s) : Promise.resolve({ status: s });
  });
  vi.stubGlobal('fetch', f);
  return f;
}
afterEach(() => vi.unstubAllGlobals());

describe('GIBS frame availability', () => {
  it('finds the tile that holds a point', () => {
    expect(tilePath(4, [35, -80])).toBe('4/6/4');
    expect(tilePath(5, [33, -98])).toBe('5/12/7');
  });

  it('leaves out a listed frame while any checked tile is missing', async () => {
    stub((url) => (url.startsWith(`${at(40)}/5/`) ? 404 : 200));
    expect(await checker().filter([at(60), at(50), at(40)], NOW, signal)).toEqual([at(60), at(50)]);
  });

  it('checks incomplete frames again, and complete ones only once', async () => {
    let status = 404;
    const f = stub(() => status);
    const c = checker();
    expect(await c.filter([at(40)], NOW, signal)).toEqual([]);
    status = 200;
    expect(await c.filter([at(40)], NOW, signal)).toEqual([at(40)]);
    const calls = f.mock.calls.length;
    await c.filter([at(40)], NOW, signal);
    expect(f.mock.calls.length).toBe(calls);
  });

  it('keeps frames when the check itself fails, but checks them again', async () => {
    let status: number | Error = new TypeError('offline');
    stub(() => status);
    const c = checker();
    expect(await c.filter([at(40)], NOW, signal)).toEqual([at(40)]);
    status = 503;
    expect(await c.filter([at(40)], NOW, signal)).toEqual([at(40)]);
    status = 404;
    expect(await c.filter([at(40)], NOW, signal)).toEqual([]);
  });

  it('does not check older frames', async () => {
    const f = stub(() => 404);
    const old = NOW - CHECK_WITHIN - MINUTE;
    expect(await checker().filter([old], NOW, signal)).toEqual([old]);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('satellite layer status', () => {
  it('shows one frame time, or one per satellite when they differ', () => {
    expect(frameMessage(NOW, at(10), at(10))).toBe('frame 06:20Z');
    expect(frameMessage(NOW, at(60), at(40))).toBe(
      'East 05:30Z · 60 min old; West 05:50Z · 40 min old',
    );
    expect(frameMessage(NOW, undefined, at(40))).toBe('East: no image; West 05:50Z · 40 min old');
    expect(frameMessage(NOW)).toBeUndefined();
  });
});
