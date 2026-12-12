import { create } from 'zustand';
import type { LayerStatus } from './types';

export interface LayerUserState {
  on: boolean;
  opacity: number;
}

interface LayerStore {
  user: Record<string, LayerUserState>;
  status: Record<string, LayerStatus>;
  init(
    defaults: Record<string, LayerUserState>,
    exclusive: Record<string, string | undefined>,
  ): void;
  toggle(id: string): void;
  setOpacity(id: string, opacity: number): void;
  report(id: string, s: LayerStatus): void;
}

const STORAGE_KEY = 'stormchaser.layers.v1';
let exclusiveOf: Record<string, string | undefined> = {};

function persist(user: Record<string, LayerUserState>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
  } catch {
    /* private mode or quota: settings just won't persist */
  }
}

export const useLayers = create<LayerStore>((set, get) => ({
  user: {},
  status: {},
  init: (defaults, exclusive) => {
    exclusiveOf = exclusive;
    let saved: Record<string, LayerUserState>;
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    } catch {
      saved = {};
    }
    const user: Record<string, LayerUserState> = {};
    for (const [id, d] of Object.entries(defaults)) user[id] = { ...d, ...saved[id] };
    set({ user });
  },
  toggle: (id) => {
    const user = { ...get().user };
    const cur = user[id];
    if (!cur) return;
    const turningOn = !cur.on;
    user[id] = { ...cur, on: turningOn };
    const group = exclusiveOf[id];
    if (turningOn && group) {
      for (const other of Object.keys(user)) {
        if (other !== id && exclusiveOf[other] === group)
          user[other] = { ...user[other]!, on: false };
      }
    }
    persist(user);
    set({ user });
  },
  setOpacity: (id, opacity) => {
    const user = { ...get().user, [id]: { ...get().user[id]!, opacity } };
    persist(user);
    set({ user });
  },
  report: (id, s) => {
    // Layers report on every clock tick during playback; only store real changes.
    const cur = get().status[id];
    if (cur && cur.state === s.state && cur.message === s.message && cur.markers === s.markers)
      return;
    set((st) => ({ status: { ...st.status, [id]: s } }));
  },
}));
