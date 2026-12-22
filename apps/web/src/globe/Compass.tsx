import { deviceInfo } from '../perf/tier';
import { useTour } from '../tour/tourStore';
import { useNorth } from './northLock';
import './Compass.css';

/** Touch screens: shows where north is, and locks or unlocks turning the map. */
export function Compass() {
  const { locked, heading, setLocked } = useNorth();
  const touring = useTour((s) => s.active);
  if (!deviceInfo().coarse || touring) return null;
  return (
    <button
      type="button"
      className={`compass${locked ? ' locked' : ''}`}
      aria-label="Keep north up"
      aria-pressed={locked}
      title={locked ? 'North stays up. Tap to allow turning the map' : 'Tap to turn north back up'}
      onClick={() => setLocked(!locked)}
    >
      <svg viewBox="0 0 24 24" aria-hidden style={{ transform: `rotate(${-heading}deg)` }}>
        <path className="needle-n" d="M12 2 16 12H8Z" />
        <path className="needle-s" d="M12 22 8 12h8Z" />
      </svg>
      <span className="compass-n" aria-hidden>
        {locked ? 'N' : 'Free'}
      </span>
    </button>
  );
}
