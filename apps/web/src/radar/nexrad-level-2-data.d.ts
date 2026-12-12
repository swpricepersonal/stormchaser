// Minimal typings for the parts of nexrad-level-2-data (v3) we use.
declare module 'nexrad-level-2-data' {
  export interface HighResData {
    gate_count: number;
    first_gate: number; // km
    gate_size: number; // km
    moment_data: (number | null)[];
  }
  export interface RecordHeader {
    elevation_angle: number;
    [k: string]: unknown;
  }
  export interface Level2Header {
    ICAO?: string;
    modified_julian_date: number;
    milliseconds: number;
  }
  export default class Level2Radar {
    constructor(file: Uint8Array, options?: { logger?: false | object });
    header: Level2Header;
    vcp: { record?: { pattern_number?: number } } | undefined;
    hasGaps: boolean;
    isTruncated: boolean;
    listElevations(): number[];
    setElevation(e: number): void;
    getAzimuth(): number[];
    getAzimuth(scan: number): number;
    getHeader(scan: number): RecordHeader;
    getHighresReflectivity(): HighResData[];
    getHighresVelocity(): HighResData[];
  }
}
