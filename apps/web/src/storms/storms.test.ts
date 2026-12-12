import { describe, expect, it } from 'vitest';
import { offset, pointIndexAt } from '../layers/vector/cells';
import { cellThreat, compass, motionText } from './format';
import type { Cell, CellTrackPoint } from './types';

const pt = (t: string, extra: Partial<CellTrackPoint> = {}): CellTrackPoint => ({
  t,
  lat: 35,
  lon: -97,
  ...extra,
});

describe('storm cells', () => {
  const track = [
    pt('2013-05-20T20:00:00Z'),
    pt('2013-05-20T20:05:00Z'),
    pt('2013-05-20T20:10:00Z'),
  ];
  it('finds the scan in force at a time', () => {
    expect(pointIndexAt(track, Date.parse('2013-05-20T19:59:00Z'))).toBe(-1);
    expect(pointIndexAt(track, Date.parse('2013-05-20T20:07:00Z'))).toBe(1);
    expect(pointIndexAt(track, Date.parse('2013-05-20T21:00:00Z'))).toBe(2);
  });
  it('projects motion along a bearing', () => {
    const east = offset(35, -97, 90, 50);
    expect(east.lat).toBeCloseTo(35, 5);
    expect(east.lon).toBeGreaterThan(-96.5);
    expect(offset(35, -97, 0, 111).lat).toBeCloseTo(36, 5);
  });
  it('classifies threats by the latest scan', () => {
    const cell = (p: Partial<CellTrackPoint>): Cell =>
      ({ id: 'C1', track: [pt('2013-05-20T20:00:00Z', p)] }) as Cell;
    expect(cellThreat(cell({ tvs_flag: true, meso_rank: 6 }))).toBe('tornado');
    expect(cellThreat(cell({ meso_rank: 5 }))).toBe('rotation');
    expect(cellThreat(cell({ meso_rank: 3 }))).toBe('storm');
    expect(cellThreat(cell({ mesh_in: 2 }))).toBe('hail');
  });
  it('keeps a flickering tornado signature for 15 minutes', () => {
    const c = {
      id: 'C1',
      track: [
        pt('2013-05-20T20:00:00Z', { tvs_flag: true }),
        pt('2013-05-20T20:05:00Z'),
        pt('2013-05-20T20:10:00Z'),
        pt('2013-05-20T20:20:00Z'),
      ],
    } as Cell;
    expect(cellThreat(c, Date.parse('2013-05-20T20:12:00Z'))).toBe('tornado');
    expect(cellThreat(c)).toBe('storm');
  });
  it('formats motion', () => {
    expect(compass(68)).toBe('ENE');
    expect(motionText(pt('x', { motion_dir_deg: 68, motion_kt: 22.4 }))).toBe('→ ENE 22 kt');
    expect(motionText(pt('x'))).toBe('stationary');
  });
});

describe('alerts', async () => {
  const { alertBadges, alertState } = await import('../ui/AlertsSection');
  const a = {
    id: 'x',
    event: 'Tornado Warning',
    issued: '2013-05-20T20:01:00Z',
    expires: '2013-05-20T20:45:00Z',
    tags: { emergency: true, tornado: 'observed', hail: '1.50' },
  };
  it('lists impact badges strongest first', () => {
    expect(alertBadges(a)).toEqual(['EMERGENCY', 'TORNADO OBSERVED', 'HAIL 1.50″']);
  });
  it('knows when a warning is in force', () => {
    expect(alertState(a, Date.parse('2013-05-20T20:00:00Z'))).toBe('upcoming');
    expect(alertState(a, Date.parse('2013-05-20T20:30:00Z'))).toBe('active');
    expect(alertState(a, Date.parse('2013-05-20T20:45:00Z'))).toBe('expired');
  });
});
