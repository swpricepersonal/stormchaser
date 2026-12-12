/// <reference lib="webworker" />
/**
 * Decodes a NEXRAD Level II volume off the main thread and turns reflectivity gates into a
 * compact 3D point set (east/north/up metres + dBZ) for volumetric rendering.
 *
 * Spike 0.5: measures fetch / gunzip / decode / voxelize times and output sizes.
 */
import { gateToENU } from './geometry';

// nexrad-level-2-data initialises its bzip2 wasm with a top-level await. A static import would
// keep this module "evaluating" while the event loop runs, and a message posted right after
// `new Worker()` is then dispatched before `onmessage` exists and silently dropped. So the
// handler is attached first and the decoder is loaded lazily (once).
let decoderPromise: Promise<typeof import('nexrad-level-2-data').default> | undefined;
const loadDecoder = () => (decoderPromise ??= import('nexrad-level-2-data').then((m) => m.default));

export interface DecodeRequest {
  url: string;
  /** Only gates at or above this reflectivity become points. */
  minDbz?: number;
  /** Keep every Nth gate along each radial (1 = all). */
  gateStride?: number;
}

export interface DecodeResult {
  ok: true;
  site: string;
  volumeTime: string;
  vcp: number | undefined;
  elevations: { index: number; angle: number; radials: number; gates: number }[];
  /** Lowest-tilt reflectivity as a polar grid for a quick PPI preview. */
  ppi: {
    azimuths: Float32Array;
    firstGateM: number;
    gateSizeM: number;
    gates: number;
    dbz: Float32Array;
  };
  points: { positions: Float32Array; dbz: Uint8Array; count: number };
  timings: {
    fetchMs: number;
    gunzipMs: number;
    decodeMs: number;
    voxelMs: number;
    totalMs: number;
  };
  bytes: { download: number; raw: number; points: number };
}

async function gunzipIfNeeded(buf: Uint8Array): Promise<Uint8Array> {
  if (buf[0] !== 0x1f || buf[1] !== 0x8b) return buf;
  const stream = new Blob([buf as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const progress = (stage: string) =>
  (self as unknown as Worker).postMessage({
    ok: 'progress',
    stage,
    t: Math.round(performance.now()),
  });

self.onmessage = async (e: MessageEvent<DecodeRequest>) => {
  const { url, minDbz = 20, gateStride = 1 } = e.data;
  try {
    progress('start');
    const Level2Radar = await loadDecoder(); // excluded from timings (one-time wasm init)
    const t0 = performance.now();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const download = new Uint8Array(await res.arrayBuffer());
    const t1 = performance.now();
    progress('fetched');
    const raw = await gunzipIfNeeded(download);
    const t2 = performance.now();
    progress('gunzipped');
    const radar = new Level2Radar(raw, { logger: false });
    const t3 = performance.now();
    progress('decoded');

    const elevationIdx = radar.listElevations();
    const elevations: DecodeResult['elevations'] = [];
    const pos: number[] = [];
    const vals: number[] = [];
    let ppi: DecodeResult['ppi'] | undefined;

    for (const idx of elevationIdx) {
      radar.setElevation(idx);
      let radials;
      try {
        radials = radar.getHighresReflectivity();
      } catch {
        continue; // velocity-only (Doppler) cut: no reflectivity at this elevation
      }
      const az = radar.getAzimuth();
      const angle = radar.getHeader(0).elevation_angle;
      const gates = radials[0]?.gate_count ?? 0;
      elevations.push({ index: idx, angle, radials: radials.length, gates });

      if (!ppi && radials[0]) {
        const r0 = radials[0];
        const dbz = new Float32Array(radials.length * r0.gate_count).fill(NaN);
        radials.forEach((r, i) => {
          for (let g = 0; g < Math.min(r.gate_count, r0.gate_count); g++) {
            const v = r.moment_data[g];
            if (v != null) dbz[i * r0.gate_count + g] = v;
          }
        });
        ppi = {
          azimuths: Float32Array.from(az),
          firstGateM: r0.first_gate * 1000,
          gateSizeM: r0.gate_size * 1000,
          gates: r0.gate_count,
          dbz,
        };
      }

      radials.forEach((r, i) => {
        const a = az[i]!;
        for (let g = 0; g < r.gate_count; g += gateStride) {
          const v = r.moment_data[g];
          if (v == null || v < minDbz) continue;
          const rangeM = (r.first_gate + g * r.gate_size) * 1000;
          const [x, y, z] = gateToENU(rangeM, a, angle);
          pos.push(x, y, z);
          vals.push(Math.min(255, Math.max(0, Math.round((v + 32) * 2)))); // 0.5 dBZ steps, offset -32
        }
      });
    }
    const t4 = performance.now();

    const positions = new Float32Array(pos);
    const dbz = Uint8Array.from(vals);
    const h = radar.header;
    const volumeTime = new Date(
      (h.modified_julian_date - 1) * 86_400_000 + h.milliseconds,
    ).toISOString();

    const result: DecodeResult = {
      ok: true,
      site: h.ICAO ?? '?',
      volumeTime,
      vcp: radar.vcp?.record?.pattern_number,
      elevations,
      ppi: ppi!,
      points: { positions, dbz, count: dbz.length },
      timings: {
        fetchMs: Math.round(t1 - t0),
        gunzipMs: Math.round(t2 - t1),
        decodeMs: Math.round(t3 - t2),
        voxelMs: Math.round(t4 - t3),
        totalMs: Math.round(t4 - t0),
      },
      bytes: {
        download: download.byteLength,
        raw: raw.byteLength,
        points: positions.byteLength + dbz.byteLength,
      },
    };
    (self as unknown as Worker).postMessage(result, [
      positions.buffer,
      dbz.buffer,
      ppi!.dbz.buffer,
      ppi!.azimuths.buffer,
    ]);
  } catch (err) {
    (self as unknown as Worker).postMessage({
      ok: false,
      error: String((err as Error)?.stack ?? err),
    });
  }
};
