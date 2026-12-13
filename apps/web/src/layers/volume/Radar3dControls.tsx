import { ALT_RANGE_KM, DBZ_RANGE, useRadar3d } from '../../radar/radar3dStore';

/** Threshold and altitude-slice sliders under the 3D radar layer row. */
export function Radar3dControls() {
  const { minDbz, minAltKm, maxAltKm, info } = useRadar3d();
  const s = useRadar3d.getState();
  return (
    <div className="r3d-controls">
      <label>
        <span>Min</span>
        <input
          type="range"
          min={DBZ_RANGE[0]}
          max={DBZ_RANGE[1]}
          step={5}
          value={minDbz}
          aria-label="Minimum reflectivity, dBZ"
          onChange={(e) => s.set({ minDbz: Number(e.target.value) })}
        />
        <span className="mono">{minDbz} dBZ</span>
      </label>
      <label>
        <span>Floor</span>
        <input
          type="range"
          min={ALT_RANGE_KM[0]}
          max={ALT_RANGE_KM[1]}
          step={0.5}
          value={minAltKm}
          aria-label="Lowest altitude shown, km"
          onChange={(e) => s.set({ minAltKm: Math.min(Number(e.target.value), maxAltKm - 0.5) })}
        />
        <span className="mono">{minAltKm} km</span>
      </label>
      <label>
        <span>Ceiling</span>
        <input
          type="range"
          min={ALT_RANGE_KM[0]}
          max={ALT_RANGE_KM[1]}
          step={0.5}
          value={maxAltKm}
          aria-label="Highest altitude shown, km"
          onChange={(e) => s.set({ maxAltKm: Math.max(Number(e.target.value), minAltKm + 0.5) })}
        />
        <span className="mono">{maxAltKm} km</span>
      </label>
      <div className="r3d-foot">
        <button className="r3d-tilt" onClick={() => s.tilt()} disabled={!info}>
          Tilt to 3D view
        </button>
        {info && info.keptMinDbz > minDbz && (
          <span
            className="mono r3d-note"
            title="Weakest echoes dropped to stay within the point budget"
          >
            ≥ {info.keptMinDbz} dBZ kept
          </span>
        )}
      </div>
    </div>
  );
}
