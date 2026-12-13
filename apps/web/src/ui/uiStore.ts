import { useSyncExternalStore } from 'react';
import { create } from 'zustand';

/** Phone layout: the drawer is a bottom sheet and the rail a drop-down (CSS max-width 720px). */
export const NARROW_QUERY = '(max-width: 720px)';
export const isNarrow = () =>
  typeof window !== 'undefined' && window.matchMedia(NARROW_QUERY).matches;

/** Re-renders when the phone layout switches on or off (rotation, resizing). */
export function useNarrow(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(NARROW_QUERY);
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    isNarrow,
    () => false,
  );
}

interface UiState {
  railOpen: boolean;
  drawerOpen: boolean;
  /** Phone only: the open sheet fills the screen instead of half of it. */
  sheetFull: boolean;
  /** The top bar's case library menu. */
  caseMenuOpen: boolean;
  setCaseMenu(open: boolean): void;
  toggleRail(): void;
  toggleDrawer(): void;
  setRail(open: boolean): void;
  /** Phone sheet position: closed (peek), half, or full. */
  setSheet(s: 'peek' | 'half' | 'full'): void;
}

const wide = typeof window !== 'undefined' && !isNarrow();

export const useUi = create<UiState>((set, get) => ({
  railOpen: wide,
  drawerOpen: wide,
  sheetFull: false,
  caseMenuOpen: false,
  setCaseMenu: (open) => set({ caseMenuOpen: open }),
  // On a phone the rail and the sheet cover each other: opening one closes the other.
  toggleRail: () => get().setRail(!get().railOpen),
  setRail: (open) =>
    set((s) => ({
      railOpen: open,
      drawerOpen: open && isNarrow() ? false : s.drawerOpen,
      sheetFull: open && isNarrow() ? false : s.sheetFull,
    })),
  toggleDrawer: () => get().setSheet(get().drawerOpen ? 'peek' : 'half'),
  setSheet: (sheet) =>
    set((s) => ({
      drawerOpen: sheet !== 'peek',
      sheetFull: sheet === 'full',
      railOpen: sheet !== 'peek' && isNarrow() ? false : s.railOpen,
    })),
}));
