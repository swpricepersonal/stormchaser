import { describe, expect, it } from 'vitest';
import { Math as CMath } from 'cesium';
import { GIBS_4326_TILING } from './imagery';

describe('GIBS EPSG:4326 tiling', () => {
  it('uses 288° level-0 tiles anchored at the top-left of the globe', () => {
    const r = GIBS_4326_TILING.rectangle;
    expect(CMath.toDegrees(r.west)).toBeCloseTo(-180);
    expect(CMath.toDegrees(r.north)).toBeCloseTo(90);
    expect(CMath.toDegrees(r.east - r.west) / 2).toBeCloseTo(288);
    expect(CMath.toDegrees(r.north - r.south)).toBeCloseTo(288);
  });
});
