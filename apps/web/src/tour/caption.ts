import type { StormEvent } from '../storms/types';

export interface Caption {
  title: string;
  date: string;
  place: string;
  /** The most notable facts first, at most four. */
  facts: string[];
}

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** Lower-third text for a storm: what makes it notable, in a few short facts. */
export function captionFor(e: StormEvent): Caption {
  const [title, date = ''] = e.name.split(' · ');
  const s = e.stats ?? {};
  const facts: string[] = [];
  if (s.tornado_reports) facts.push(plural(s.tornado_reports, 'tornado report'));
  if (s.tornado_warnings) facts.push(plural(s.tornado_warnings, 'tornado warning'));
  if (s.rotating_cells) facts.push(`${plural(s.rotating_cells, 'rotating storm')}`);
  if (s.max_hail_in && s.max_hail_in >= 1) facts.push(`hail to ${s.max_hail_in.toFixed(2)}″`);
  if (s.max_flash_rate && s.max_flash_rate >= 10)
    facts.push(`${Math.round(s.max_flash_rate)} flashes/min`);
  if (s.warnings && !s.tornado_warnings) facts.push(plural(s.warnings, 'warning'));
  if (facts.length < 4 && s.cells) facts.push(plural(s.cells, 'storm cell'));
  return {
    title: title ?? e.name,
    date,
    place: e.states?.length ? e.states.join(' · ') : (e.region ?? ''),
    facts: facts.slice(0, 4),
  };
}
