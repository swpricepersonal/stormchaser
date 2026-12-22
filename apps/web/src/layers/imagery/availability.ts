import { MINUTE } from '../../time/timeUtils';

/**
 * GIBS lists a frame before all of its tiles exist: for a while some (or all) answer 404, and
 * the map would show the bare globe there. Recent frames are therefore checked with HEAD
 * requests for a few tiles over the US, and left out until those exist.
 */
export const CHECK_WITHIN = 90 * MINUTE; // older frames are taken as complete
const CHECK_TIMEOUT = 5000;
/** Tiles are published separately per zoom level, so check the ones a US-wide view uses. */
const ZOOMS = [3, 4, 5];

export type LatLon = readonly [lat: number, lon: number];

/** Web Mercator tile holding a point, as the GIBS path `zoom/row/col`. */
export function tilePath(z: number, [lat, lon]: LatLon): string {
  const n = 2 ** z;
  const phi = (lat * Math.PI) / 180;
  const row = Math.floor(((1 - Math.asinh(Math.tan(phi)) / Math.PI) / 2) * n);
  const col = Math.floor(((lon + 180) / 360) * n);
  return `${z}/${row}/${col}`;
}

/** Frame times known to be complete, and the check for new ones (one checker per GIBS layer). */
export class FrameChecker {
  private complete = new Set<number>();
  private paths: string[];

  constructor(
    private urlFor: (t: number, path: string) => string,
    points: readonly LatLon[],
  ) {
    this.paths = [...new Set(ZOOMS.flatMap((z) => points.map((p) => tilePath(z, p))))];
  }

  /** `frames` without the recent ones that still miss tiles. */
  async filter(frames: number[], now: number, signal: AbortSignal): Promise<number[]> {
    const ok = await Promise.all(
      frames.map((t) => t < now - CHECK_WITHIN || this.complete.has(t) || this.check(t, signal)),
    );
    return frames.filter((_, i) => ok[i]);
  }

  /** Only a 404 rules a frame out: a failed check must not hide imagery that may be fine. */
  private async check(t: number, signal: AbortSignal): Promise<boolean> {
    const statuses = await Promise.all(
      this.paths.map(async (path) => {
        try {
          const res = await fetch(this.urlFor(t, path), {
            method: 'HEAD',
            cache: 'no-store',
            signal: AbortSignal.any([signal, AbortSignal.timeout(CHECK_TIMEOUT)]),
          });
          return res.status;
        } catch {
          return 0;
        }
      }),
    );
    if (statuses.every((s) => s === 200)) this.complete.add(t);
    return !statuses.includes(404);
  }
}
