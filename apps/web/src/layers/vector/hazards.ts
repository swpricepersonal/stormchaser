import { HOUR, hhmmZ, isoDate, isoMinutes, MINUTE, parseTime } from '../../time/timeUtils';
import type { LayerDef, TimeMarker } from '../types';
import {
  geoRings,
  getJson,
  liveBucket,
  VectorLayer,
  type VectorItem,
  type VectorSource,
} from './geojsonLayer';

/**
 * NWS/SPC hazard layers, all from the Iowa Environmental Mesonet (IEM), which serves both
 * history and near-real-time data with CORS. Using one source for live and replay means the
 * live scrubber can show the last 6 h of warnings too (api.weather.gov only has active ones).
 */
const IEM = 'https://mesonet.agron.iastate.edu';
type FC<P> = {
  features: { geometry: { type: string; coordinates: unknown } | null; properties: P }[];
};

export const HAZARD_COLORS = {
  TO: '#ff2a2a',
  SV: '#ffa500',
  FF: '#00ff7f',
  EW: '#ff8c00',
  emergency: '#ff3bd4',
  torWatch: '#ffff00',
  svrWatch: '#db7093',
  md: '#4aa3ff',
  tornado: '#ff2a2a',
  hail: '#33d17a',
  wind: '#3d8bff',
} as const;

const PHENOMENA: Record<string, string> = {
  TO: 'Tornado Warning',
  SV: 'Severe Thunderstorm Warning',
  FF: 'Flash Flood Warning',
  EW: 'Extreme Wind Warning',
};

const span = (a: number, b: number) => `${hhmmZ(a)} – ${hhmmZ(b)}`;
const titleCase = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

// ---------------------------------------------------------------- warnings

/** One polygon version of a warning (the original or a later update), from /api/1/vtec/sbw_interval. */
interface SbwIntervalProps {
  phenomena: string;
  significance: string;
  status: string;
  wfo: string;
  eventid: number;
  year: number;
  utc_issue: string;
  utc_expire: string;
  utc_polygon_begin: string;
  utc_polygon_end: string;
  locations: string;
  product_id: string;
}

/** Tags at issuance, from /geojson/sbw.geojson (which has only the original polygons). */
interface SbwTagProps {
  phenomena: string;
  wfo: string;
  eventid: number;
  year: number;
  is_emergency: boolean;
  is_pds: boolean;
  tornadotag: string | null;
  damagetag: string | null;
  hailtag: string | null;
  windtag: string | null;
}

const eventKey = (p: { wfo: string; phenomena: string; eventid: number; year: number }) =>
  `${p.wfo}.${p.phenomena}.${p.eventid}.${p.year}`;

export const warningSource: VectorSource = {
  key: (t) => liveBucket(t, 2),
  async fetch(t, signal) {
    const [a, b] = [isoMinutes(t.range[0]), isoMinutes(t.range[1])];
    // No `ph` filter: the API accepts at most two phenomena, so filter here instead.
    const [polys, tagged] = await Promise.all([
      getJson<FC<SbwIntervalProps>>(
        `${IEM}/api/1/vtec/sbw_interval.geojson?begints=${a}&endts=${b}&only_new=false`,
        signal,
      ),
      getJson<FC<SbwTagProps>>(`${IEM}/geojson/sbw.geojson?sts=${a}&ets=${b}`, signal).catch(
        () => ({
          features: [],
        }),
      ),
    ]);
    const tags = new Map(tagged.features.map((f) => [eventKey(f.properties), f.properties]));
    const items: VectorItem[] = [];
    const markers: TimeMarker[] = [];
    polys.features.forEach((f, i) => {
      const p = f.properties;
      if (p.significance !== 'W' || !PHENOMENA[p.phenomena]) return;
      const start = parseTime(p.utc_polygon_begin);
      const end = parseTime(p.utc_polygon_end);
      if (!(end > start)) return;
      const tg = tags.get(eventKey(p));
      const emergency = !!(tg?.is_emergency || tg?.is_pds);
      const color = emergency ? HAZARD_COLORS.emergency : HAZARD_COLORS[p.phenomena as 'TO'];
      const kind = PHENOMENA[p.phenomena]!;
      const tagLines = [
        tg?.is_emergency && `${p.phenomena === 'TO' ? 'TORNADO' : 'FLASH FLOOD'} EMERGENCY`,
        tg?.is_pds && 'PARTICULARLY DANGEROUS SITUATION',
        tg?.tornadotag && `Tornado: ${tg.tornadotag}`,
        tg?.damagetag && `Damage threat: ${tg.damagetag}`,
        tg?.hailtag && `Hail: ${tg.hailtag} in`,
        tg?.windtag && `Wind: ${tg.windtag} mph`,
      ].filter(Boolean) as string[];
      items.push({
        id: `w-${i}-${eventKey(p)}`,
        polygons: geoRings(f.geometry),
        start,
        end,
        color,
        fillAlpha: p.phenomena === 'TO' || emergency ? 0.28 : 0.16,
        outlineWidth: p.phenomena === 'TO' ? 3 : 2,
        tooltip: {
          title: `${kind}${p.status === 'NEW' ? '' : ' (updated)'}`,
          color,
          lines: [
            `NWS ${p.wfo} #${p.eventid} · ${span(parseTime(p.utc_issue), parseTime(p.utc_expire))}`,
            p.locations.replace(/ \[\w\w\]/g, '').slice(0, 120),
            ...tagLines,
          ],
        },
      });
      if (p.status === 'NEW' && (p.phenomena === 'TO' || p.phenomena === 'SV'))
        markers.push({
          t: start,
          kind: p.phenomena === 'TO' ? 'tornado-warning' : 'severe-warning',
        });
    });
    return { items, markers };
  },
  summarize(visible) {
    const tor = visible.filter((v) => v.tooltip.title.startsWith('Tornado')).length;
    return visible.length
      ? `${visible.length} active${tor ? ` · ${tor} tornado` : ''}`
      : 'none active';
  },
};

// ---------------------------------------------------------------- storm reports

interface LsrProps {
  typetext: string;
  magnitude: string | null;
  unit: string | null;
  city: string;
  state: string;
  county: string;
  remark: string | null;
  valid: string;
  source: string;
  lon: number;
  lat: number;
}

function reportKind(type: string): 'tornado' | 'hail' | 'wind' | undefined {
  if (type === 'TORNADO' || type === 'WATERSPOUT') return 'tornado';
  if (type === 'HAIL') return 'hail';
  if (/WND|WIND/.test(type) && !/NON-TSTM/.test(type)) return 'wind';
  return undefined;
}

export const reportSource: VectorSource = {
  key: (t) => liveBucket(t, 5),
  async fetch(t, signal) {
    const url = `${IEM}/geojson/lsr.geojson?sts=${isoMinutes(t.range[0])}&ets=${isoMinutes(t.range[1])}`;
    const fc = await getJson<FC<LsrProps>>(url, signal);
    const items: VectorItem[] = [];
    const markers: TimeMarker[] = [];
    fc.features.forEach((f, i) => {
      const p = f.properties;
      const kind = reportKind(p.typetext);
      if (!kind) return;
      const at = parseTime(p.valid);
      const mag = p.magnitude
        ? ` ${p.magnitude}${p.unit === 'INCH' ? ' in' : p.unit === 'MPH' ? ' mph' : p.unit ? ' ' + p.unit.toLowerCase() : ''}`
        : '';
      items.push({
        id: `r-${i}-${p.valid}`,
        point: [p.lon, p.lat],
        // Reports stay on the globe once they've happened, like SPC's daily report map.
        start: at,
        end: at + 24 * HOUR,
        color: HAZARD_COLORS[kind],
        fillAlpha: 1,
        size: kind === 'tornado' ? 11 : 7,
        tooltip: {
          title: `${titleCase(p.typetext)}${mag}`,
          color: HAZARD_COLORS[kind],
          lines: [
            `${hhmmZ(at)} · ${titleCase(p.city)}, ${p.state} (${titleCase(p.county)} Co.)`,
            `Source: ${titleCase(p.source)}`,
            ...(p.remark ? [p.remark.length > 160 ? p.remark.slice(0, 157) + '…' : p.remark] : []),
          ],
        },
      });
      markers.push({ t: at, kind: `${kind}-report` });
    });
    return { items, markers };
  },
  summarize(visible) {
    const n = (k: string) => visible.filter((v) => v.color === HAZARD_COLORS[k as 'hail']).length;
    return visible.length
      ? `${n('tornado')} tor · ${n('hail')} hail · ${n('wind')} wind`
      : 'none yet';
  },
};

// ---------------------------------------------------------------- watches

interface WatchProps {
  num: number;
  type: 'TOR' | 'SVR';
  sel: string;
  utc_issued: string;
  utc_expired: string;
  is_pds?: boolean;
}

/** IEM returns watches valid at one instant, so sample the range hourly and merge by number. */
export const watchSource: VectorSource = {
  key: (t) => liveBucket(t, 5),
  async fetch(t, signal) {
    const samples: number[] = [];
    for (let s = t.range[0]; s < t.range[1]; s += HOUR) samples.push(s);
    samples.push(t.range[1]);
    const results = await Promise.all(
      samples.map((s) =>
        getJson<FC<WatchProps>>(
          `${IEM}/api/1/spc_watch_outline.geojson?valid=${isoMinutes(s)}`,
          signal,
        ),
      ),
    );
    const byNum = new Map<string, VectorItem>();
    for (const fc of results)
      for (const f of fc.features) {
        const p = f.properties;
        const id = `ww-${parseTime(p.utc_issued)}-${p.num}`;
        if (byNum.has(id)) continue;
        const tor = p.type === 'TOR';
        const color = tor ? HAZARD_COLORS.torWatch : HAZARD_COLORS.svrWatch;
        const start = parseTime(p.utc_issued);
        const end = parseTime(p.utc_expired);
        byNum.set(id, {
          id,
          polygons: geoRings(f.geometry),
          start,
          end,
          color,
          fillAlpha: 0.05,
          outlineWidth: 2,
          tooltip: {
            title: `${tor ? 'Tornado' : 'Severe Thunderstorm'} Watch ${p.num}${p.is_pds ? ' (PDS)' : ''}`,
            color,
            lines: [`SPC · ${span(start, end)}`],
          },
        });
      }
    return { items: [...byNum.values()] };
  },
  summarize: (v) => (v.length ? `${v.length} in effect` : 'none in effect'),
};

// ---------------------------------------------------------------- mesoscale discussions

interface McdProps {
  num: number;
  issue: string;
  expire: string;
  concerning: string | null;
  watch_confidence: number | null;
  year: number;
}

export const mdSource: VectorSource = {
  key: (t) => liveBucket(t, 5),
  async fetch(t, signal) {
    const hours = Math.ceil((t.range[1] - t.range[0]) / HOUR) + 3;
    const fc = await getJson<FC<McdProps>>(
      `${IEM}/api/1/nws/spc_mcd.geojson?valid=${isoMinutes(t.range[1])}&hours=${hours}`,
      signal,
    );
    const items = fc.features.map((f): VectorItem => {
      const p = f.properties;
      const start = parseTime(p.issue);
      const end = parseTime(p.expire);
      return {
        id: `md-${p.year}-${p.num}`,
        polygons: geoRings(f.geometry),
        start,
        end,
        color: HAZARD_COLORS.md,
        fillAlpha: 0.06,
        outlineWidth: 2,
        tooltip: {
          title: `Mesoscale Discussion ${p.num}`,
          color: HAZARD_COLORS.md,
          lines: [
            `SPC · ${span(start, end)}`,
            ...(p.concerning ? [`Concerning: ${p.concerning}`] : []),
            ...(p.watch_confidence != null ? [`Watch likelihood: ${p.watch_confidence}%`] : []),
          ],
        },
      };
    });
    return { items };
  },
  summarize: (v) => (v.length ? `${v.length} active` : 'none active'),
};

// ---------------------------------------------------------------- day 1 outlook

const OUTLOOK_COLORS: Record<string, string> = {
  TSTM: '#76c776',
  MRGL: '#3c9a5f',
  SLGT: '#f6f67b',
  ENH: '#e6a243',
  MDT: '#e65a5a',
  HIGH: '#ff66ff',
};
const OUTLOOK_NAMES: Record<string, string> = {
  TSTM: 'General thunderstorms',
  MRGL: 'Marginal risk (1/5)',
  SLGT: 'Slight risk (2/5)',
  ENH: 'Enhanced risk (3/5)',
  MDT: 'Moderate risk (4/5)',
  HIGH: 'High risk (5/5)',
};

/**
 * SPC issues the Day 1 outlook at ~06Z, 13Z, 1630Z, 20Z and 01Z. IEM files them under the
 * convective day (12Z–12Z) with cycles 6/13/16/20/1. Picks the newest cycle issued by time t.
 */
export function outlookCycle(t: number): { day: string; cycle: number; issued: number }[] {
  // Convective day D runs 12Z D to 12Z D+1; its first outlook comes out at ~06Z D.
  const day0 = parseTime(isoDate(t - 6 * HOUR) + 'T00:00:00Z');
  const cycles: [number, number][] = [
    [6, 6 * 60 + 15],
    [13, 12 * 60 + 15],
    [16, 16 * 60 + 30],
    [20, 19 * 60 + 55],
    [1, 25 * 60],
  ];
  const day = isoDate(day0);
  const issued = cycles.map(([cycle, min]) => ({ day, cycle, issued: day0 + min * MINUTE }));
  const prevDay = isoDate(day0 - 24 * HOUR);
  const prev = { day: prevDay, cycle: 1, issued: day0 + MINUTE * 60 };
  return [...issued.filter((c) => c.issued <= t).reverse(), prev];
}

interface OutlookProps {
  category: string;
  threshold: string;
  issue: string;
  expire: string;
  product_issue: string;
}

export const outlookSource: VectorSource = {
  key: (t) => {
    const c = outlookCycle(t.time)[0]!;
    return `${c.day}-${c.cycle}${t.mode === 'live' ? liveBucket(t, 15) : ''}`;
  },
  async fetch(t, signal) {
    for (const c of outlookCycle(t.time).slice(0, 3)) {
      const fc = await getJson<FC<OutlookProps>>(
        `${IEM}/api/1/nws/spc_outlook.geojson?day=1&valid=${c.day}&cycle=${c.cycle}`,
        signal,
      );
      const cat = fc.features.filter(
        (f) => f.properties.category === 'CATEGORICAL' && OUTLOOK_COLORS[f.properties.threshold],
      );
      if (!cat.length) continue; // not issued yet (live) or missing: fall back to the previous cycle
      const order = Object.keys(OUTLOOK_COLORS);
      cat.sort(
        (a, b) => order.indexOf(a.properties.threshold) - order.indexOf(b.properties.threshold),
      );
      const issued = parseTime(cat[0]!.properties.product_issue);
      const items = cat.map((f): VectorItem => {
        const p = f.properties;
        const color = OUTLOOK_COLORS[p.threshold]!;
        return {
          id: `otlk-${c.day}-${c.cycle}-${p.threshold}`,
          polygons: geoRings(f.geometry),
          // The key already picks the right cycle for the clock, so keep it visible across the window.
          start: t.range[0] - 24 * HOUR,
          end: t.range[1] + 24 * HOUR,
          color,
          fillAlpha: p.threshold === 'TSTM' ? 0.06 : 0.14,
          outlineWidth: 1.5,
          tooltip: {
            title: `SPC Day 1: ${OUTLOOK_NAMES[p.threshold]}`,
            color,
            lines: [`Issued ${hhmmZ(issued)} · valid until ${hhmmZ(parseTime(p.expire))}`],
          },
        };
      });
      const top = cat[cat.length - 1]!.properties.threshold;
      return { items, message: `${hhmmZ(issued)} issuance · max ${top}` };
    }
    return { items: [], message: 'no outlook found' };
  },
};

// ---------------------------------------------------------------- registry entries

function vectorDef(
  id: string,
  label: string,
  group: LayerDef['group'],
  description: string,
  attribution: string,
  src: VectorSource,
  defaultOn = true,
): LayerDef {
  return {
    id,
    label,
    group,
    description,
    attribution,
    defaultOn,
    defaultOpacity: 1,
    create: (ctx) => new VectorLayer(ctx, src),
  };
}

export const hazardLayers: LayerDef[] = [
  vectorDef(
    'spc-outlook',
    'SPC Day 1 outlook',
    'Outlooks',
    'Categorical severe risk for the convective day.',
    'NOAA SPC via IEM',
    outlookSource,
    false,
  ),
  vectorDef(
    'spc-watches',
    'Watches',
    'Outlooks',
    'Tornado (yellow) and severe thunderstorm (pink) watches.',
    'NOAA SPC via IEM',
    watchSource,
  ),
  vectorDef(
    'spc-md',
    'Mesoscale discussions',
    'Outlooks',
    'SPC heads-up for areas that may need a watch.',
    'NOAA SPC via IEM',
    mdSource,
    false,
  ),
  vectorDef(
    'nws-warnings',
    'Warnings',
    'Hazards',
    'Storm-based tornado, severe, flash flood and extreme wind warnings.',
    'NWS via IEM',
    warningSource,
  ),
  vectorDef(
    'lsr',
    'Storm reports',
    'Hazards',
    'Local storm reports: tornado (red), hail (green), wind (blue).',
    'NWS LSRs via IEM',
    reportSource,
  ),
];
