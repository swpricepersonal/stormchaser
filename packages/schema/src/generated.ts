/* eslint-disable */
/** GENERATED from schema/stormchaser.schema.json. Do not edit; run `npm run build -w packages/schema`. */

/**
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "EventKind".
 */
export type EventKind = 'convective' | 'tropical';
/**
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "LifecycleStatus".
 */
export type LifecycleStatus = 'active' | 'decaying' | 'ended';
/**
 * UTC, ISO-8601
 *
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "IsoTime".
 */
export type IsoTime = string;
/**
 * [west, south, east, north] in degrees
 *
 * @minItems 4
 * @maxItems 4
 *
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "BBox".
 */
export type BBox = [number, number, number, number];
/**
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "SourceType".
 */
export type SourceType = 'webcam' | 'stream' | 'station' | 'radar_site' | 'sat_sector' | 'sounding';

/**
 * Shared data model. Edit here, then run `npm run build -w packages/schema` (TS) and `uv run python -m stormchaser_ingest.codegen` (Pydantic).
 */
export interface Stormchaser {
  events?: StormEvent[];
  _IsoTime?: IsoTime;
  _LatLon?: LatLon;
  _BBox?: BBox;
  _EventKind?: EventKind;
  _LifecycleStatus?: LifecycleStatus;
  _CellTrackPoint?: CellTrackPoint;
  _Cell?: Cell;
  _SourceType?: SourceType;
  _Source?: Source;
  _ScoreBreakdown?: ScoreBreakdown;
  _StormEvent?: StormEvent;
  _Snapshot?: Snapshot;
  _SourceHealth?: SourceHealth;
  _CellSummary?: CellSummary;
  _EventStats?: EventStats;
  _AlertSummary?: AlertSummary;
}
/**
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "StormEvent".
 */
export interface StormEvent {
  id: string;
  kind: EventKind;
  name: string;
  status: LifecycleStatus;
  start: IsoTime;
  end?: IsoTime;
  bbox: BBox;
  centroid_track?: LatLon[];
  score: number;
  score_breakdown?: ScoreBreakdown;
  featured?: boolean;
  curator_note?: string;
  /**
   * Below the usual minimum score: listed only because few storms reach it
   */
  minor?: boolean;
  cells?: Cell[];
  sources?: Source[];
  /**
   * US state codes touched (from reports and warnings)
   */
  states?: string[];
  region?: string;
  stats?: EventStats;
  warning_ids?: string[];
  updated?: IsoTime;
  /**
   * Warnings attached to this event, most severe first
   */
  alerts?: AlertSummary[];
}
/**
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "LatLon".
 */
export interface LatLon {
  lat: number;
  lon: number;
}
/**
 * Each component normalized 0..1 before weighting
 *
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "ScoreBreakdown".
 */
export interface ScoreBreakdown {
  [k: string]: number;
}
/**
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "Cell".
 */
export interface Cell {
  id: string;
  event_id: string;
  parent_radar_ids?: string[];
  status: LifecycleStatus;
  score?: number;
  track: CellTrackPoint[];
  start?: IsoTime;
  end?: IsoTime;
  summary?: CellSummary;
}
/**
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "CellTrackPoint".
 */
export interface CellTrackPoint {
  t: IsoTime;
  lat: number;
  lon: number;
  /**
   * Direction the cell moves toward, degrees true
   */
  motion_dir_deg?: number;
  motion_kt?: number;
  max_dbz?: number;
  echo_top_kft?: number;
  /**
   * Maximum expected size of hail, inches
   */
  mesh_in?: number;
  /**
   * MRMS low-level azimuthal shear, s^-1
   */
  azshear?: number;
  rotation_flag?: boolean;
  tvs_flag?: boolean;
  /**
   * GLM flashes per minute within 15 km (absent before 2017 or without data)
   */
  lightning_rate_fpm?: number;
  /**
   * Vertically integrated liquid, kg/m^2
   */
  vil?: number;
  /**
   * Mesocyclone strength rank from the radar (0 = none)
   */
  meso_rank?: number;
  /**
   * Radar whose observation gave this position
   */
  radar?: string;
}
/**
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "CellSummary".
 */
export interface CellSummary {
  duration_min?: number;
  path_km?: number;
  max_dbz?: number;
  max_echo_top_kft?: number;
  max_vil?: number;
  max_hail_in?: number;
  meso_steps?: number;
  tvs_steps?: number;
  /**
   * Steps with a mesocyclone of strength rank 5 or more
   */
  strong_meso_steps?: number;
  /**
   * Peak flashes per minute; null when no lightning data
   */
  max_flash_rate?: number | null;
}
/**
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "Source".
 */
export interface Source {
  id: string;
  type: SourceType;
  lat: number;
  lon: number;
  title: string;
  url?: string;
  embed_url?: string;
  thumbnail_url?: string;
  attribution: string;
  live?: boolean;
  last_update?: IsoTime;
}
/**
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "EventStats".
 */
export interface EventStats {
  cells?: number;
  rotating_cells?: number;
  warnings?: number;
  tornado_warnings?: number;
  tornado_reports?: number;
  hail_reports?: number;
  wind_reports?: number;
  max_hail_in?: number;
  max_dbz?: number;
  /**
   * Peak cell flash rate (flashes/min); null when no lightning data
   */
  max_flash_rate?: number | null;
}
/**
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "AlertSummary".
 */
export interface AlertSummary {
  id: string;
  /**
   * e.g. Tornado Warning
   */
  event: string;
  /**
   * Issuing NWS office (e.g. OUN)
   */
  office?: string;
  /**
   * Counties/areas covered, when the source gives them
   */
  areas?: string;
  issued: IsoTime;
  expires: IsoTime;
  /**
   * Impact level 0..1 used in ranking
   */
  level?: number;
  /**
   * Impact tags: tornado, damage, hail, wind, emergency, pds
   */
  tags?: {
    [k: string]: string | number | boolean;
  };
  /**
   * Full warning text
   */
  link?: string;
}
/**
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "Snapshot".
 */
export interface Snapshot {
  event_id: string;
  valid_time: IsoTime;
  event: StormEvent;
}
/**
 * This interface was referenced by `Stormchaser`'s JSON-Schema
 * via the `definition` "SourceHealth".
 */
export interface SourceHealth {
  source: string;
  ok: boolean;
  checked_at: IsoTime;
  last_success?: IsoTime;
  message?: string;
}
