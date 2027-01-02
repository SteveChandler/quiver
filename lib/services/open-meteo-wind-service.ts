/**
 * Open-Meteo Weather API wind service.
 *
 * Fetches hourly 10m wind speed, direction, and gusts from the Open-Meteo
 * Weather API (NOT the Marine API we already use for waves).
 *
 * Free tier: 10,000 requests/day. We use ~273 req/hour = ~6,552/day.
 *
 * @see https://open-meteo.com/en/docs
 */

import { createContextLogger } from '@/lib/logger';

const log = createContextLogger('OpenMeteoWind');

const BASE_URLS = {
  primary: 'https://api.open-meteo.com/v1/forecast',
  // Same models and query on a separate Open-Meteo server. It serves the
  // latest runs through the forecast horizon we ask for (48 h). Used only
  // when the primary host gives no HTTP response (Nov 2026 outage).
  fallback: 'https://historical-forecast-api.open-meteo.com/v1/forecast',
} as const;

export const OPEN_METEO_WIND_FORECAST_DAYS = 2;
const FETCH_TIMEOUT_MS = 10_000;

export type OpenMeteoWindHost = keyof typeof BASE_URLS;

export class OpenMeteoWindHttpError extends Error {
  constructor(readonly status: number, readonly reason: string) {
    super(`Open-Meteo wind API returned ${status}`);
  }
}

export interface OpenMeteoWindPoint {
  ts: string;             // ISO8601 UTC
  wind_speed_mph: number | null;
  wind_direction_deg: number | null;
  wind_gust_mph: number | null;
}

interface OpenMeteoHourlyResponse {
  hourly?: {
    time?: string[];
    wind_speed_10m?: (number | null)[];
    wind_direction_10m?: (number | null)[];
    wind_gusts_10m?: (number | null)[];
  };
}

/**
 * Build the Open-Meteo Weather API URL for hourly wind data.
 * Requests 48 hours of forecast data.
 */
export function buildOpenMeteoWindUrl(
  lat: number,
  lon: number,
  host: OpenMeteoWindHost = 'primary'
): string {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: 'wind_speed_10m,wind_direction_10m,wind_gusts_10m',
    wind_speed_unit: 'mph',
    forecast_days: String(OPEN_METEO_WIND_FORECAST_DAYS),
    timezone: 'UTC',
  });
  return `${BASE_URLS[host]}?${params.toString()}`;
}

/**
 * Parse the Open-Meteo hourly response into typed wind points.
 * Wind speed is already in mph (requested via wind_speed_unit=mph).
 */
export function parseOpenMeteoWindResponse(
  data: OpenMeteoHourlyResponse
): OpenMeteoWindPoint[] {
  const hourly = data?.hourly;
  if (!hourly?.time?.length) return [];

  const times = hourly.time;
  const speeds = hourly.wind_speed_10m || [];
  const directions = hourly.wind_direction_10m || [];
  const gusts = hourly.wind_gusts_10m || [];

  return times.map((t, i) => ({
    ts: new Date(t + 'Z').toISOString(),
    wind_speed_mph: speeds[i] != null ? Math.round(speeds[i]!) : null,
    wind_direction_deg: directions[i] != null ? Math.round(directions[i]!) : null,
    wind_gust_mph: gusts[i] != null ? Math.round(gusts[i]!) : null,
  }));
}

/**
 * True when an Open-Meteo request never got an HTTP response: the 10 s
 * attempt timeout fired, the request was aborted, or the connection failed.
 */
export function isOpenMeteoUpstreamError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
  return err instanceof TypeError && err.message === 'fetch failed';
}

/**
 * Fetch hourly wind for a single beach location.
 * Throws on failure so callers can distinguish HTTP errors from upstream outages.
 */
export async function fetchHourlyWindOrThrow(
  lat: number,
  lon: number,
  host: OpenMeteoWindHost = 'primary',
  timeoutMs: number = FETCH_TIMEOUT_MS,
): Promise<OpenMeteoWindPoint[]> {
  const url = buildOpenMeteoWindUrl(lat, lon, host);
  const response = await fetch(url, {
    headers: { 'User-Agent': 'QuiverSurf/1.0 (wind-cron)' },
    signal: AbortSignal.timeout(Math.min(timeoutMs, FETCH_TIMEOUT_MS)),
  });

  if (!response.ok) {
    const reason = response.status === 429 ? await response.text().catch(() => '') : '';
    throw new OpenMeteoWindHttpError(response.status, reason.trim().slice(0, 500));
  }

  const data: OpenMeteoHourlyResponse = await response.json().catch((err: unknown) => {
    if (isOpenMeteoUpstreamError(err)) {
      throw new Error('Open-Meteo wind response body could not be read', { cause: err });
    }
    throw err;
  });
  return parseOpenMeteoWindResponse(data);
}

/**
 * Fetch hourly wind for a single beach location.
 * Returns up to 48 hours of wind data, or [] on any failure.
 */
export async function fetchHourlyWind(
  lat: number,
  lon: number
): Promise<OpenMeteoWindPoint[]> {
  try {
    return await fetchHourlyWindOrThrow(lat, lon);
  } catch (err) {
    log.warn(`Open-Meteo wind fetch failed for ${lat},${lon}:`, err);
    return [];
  }
}
