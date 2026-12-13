import { create } from 'zustand';

export type WindLevel = 'sfc' | '850' | '500' | '250';

export const WIND_LEVELS: { id: WindLevel; label: string; heightM: number }[] = [
  { id: 'sfc', label: 'Surface', heightM: 1500 },
  { id: '850', label: '850 hPa', heightM: 2500 },
  { id: '500', label: '500 hPa', heightM: 6000 },
  { id: '250', label: 'Jet 250', heightM: 11000 },
];

export interface WindInfo {
  cycle: string;
  forecastHour: number;
  validTime: string;
  maxSpeed: number;
}

export const useWind = create<{
  level: WindLevel;
  info: WindInfo | null;
  setLevel(l: WindLevel): void;
}>((set) => ({
  level: 'sfc',
  info: null,
  setLevel: (level) => set({ level }),
}));
