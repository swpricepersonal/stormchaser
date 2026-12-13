import { API_BASE } from '../storms/api';

/** Mirrors workers/api/src/webcams.ts. */
export interface Webcam {
  id: string;
  title: string;
  lat: number;
  lon: number;
  place: string;
  km: number;
  updated: string | null;
  thumb: string | null;
  preview: string | null;
  previewSize: { width: number; height: number } | null;
  page: string;
  player: string | null;
  /** Who runs the camera: Windy or a state DOT (credit shown with the image). */
  source: 'Windy' | 'TxDOT' | 'KDOT' | 'KC Scout' | 'VDOT';
}

export interface WebcamsResponse {
  webcams: Webcam[];
  issued: string;
}

export class WebcamsUnavailable extends Error {}

export async function fetchWebcams(
  lat: number,
  lon: number,
  radiusKm: number,
  signal?: AbortSignal,
): Promise<WebcamsResponse> {
  const url = `${API_BASE}/webcams?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}&radius=${Math.round(radiusKm)}`;
  const res = await fetch(url, { signal });
  if (res.status === 503) throw new WebcamsUnavailable('webcams not configured');
  if (!res.ok) throw new Error(`webcams ${res.status}`);
  return res.json() as Promise<WebcamsResponse>;
}

/** Windy credit required by its terms wherever webcams are shown. */
export const WINDY_CREDIT = {
  site: 'https://www.windy.com/',
  add: 'https://www.windy.com/webcams/add',
};
