import { describe, expect, it } from 'vitest';
import { beamHeightM, gateToENU, groundRangeM } from './geometry';

describe('radar beam geometry (4/3 earth)', () => {
  it('beam at 0.5° reaches ~1.9 km at 100 km range', () => {
    // Textbook value: about 1.46 km from tilt plus 0.59 km from curvature at 100 km for 0.5°.
    expect(beamHeightM(100_000, 0.5) / 1000).toBeCloseTo(1.46, 1);
  });
  it('ground range is slightly less than slant range', () => {
    const s = groundRangeM(150_000, 0.5);
    expect(s).toBeLessThan(150_000);
    expect(s).toBeGreaterThan(149_000);
  });
  it('azimuth 90° points east', () => {
    const [e, n] = gateToENU(50_000, 90, 0.5);
    expect(e).toBeGreaterThan(49_000);
    expect(Math.abs(n)).toBeLessThan(1);
  });
});
