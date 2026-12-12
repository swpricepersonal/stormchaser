import { create } from 'zustand';
import type { Tooltip } from '../layers/vector/geojsonLayer';

interface HoverState {
  items: Tooltip[];
  x: number;
  y: number;
  set(items: Tooltip[], x: number, y: number): void;
}

export const useHover = create<HoverState>((set) => ({
  items: [],
  x: 0,
  y: 0,
  set: (items, x, y) => set({ items, x, y }),
}));
