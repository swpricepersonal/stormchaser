import { create } from 'zustand';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'stormchaser.install.dismissed';

interface PwaState {
  /** A new version is installed and waiting; reloading switches to it. */
  updateReady: boolean;
  /** Chrome/Edge/Android: the browser's install prompt, kept until the user acts on it. */
  installEvent: BeforeInstallPromptEvent | null;
  /** iPhone/iPad Safari has no prompt: show how to add to the Home Screen instead. */
  iosHint: boolean;
  dismissed: boolean;
  install(): Promise<void>;
  dismiss(): void;
  applyUpdate(): void;
}

let waiting: ServiceWorker | null = null;

export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches ||
  (navigator as unknown as { standalone?: boolean }).standalone === true;

export const isIosSafari = (ua: string) =>
  /iphone|ipad|ipod/i.test(ua) && /safari/i.test(ua) && !/crios|fxios|edgios/i.test(ua);

export const usePwa = create<PwaState>((set, get) => ({
  updateReady: false,
  installEvent: null,
  iosHint: false,
  dismissed: typeof localStorage !== 'undefined' && localStorage.getItem(DISMISS_KEY) === '1',
  install: async () => {
    const e = get().installEvent;
    if (!e) return;
    await e.prompt();
    await e.userChoice;
    set({ installEvent: null });
  },
  dismiss: () => {
    localStorage.setItem(DISMISS_KEY, '1');
    set({ dismissed: true, iosHint: false, installEvent: null });
  },
  applyUpdate: () => {
    if (!waiting) return window.location.reload();
    navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), {
      once: true,
    });
    waiting.postMessage('skipWaiting');
  },
}));

/** Registers the service worker (production builds only) and wires install/update events. */
export function setupPwa() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // show our own button instead of the browser's mini-infobar
    usePwa.setState({ installEvent: e as BeforeInstallPromptEvent });
  });
  window.addEventListener('appinstalled', () => usePwa.setState({ installEvent: null }));
  if (!isStandalone() && isIosSafari(navigator.userAgent)) usePwa.setState({ iosHint: true });

  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        const watch = (w: ServiceWorker | null) => {
          if (!w) return;
          w.addEventListener('statechange', () => {
            // "installed" with an existing controller = an update, not the first install.
            if (w.state === 'installed' && navigator.serviceWorker.controller) {
              waiting = w;
              usePwa.setState({ updateReady: true });
            }
          });
        };
        if (reg.waiting && navigator.serviceWorker.controller) {
          waiting = reg.waiting;
          usePwa.setState({ updateReady: true });
        }
        reg.addEventListener('updatefound', () => watch(reg.installing));
        // Files loaded before the worker controlled this page never went through it: hand them
        // over so the app shell (including the Cesium parts in use) also works offline.
        void navigator.serviceWorker.ready.then((r) => {
          const urls = performance
            .getEntriesByType('resource')
            .map((e) => e.name)
            .filter((u) => u.startsWith(window.location.origin));
          r.active?.postMessage({ type: 'warm', urls });
        });
        // Long-lived tabs (and installed apps) check for a new version hourly.
        setInterval(() => void reg.update(), 60 * 60_000);
      })
      .catch(() => {});
  });
}
