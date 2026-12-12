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
  cells?: Cell[];
  sources?: Source[];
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
   * GLM flashes per minute
   */
  lightning_rate_fpm?: number;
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
