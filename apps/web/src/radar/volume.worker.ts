/// <reference lib="webworker" />
/**
 * Decodes one NEXRAD Level II volume off the main thread into a point cloud for the 3D radar
 * layer (docs/DEVELOPMENT_PLAN.md, Phase 4.4): reflectivity gates around the storm, as
 * radar-relative east/north/up metres plus dBZ (0.5 dB steps, offset −32).
 *
 * The decoder is imported lazily: it initialises its bzip2 wasm with a top-level await, and a
 * static import would drop messages posted before that finishes (spike 0.5, finding 4).
 */
import { beamHeightM, groundRangeM } from './geometry';
import { budgetPlan, decodeDbz, encodeDbz, keepPoint } from './points';

const EARTH_RADIUS_M = 6_371_000;

let decoderPromise: Promise<typeof import('nexrad-level-2-data').default> | undefined;
const loadDecoder = () => (decoderPromise ??= import('nexrad-level-2-data').then((m) => m.default));

export interface VolumeRequest {
  id: number;
  url: string;
  minDbz: number;
  /** Keep gates whose ground position is within radiusM of (east, north) from the radar. */
  center: { east: number; north: number };
  radiusM: number;
  /** Lowest reflectivity values are dropped first when over this many points. */
  maxPoints: number;
}

export interface VolumeResult {
  ok: true;
  id: number;
  site: string;
  /** From the volume's own header when present (Message 31). */
  lat: number | null;
  lon: number | null;
  elevationM: number | null;
  volumeTime: string;
  positions: Float32Array;
  dbz: Uint8Array;
  count: number;
  /** dBZ floor actually kept (raised above minDbz when over the point budget). */
  keptMinDbz: number;
  timings: { fetchMs: number; decodeMs: number; pointsMs: number };
}

export interface VolumeError {
  ok: false;
  id: number;
  error: string;
}

async function gunzipIfNeeded(buf: Uint8Array): Promise<Uint8Array> {
  if (buf[0] !== 0x1f || buf[1] !== 0x8b) return buf;
  const stream = new Blob([buf as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Growable xyz + dBZ arrays. */
class Points {
  pos = new Float32Array(3 * 65536);
  val = new Uint8Array(65536);
  n = 0;
  push(x: number, y: number, z: number, v: number) {
    if (this.n === this.val.length) {
      const pos = new Float32Array(this.pos.length * 2);
      pos.set(this.pos);
      const val = new Uint8Array(this.val.length * 2);
      val.set(this.val);
      this.pos = pos;
      this.val = val;
    }
    const i = this.n++;
    this.pos[3 * i] = x;
    this.pos[3 * i + 1] = y;
    this.pos[3 * i + 2] = z;
    this.val[i] = v;
  }
}

self.onmessage = async (e: MessageEvent<VolumeRequest>) => {
  const { id, url, minDbz, center, radiusM, maxPoints } = e.data;
  const post = (m: VolumeResult | VolumeError, transfer: Transferable[] = []) =>
    (self as unknown as Worker).postMessage(m, transfer);
  try {
    const Level2Radar = await loadDecoder();
    const t0 = performance.now();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`radar file HTTP ${res.status}`);
    const raw = await gunzipIfNeeded(new Uint8Array(await res.arrayBuffer()));
    const t1 = performance.now();
    const radar = new Level2Radar(raw, { logger: false });
    const t2 = performance.now();

    const pts = new Points();
    const r2 = radiusM * radiusM;
    let lat: number | null = null;
    let lon: number | null = null;
    let elevationM: number | null = null;
    // Some VCPs repeat low tilts (SAILS/MESO-SAILS); keep the first cut at each angle.
    const seenAngles = new Set<number>();
    for (const idx of radar.listElevations()) {
      radar.setElevation(idx);
      let radials;
      try {
        radials = radar.getHighresReflectivity();
      } catch {
        continue; // Doppler-only cut
      }
      const head = radar.getHeader(0) as {
        elevation_angle: number;
        volume?: { latitude?: number; longitude?: number; elevation?: number };
      };
      if (lat === null && head.volume?.latitude) {
        lat = head.volume.latitude;
        lon = head.volume.longitude ?? null;
        elevationM = head.volume.elevation ?? null;
      }
      const angle = head.elevation_angle;
      const angleKey = Math.round(angle * 10);
      if (seenAngles.has(angleKey)) continue;
      seenAngles.add(angleKey);
      const az = radar.getAzimuth();
      const r0 = radials[0];
      if (!r0) continue;
      // Gate geometry depends only on range at a given tilt: precompute it once per tilt.
      const gates = Math.max(...radials.map((r) => r.gate_count));
      const ground = new Float64Array(gates);
      const up = new Float64Array(gates);
      for (let g = 0; g < gates; g++) {
        const rangeM = (r0.first_gate + g * r0.gate_size) * 1000;
        ground[g] = groundRangeM(rangeM, angle);
        // Height above the curved earth, minus the earth's drop below the radar's flat
        // east/north/up frame, so points land over the right ground far from the radar.
        up[g] = beamHeightM(rangeM, angle) - (ground[g]! * ground[g]!) / (2 * EARTH_RADIUS_M);
      }
      for (let i = 0; i < radials.length; i++) {
        const r = radials[i]!;
        const a = (az[i]! * Math.PI) / 180;
        const sa = Math.sin(a);
        const ca = Math.cos(a);
        const md = r.moment_data;
        for (let g = 0; g < r.gate_count; g++) {
          const v = md[g];
          if (v == null || v < minDbz) continue;
          const x = ground[g]! * sa;
          const y = ground[g]! * ca;
          const dx = x - center.east;
          const dy = y - center.north;
          if (dx * dx + dy * dy > r2) continue;
          pts.push(x, y, up[g]!, encodeDbz(v));
        }
      }
    }

    // Over the budget: drop the weakest echoes first (up to 30 dBZ), then thin evenly.
    const plan = budgetPlan(pts.val, pts.n, maxPoints, encodeDbz(minDbz));
    const cut = plan.cut;
    let positions: Float32Array;
    let dbz: Uint8Array;
    if (cut === encodeDbz(minDbz) && plan.step === 1) {
      positions = pts.pos.slice(0, pts.n * 3);
      dbz = pts.val.slice(0, pts.n);
    } else {
      const keep = new Uint8Array(pts.n);
      let k = 0;
      for (let i = 0; i < pts.n; i++)
        if (pts.val[i]! >= cut && keepPoint(i, plan.step)) {
          keep[i] = 1;
          k++;
        }
      positions = new Float32Array(k * 3);
      dbz = new Uint8Array(k);
      let j = 0;
      for (let i = 0; i < pts.n; i++) {
        if (!keep[i]) continue;
        positions[3 * j] = pts.pos[3 * i]!;
        positions[3 * j + 1] = pts.pos[3 * i + 1]!;
        positions[3 * j + 2] = pts.pos[3 * i + 2]!;
        dbz[j++] = pts.val[i]!;
      }
    }
    const t3 = performance.now();
    const h = radar.header;
    post(
      {
        ok: true,
        id,
        site: h.ICAO ?? '',
        lat,
        lon,
        elevationM,
        volumeTime: new Date(
          (h.modified_julian_date - 1) * 86_400_000 + h.milliseconds,
        ).toISOString(),
        positions,
        dbz,
        count: dbz.length,
        keptMinDbz: decodeDbz(cut),
        timings: {
          fetchMs: Math.round(t1 - t0),
          decodeMs: Math.round(t2 - t1),
          pointsMs: Math.round(t3 - t2),
        },
      },
      [positions.buffer, dbz.buffer],
    );
  } catch (err) {
    post({ ok: false, id, error: String((err as Error)?.message ?? err) });
  }
};
