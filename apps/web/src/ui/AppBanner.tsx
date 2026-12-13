import { useEffect, useState } from 'react';
import { usePwa } from '../pwa/pwaStore';
import './AppBanner.css';

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** One small banner: "offline" beats "new version" beats "install". */
export function AppBanner() {
  const { updateReady, installEvent, iosHint, dismissed, install, dismiss, applyUpdate } = usePwa();
  const online = useOnline();
  if (!online) {
    return (
      <div className="app-banner panel" role="status">
        <span>You’re offline. Showing what was already loaded; it updates when you reconnect.</span>
      </div>
    );
  }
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
