import { create } from 'zustand';

/**
 * Performance tiers (docs/DEVELOPMENT_PLAN.md Phase 5). "Auto" picks one from what the browser
 * reports; the user can override it in the layer panel. Heavy layers read their budgets here.
 */
export type Tier = 'low' | 'medium' | 'high';
export type QualityPref = 'auto' | Tier;

export interface Budget {
  /** Wind particles = side². */
  windSide: number;
  /** 3D radar point sprites. */
  radarPoints: number;
  /** Extra satellite frames preloaded while playing (on top of the paused 1). */
  satAhead: number;
  /** Cesium render resolution: 'css' = CSS pixels, 'device' = devicePixelRatio (see renderScale). */
  resolution: 'css' | 'device';
  /** Cesium resolutionScale on top of that. */
  resolutionScale: number;
  /** Cesium terrain/imagery maximumScreenSpaceError (higher = coarser tiles, fewer requests). */
  screenSpaceError: number;
  /** Ground atmosphere and FXAA. */
  effects: boolean;
}

export const BUDGETS: Record<Tier, Budget> = {
  low: {
    windSide: 96,
    radarPoints: 150_000,
    satAhead: 1,
    resolution: 'css',
    resolutionScale: 0.8,
    screenSpaceError: 4,
    effects: false,
  },
  medium: {
    windSide: 160,
    radarPoints: 300_000,
    satAhead: 2,
    resolution: 'css',
    resolutionScale: 1,
    screenSpaceError: 2,
    effects: true,
  },
  high: {
    windSide: 256,
    radarPoints: 600_000,
    satAhead: 3,
    resolution: 'device',
    resolutionScale: 1,
    screenSpaceError: 2,
    effects: true,
  },
};

/** Full device resolution is capped at 2x: 3x phones would more than double the fragment work. */
const MAX_PIXEL_RATIO = 2;

/**
 * Canvas pixels per CSS pixel. Phones and tablets get device resolution on medium too: their
 * dense screens make map text drawn at CSS resolution look blurred, and the canvas is small.
 */
export function renderScale(tier: Tier, coarse: boolean, dpr: number): number {
  const b = BUDGETS[tier];
  const sharp = b.resolution === 'device' || (tier === 'medium' && coarse);
  return b.resolutionScale * (sharp ? Math.min(dpr, MAX_PIXEL_RATIO) : 1);
}

export interface DeviceInfo {
  coarse: boolean;
  /** Shorter screen side, CSS px. */
  minSide: number;
  /** navigator.deviceMemory (GB), if reported. */
  memoryGb?: number;
  cores?: number;
  webgl2: boolean;
  floatTargets: boolean;
  /** Unmasked GPU renderer string, if the browser exposes it. */
  renderer?: string;
}

const SOFTWARE_GPU = /swiftshader|llvmpipe|softpipe|basic render|microsoft basic/i;

/** Pure: device facts → tier. */
export function tierFor(d: DeviceInfo): Tier {
  if (!d.webgl2 || !d.floatTargets) return 'low';
  if (d.renderer && SOFTWARE_GPU.test(d.renderer)) return 'low';
  if ((d.memoryGb !== undefined && d.memoryGb <= 2) || (d.cores !== undefined && d.cores <= 2))
    return 'low';
  // Phones and tablets: medium at best (thermal limits, small screens don't need 64k particles).
  if (d.coarse || d.minSide < 700) {
    return d.memoryGb !== undefined && d.memoryGb < 4 ? 'low' : 'medium';
  }
  if (d.memoryGb !== undefined && d.memoryGb < 8) return 'medium';
  if (d.cores !== undefined && d.cores < 6) return 'medium';
  return 'high';
}

export function readDevice(): DeviceInfo {
  const nav = navigator as Navigator & { deviceMemory?: number };
  let webgl2 = false;
  let floatTargets = false;
  let renderer: string | undefined;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      webgl2 = true;
      floatTargets = !!gl.getExtension('EXT_color_buffer_float');
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    /* no WebGL: low */
  }
  return {
    coarse: matchMedia('(pointer: coarse)').matches,
    minSide: Math.min(screen.width, screen.height, innerWidth),
    memoryGb: nav.deviceMemory,
    cores: nav.hardwareConcurrency || undefined,
    webgl2,
    floatTargets,
    renderer,
  };
}

const STORAGE_KEY = 'stormchaser.quality';

function savedPref(): QualityPref {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === 'low' || v === 'medium' || v === 'high' || v === 'auto') return v;
  } catch {
    /* private mode */
  }
  return 'auto';
}

let detected: { tier: Tier; device: DeviceInfo } | null = null;
function detect() {
  if (!detected) {
    const device =
      typeof document === 'undefined'
        ? { coarse: false, minSide: 1000, webgl2: true, floatTargets: true }
        : readDevice();
    detected = { tier: tierFor(device), device };
  }
  return detected;
}

export interface QualityState {
  pref: QualityPref;
  /** Detected tier ("auto" resolves to this). */
  autoTier: Tier;
  tier: Tier;
  setPref(p: QualityPref): void;
}

export const useQuality = create<QualityState>((set) => {
  const pref = savedPref();
  const autoTier = detect().tier;
  return {
    pref,
    autoTier,
    tier: pref === 'auto' ? autoTier : pref,
    setPref: (p) => {
      try {
        localStorage.setItem(STORAGE_KEY, p);
      } catch {
        /* won't persist */
      }
      set({ pref: p, tier: p === 'auto' ? autoTier : p });
    },
  };
});

export const budget = (): Budget => BUDGETS[useQuality.getState().tier];

export const deviceInfo = () => detect().device;
