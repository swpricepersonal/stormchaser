import { create } from 'zustand';
import type { StationMeta } from '../stations/api';

/** A pinned panel. Each kind stores what it needs to rebuild itself after a reload. */
export type Tile =
  | { kind: 'event'; id: string; title: string }
  | { kind: 'cell'; id: string; eventId: string; title: string }
  | { kind: 'station'; id: string; station: StationMeta; title: string }
  | { kind: 'webcam'; id: string; lat: number; lon: number; title: string };

export const MAX_TILES = 12;
const KEY = 'stormchaser.wall.v1';

export const tileKey = (t: Tile) =>
  `${t.kind}:${t.kind === 'station' ? `${t.station.network}/${t.id}` : t.id}`;

interface WallState {
  open: boolean;
  tiles: Tile[];
  toggle(open?: boolean): void;
  pin(tile: Tile): void;
  unpin(key: string): void;
  move(key: string, dir: -1 | 1): void;
  isPinned(key: string): boolean;
}

function load(): Tile[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? (raw as Tile[]).slice(0, MAX_TILES) : [];
  } catch {
    return [];
  }
}

export const useWall = create<WallState>((set, get) => ({
  open: false,
  tiles: typeof localStorage === 'undefined' ? [] : load(),
  toggle: (open) => set((s) => ({ open: open ?? !s.open })),
  pin: (tile) =>
    set((s) => {
      if (s.tiles.some((t) => tileKey(t) === tileKey(tile))) return s;
      return { tiles: [...s.tiles, tile].slice(-MAX_TILES) };
    }),
  unpin: (key) => set((s) => ({ tiles: s.tiles.filter((t) => tileKey(t) !== key) })),
  move: (key, dir) =>
    set((s) => {
      const i = s.tiles.findIndex((t) => tileKey(t) === key);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= s.tiles.length) return s;
      const tiles = [...s.tiles];
      [tiles[i], tiles[j]] = [tiles[j]!, tiles[i]!];
      return { tiles };
    }),
  isPinned: (key) => get().tiles.some((t) => tileKey(t) === key),
}));

if (typeof localStorage !== 'undefined') {
  useWall.subscribe(
    (s, p) => s.tiles !== p.tiles && localStorage.setItem(KEY, JSON.stringify(s.tiles)),
  );
}
