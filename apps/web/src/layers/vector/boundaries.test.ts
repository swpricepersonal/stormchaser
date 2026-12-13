import { describe, expect, it } from 'vitest';
import { decodeLines } from './boundaries';

describe('decodeLines', () => {
  it('undoes the delta encoding and scale', () => {
    const lines = decodeLines({ q: 1e4, lines: [[-975000, 355000, 10000, -5000, 2500, 0]] });
    expect(lines).toEqual([[-97.5, 35.5, -96.5, 35, -96.25, 35]]);
  });
});
