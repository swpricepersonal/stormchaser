import { create } from 'zustand';

interface UiState {
  railOpen: boolean;
  drawerOpen: boolean;
  toggleRail(): void;
  toggleDrawer(): void;
}

const wide = typeof window !== 'undefined' && window.matchMedia('(min-width: 721px)').matches;

export const useUi = create<UiState>((set) => ({
  railOpen: wide,
  drawerOpen: wide,
  toggleRail: () => set((s) => ({ railOpen: !s.railOpen })),
  toggleDrawer: () => set((s) => ({ drawerOpen: !s.drawerOpen })),
}));
