import catalog from '../../../../data/cases.json';
import { parseTime } from './timeUtils';

export interface StormCase {
  id: string;
  name: string;
  kind: 'convective' | 'tropical';
  start: number;
  end: number;
  peak: number;
  states: string[];
  radars: string[];
  bbox: [number, number, number, number];
  satellite: string;
  why: string;
}

export const CASES: StormCase[] = catalog.cases.map((c) => ({
  ...c,
  kind: c.kind as StormCase['kind'],
  start: parseTime(c.start),
  end: parseTime(c.end),
  peak: parseTime(c.peak),
  bbox: c.bbox as StormCase['bbox'],
}));

export const caseById = (id: string | null | undefined) => CASES.find((c) => c.id === id);
