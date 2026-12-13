import { create } from 'zustand';

/** 3D radar view settings (shader uniforms: changing them needs no reload). */
export interface Radar3dState {
  minDbz: number;
  /** Altitude slice, km above the radar. */
  minAltKm: number;
  maxAltKm: number;
  /** Shown volume, for the controls' caption. */
  info: {
    site: string;
    time: string;
    count: number;
    keptMinDbz: number;
    timings: { fetchMs: number; decodeMs: number; pointsMs: number };
  } | null;
  /** Bumped to ask the globe to tilt toward the volume. */
  tiltRequest: number;
  set(p: Partial<Pick<Radar3dState, 'minDbz' | 'minAltKm' | 'maxAltKm'>>): void;
  tilt(): void;
}

export const DBZ_RANGE: [number, number] = [10, 65];
export const ALT_RANGE_KM: [number, number] = [0, 20];

export const useRadar3d = create<Radar3dState>((set) => ({
  minDbz: 20,
  minAltKm: 0,
  maxAltKm: 20,
  info: null,
  tiltRequest: 0,
  set: (p) => set(p),
  tilt: () => set((s) => ({ tiltRequest: s.tiltRequest + 1 })),
}));
