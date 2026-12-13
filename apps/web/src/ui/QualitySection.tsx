import { useQuality, type QualityPref } from '../perf/tier';

const OPTIONS: { id: QualityPref; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
];
const NAME = { low: 'Low', medium: 'Medium', high: 'High' } as const;

/** Display quality (perf/tier.ts): Auto or a fixed tier. */
export function QualitySection() {
  const pref = useQuality((s) => s.pref);
  const autoTier = useQuality((s) => s.autoTier);
  return (
    <div className="quality">
      <div className="seg" role="radiogroup" aria-label="Display quality">
        {OPTIONS.map((o) => (
          <button
            key={o.id}
            role="radio"
            aria-checked={pref === o.id}
            className={`seg-btn${pref === o.id ? ' on' : ''}`}
            onClick={() => useQuality.getState().setPref(o.id)}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="quality-note">
        {pref === 'auto'
          ? `This device: ${NAME[autoTier]}.`
          : `Fixed at ${NAME[pref]} (this device would get ${NAME[autoTier]}).`}{' '}
        Sets resolution, wind particles, 3D radar points and satellite preloading.
      </p>
    </div>
  );
}
