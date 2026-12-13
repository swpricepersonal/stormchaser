/** Reflectivity point-cloud helpers shared by the volume worker and its tests. */

/** dBZ as a byte: 0.5 dB steps, offset −32 (so −32..95.5 dBZ). */
export const encodeDbz = (v: number) => Math.min(255, Math.max(0, Math.round((v + 32) * 2)));
export const decodeDbz = (c: number) => c / 2 - 32;

/** Smallest dBZ code such that at most `max` points are at or above it. */
export function capThreshold(val: Uint8Array, n: number, max: number, minCode: number): number {
  if (n <= max) return minCode;
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[val[i]!]!++;
  let kept = 0;
  for (let c = 255; c >= minCode; c--) {
    if (kept + hist[c]! > max) return c + 1;
    kept += hist[c]!;
  }
  return minCode;
}

/** dBZ the budget may raise the floor to; past that, points are thinned evenly instead. */
export const MAX_CUT_DBZ = 30;

/**
 * How to fit a volume into a point budget: raise the dBZ floor (weak echoes go first) but not
 * above MAX_CUT_DBZ, so the storm's outline survives; then keep one point in `step`.
 */
export function budgetPlan(
  val: Uint8Array,
  n: number,
  max: number,
  minCode: number,
): { cut: number; step: number; kept: number } {
  const cut = Math.min(
    capThreshold(val, n, max, minCode),
    Math.max(minCode, encodeDbz(MAX_CUT_DBZ)),
  );
  let above = 0;
  for (let i = 0; i < n; i++) if (val[i]! >= cut) above++;
  const step = Math.max(1, Math.ceil(above / max));
  return { cut, step, kept: step === 1 ? above : Math.ceil(above / step) };
}

/** Even, pattern-free thinning: point i survives when its hash falls in 1/step of the range. */
export const keepPoint = (i: number, step: number) =>
  step === 1 || (Math.imul(i, 2654435761) >>> 0) % step === 0;
