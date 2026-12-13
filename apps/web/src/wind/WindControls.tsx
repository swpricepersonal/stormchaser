import { WIND_LEVELS, useWind } from './windStore';

/** Height picker under the wind layer row. */
export function WindControls() {
  const level = useWind((s) => s.level);
  const info = useWind((s) => s.info);
  return (
    <div className="r3d-controls wind-controls">
      <div className="wind-levels" role="radiogroup" aria-label="Wind height">
        {WIND_LEVELS.map((l) => (
          <button
            key={l.id}
            role="radio"
            aria-checked={level === l.id}
            className={`wind-level${level === l.id ? ' on' : ''}`}
            onClick={() => useWind.getState().setLevel(l.id)}
          >
            {l.label}
          </button>
        ))}
      </div>
      {info && (
        <span className="r3d-note wind-note">
          GFS {info.cycle.slice(11, 13)}Z +{info.forecastHour} h · max{' '}
          {Math.round(info.maxSpeed * 1.944)} kt
        </span>
      )}
    </div>
  );
}
