import { describe, expect, it } from 'vitest';
import { renderScale, tierFor, type DeviceInfo } from './tier';

const desktop: DeviceInfo = {
  coarse: false,
  minSide: 1080,
  memoryGb: 8,
  cores: 8,
  webgl2: true,
  floatTargets: true,
  renderer: 'ANGLE (NVIDIA GeForce RTX 3060)',
};

describe('tierFor', () => {
  it('gives a capable desktop high', () => {
    expect(tierFor(desktop)).toBe('high');
  });
  it('caps phones at medium, and low with little memory', () => {
    expect(tierFor({ ...desktop, coarse: true, minSide: 390 })).toBe('medium');
    expect(tierFor({ ...desktop, coarse: true, minSide: 390, memoryGb: 3 })).toBe('low');
  });
  it('drops to low without float render targets or on a software GPU', () => {
    expect(tierFor({ ...desktop, floatTargets: false })).toBe('low');
    expect(tierFor({ ...desktop, renderer: 'Google SwiftShader' })).toBe('low');
  });
  it('treats weaker laptops as medium; unknown memory is not held against a desktop', () => {
    expect(tierFor({ ...desktop, memoryGb: 4 })).toBe('medium');
    expect(tierFor({ ...desktop, cores: 4 })).toBe('medium');
    expect(tierFor({ ...desktop, memoryGb: undefined })).toBe('high');
  });
});

describe('renderScale', () => {
  it('draws phones sharp on medium, up to 2x', () => {
    expect(renderScale('medium', true, 3)).toBe(2);
    expect(renderScale('medium', true, 1.5)).toBe(1.5);
  });
  it('keeps medium laptops at CSS resolution, and low below it', () => {
    expect(renderScale('medium', false, 2)).toBe(1);
    expect(renderScale('low', true, 3)).toBe(0.8);
  });
  it('gives high device resolution, up to 2x', () => {
    expect(renderScale('high', false, 1)).toBe(1);
    expect(renderScale('high', false, 3)).toBe(2);
  });
});
