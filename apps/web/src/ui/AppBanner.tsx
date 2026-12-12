import { usePwa } from '../pwa/pwaStore';
import './AppBanner.css';

/** One small banner: "new version" beats "install". */
export function AppBanner() {
  const { updateReady, installEvent, iosHint, dismissed, install, dismiss, applyUpdate } = usePwa();
  if (updateReady) {
    return (
      <div className="app-banner panel" role="status">
        <span>A new version of Stormchaser is ready.</span>
        <button className="ab-primary" onClick={applyUpdate}>
          Reload
        </button>
      </div>
    );
  }
  if (dismissed || (!installEvent && !iosHint)) return null;
  return (
    <div className="app-banner panel" role="status">
      {installEvent ? (
        <>
          <span>Install Stormchaser as an app.</span>
          <button className="ab-primary" onClick={() => void install()}>
            Install
          </button>
        </>
      ) : (
        <span>
          Add to your Home Screen: tap <b>Share</b>, then <b>Add to Home Screen</b>.
        </span>
      )}
      <button className="ab-close" aria-label="Dismiss" onClick={dismiss}>
        ✕
      </button>
    </div>
  );
}
