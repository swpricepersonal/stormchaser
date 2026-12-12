import type {
  Cell,
  CellSummary,
  CellTrackPoint,
  EventStats,
  StormEvent,
} from '@stormchaser/schema';

export type { Cell, CellSummary, CellTrackPoint, EventStats, StormEvent };

export interface EventsResponse {
  valid_time: string | null;
  events: StormEvent[];
}
