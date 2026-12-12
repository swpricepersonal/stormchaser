/**
 * Radar beam geometry using the standard 4/3 effective-earth-radius model
 * (Doviak & Zrnić). Converts (range, azimuth, elevation) to local east/north/up metres
 * relative to the radar.
 */
const EARTH_RADIUS_M = 6_371_000;
const KE = 4 / 3;
const RE = KE * EARTH_RADIUS_M;

export function beamHeightM(rangeM: number, elevDeg: number): number {
  const el = (elevDeg * Math.PI) / 180;
  return Math.sqrt(rangeM ** 2 + RE ** 2 + 2 * rangeM * RE * Math.sin(el)) - RE;
}

export function groundRangeM(rangeM: number, elevDeg: number): number {
  const el = (elevDeg * Math.PI) / 180;
  const h = beamHeightM(rangeM, elevDeg);
  return RE * Math.asin((rangeM * Math.cos(el)) / (RE + h));
}

/** Returns [east, north, up] in metres. Azimuth is degrees clockwise from north. */
export function gateToENU(
  rangeM: number,
  azDeg: number,
  elevDeg: number,
): [number, number, number] {
  const s = groundRangeM(rangeM, elevDeg);
  const az = (azDeg * Math.PI) / 180;
  return [s * Math.sin(az), s * Math.cos(az), beamHeightM(rangeM, elevDeg)];
}
