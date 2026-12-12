import { describe, expect, it } from 'vitest';
import { DEFAULT_OVERLAYS, OVERLAYS } from './imagery';

describe('satellite overlay registry', () => {
  it('has a default state for every overlay', () => {
    expect(Object.keys(DEFAULT_OVERLAYS).sort()).toEqual(Object.keys(OVERLAYS).sort());
  });

  it('cuts GOES-West at the East/West split so the disks do not overlap', () => {
    for (const id of ['goesWestGeoColor', 'goesWestIR'] as const) {
      expect(OVERLAYS[id].cutoutRectangle).toBeDefined();
    }
    for (const id of ['goesEastGeoColor', 'goesEastIR'] as const) {
      expect(OVERLAYS[id].cutoutRectangle).toBeUndefined();
    }
  });

  it('uses GIBS GoogleMapsCompatible tile matrix sets', () => {
    for (const def of Object.values(OVERLAYS)) {
      expect(def.layer.tileMatrixSet).toMatch(/^GoogleMapsCompatible_Level\d$/);
    }
  });
});
