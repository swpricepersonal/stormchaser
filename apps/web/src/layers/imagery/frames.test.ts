import { describe, expect, it } from 'vitest';
import { aheadCount, framesAfter } from './gibs';

describe('satellite loop preloading', () => {
  const frames = [0, 10, 20, 30, 40, 50];
  it('keeps the next frames loading, more when playing fast', () => {
    expect(aheadCount(false, 16)).toBe(1);
    expect(aheadCount(true, 1)).toBe(2);
    expect(aheadCount(true, 16)).toBe(4);
    expect(aheadCount(true, 16, 1)).toBe(2); // low tier
    expect(framesAfter(frames, 20, 2)).toEqual([30, 40]);
    expect(framesAfter(frames, 50, 3)).toEqual([]);
    expect(framesAfter(frames, undefined, 3)).toEqual([]);
  });
});
