/**
 * Open-Meteo Weather API hourly cloud cover, for the sky words on forecast rows.
 *
 * NWS hourly text missed the marine layer (Nov 29 2026, La Jolla Shores:
 * "Partly Sunny" all day under 96-100% low cloud). The model cloud % drives
 * the sky label instead; NWS text stays for rain and fog words.
 *
 * @see https://open-meteo.com/en/docs
 */

import { createContextLogger } from '@/lib/logger';
import { isOpenMeteoUpstreamError } from '@/lib/services/open-meteo-wind-service';

const log = createContextLogger('OpenMeteoCloud');

const BASE_URL = 'https://api.open-meteo.com/v1/forecast';

export interface CloudCoverPoint {
  /** Hour start, epoch ms UTC. */
  ms: number;
  /** max(total, low) cloud cover in percent, so a marine layer counts in full. */
  coverPct: number;
  isDay: boolean;
}

interface OpenMeteoCloudResponse {
  hourly?: {
    time?: string[];
    cloud_cover?: (number | null)[];
    cloud_cover_low?: (number | null)[];
    is_day?: (number | null)[];
  };
}

function buildOpenMeteoCloudUrl(lat: string, lon: string, forecastDays: number): string {
  const params = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    hourly: 'cloud_cover,cloud_cover_low,is_day',
    // Over 14 days Open-Meteo counts one request as more than one call.
    forecast_days: String(Math.min(14, Math.max(1, forecastDays))),
    timezone: 'UTC',
  });
  return `${BASE_URL}?${params.toString()}`;
}

export function parseOpenMeteoCloudResponse(data: OpenMeteoCloudResponse): CloudCoverPoint[] {
  const hourly = data?.hourly;
  if (!hourly?.time?.length) return [];
  const total = hourly.cloud_cover ?? [];
  const low = hourly.cloud_cover_low ?? [];
  const isDay = hourly.is_day ?? [];

  const points: CloudCoverPoint[] = [];
  hourly.time.forEach((t, i) => {
    const values = [total[i], low[i]].filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const day = isDay[i];
    if (values.length === 0 || (day !== 0 && day !== 1)) return;
    points.push({ ms: Date.parse(`${t}Z`), coverPct: Math.max(...values), isDay: day === 1 });
  });
  return points;
}

/**
 * Next Data Cache window for one beach. It is shared by every instance and
 * every cron shard, so each beach is fetched about 4 times a day, not on each build.
 */
export const CLOUD_REFRESH_S = 6 * 60 * 60;
/** In-process copy, so callers on a warm instance wait on one request. */
const LOCAL_TTL_MS = 30 * 60 * 1000;
/** After an upstream failure, callers in this run use the NWS text, and a later run tries again. */
const FAILURE_RETRY_MS = 5 * 60 * 1000;

interface CacheEntry {
  expiresAt: number;
  points: Promise<CloudCoverPoint[] | null>;
}

const pointCache = new Map<string, CacheEntry>();

export function resetCloudCoverCacheForTests(): void {
  pointCache.clear();
}

/** null means Open-Meteo gave a non-2xx status or no HTTP response. */
async function fetchPointCloudCover(lat: string, lon: string, forecastDays: number): Promise<CloudCoverPoint[] | null> {
  let response: Response;
  try {
    response = await fetch(buildOpenMeteoCloudUrl(lat, lon, forecastDays), {
      headers: { 'User-Agent': 'QuiverSurf/1.0 (forecast-sky)' },
      signal: AbortSignal.timeout(10000),
      // The Data Cache stores only status 200, so a failure is not kept for the window.
      next: { revalidate: CLOUD_REFRESH_S },
    } as RequestInit);
  } catch (err) {
    if (!isOpenMeteoUpstreamError(err)) throw err;
    log.warn(`Open-Meteo cloud cover gave no response for ${lat},${lon}`, { name: (err as Error).name });
    return null;
  }

  if (!response.ok) {
    log.warn(`Open-Meteo cloud cover returned ${response.status} for ${lat},${lon}`);
    return null;
  }

  return parseOpenMeteoCloudResponse((await response.json()) as OpenMeteoCloudResponse);
}

/**
 * Hourly cloud cover for one beach. Returns [] when Open-Meteo answers with a
 * non-2xx status or gives no HTTP response; the builder then uses the NWS text.
 * Any other error is a bug and is thrown so the caller logs it as an error.
 */
export async function fetchHourlyCloudCover(
  lat: number,
  lon: number,
  forecastDays: number
): Promise<CloudCoverPoint[]> {
  // Fixed decimals give one URL, and so one Data Cache entry, for each beach.
  const latKey = lat.toFixed(4);
  const lonKey = lon.toFixed(4);
  const key = `${latKey},${lonKey},${forecastDays}`;
  const now = Date.now();

  let entry = pointCache.get(key);
  if (!entry || entry.expiresAt <= now) {
    const points = fetchPointCloudCover(latKey, lonKey, forecastDays);
    const created: CacheEntry = { expiresAt: now + LOCAL_TTL_MS, points };
    entry = created;
    pointCache.set(key, created);
    points.then(
      (result) => {
        if (result === null) created.expiresAt = Math.min(created.expiresAt, Date.now() + FAILURE_RETRY_MS);
      },
      () => {
        if (pointCache.get(key) === created) pointCache.delete(key);
      },
    );
  }

  return (await entry.points) ?? [];
}

const WET_WORDS = /\b(rain|showers?|drizzle|thunderstorms?|t-storms?|snow|sleet|fog|haze|mist|smoke)\b/i;

/**
 * NWS forecast sky terms by opaque cover in eighths: 1/8 or less clear,
 * to 3/8 mostly clear, to 5/8 partly cloudy, to 7/8 mostly cloudy, above
 * that cloudy (https://www.weather.gov/bgm/forecast_terms).
 */
export function skyWordsForCover(coverPct: number, isDay: boolean): string {
  if (coverPct <= 12.5) return isDay ? 'Sunny' : 'Clear';
  if (coverPct <= 37.5) return isDay ? 'Mostly Sunny' : 'Mostly Clear';
  if (coverPct <= 62.5) return 'Partly Cloudy';
  if (coverPct <= 87.5) return 'Mostly Cloudy';
  return 'Cloudy';
}

const NWS_SKY_WORDS = /(?:\b(?:and|with)\s+)?\b(?:(?:mostly|partly)\s+)?(?:sunny|clear|cloudy)\b(?:\s+(?:and|with)\b)?/gi;

/** The rain and fog parts of an NWS text, with its sky words removed. */
function nwsWetPhrase(nws: string): string | null {
  const segments = nws
    .split(/\s+then\s+/i)
    .filter((segment) => WET_WORDS.test(segment))
    .map((segment) => segment.replace(NWS_SKY_WORDS, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return segments.length > 0 ? segments.join(' then ') : null;
}

/**
 * The stored weather_condition for one hour. The model cloud % for that hour
 * sets the sky words; rain and fog words from the NWS text for the same hour
 * are added after them, because the app reads them ("Cloudy, Patchy Fog").
 * With no cloud % for the hour the NWS text stays; with neither, null.
 */
export function resolveSkyCondition(
  cloud: CloudCoverPoint | null,
  nwsText: string | null | undefined
): string | null {
  const nws = nwsText?.trim() || null;
  if (!cloud) return nws;
  const sky = skyWordsForCover(cloud.coverPct, cloud.isDay);
  const wet = nws ? nwsWetPhrase(nws) : null;
  return wet ? `${sky}, ${wet}` : sky;
}
