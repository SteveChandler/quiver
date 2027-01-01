import { localDateTimeToUTC } from '@/lib/utils/forecast-time-resolver';
import { getDaylightWindow } from '@/lib/alerts/sunrise';
import { resolveBeachTimezone } from '@/lib/utils/timezone-utils';
import type { Beach } from '@/types/database';
import { currentHourForecastRow } from '@/lib/services/current-conditions/current-row';
import { getLocalDateStr } from './window-selector/time-slot-utils';
import { FORECAST_WINDOW_DURATION_MINUTES } from './window-selector/constants';

export interface BeachSunTimes {
  sunrises: Date[];
  sunsets: Date[];
}

/** Keep stored solar times when available and compute only the missing local dates. */
export function sunTimesForForecasts(
  beach: Pick<Beach, 'lat' | 'lon' | 'timezone'>,
  forecasts: readonly { forecast_at: string }[],
  cached?: BeachSunTimes,
): BeachSunTimes | undefined {
  if (!Number.isFinite(beach.lat) || !Number.isFinite(beach.lon)) return cached;
  const zone = resolveBeachTimezone(beach.timezone);
  const missing = new Set<string>();
  for (const row of forecasts) {
    const time = new Date(row.forecast_at);
    if (Number.isFinite(time.getTime())) missing.add(getLocalDateStr(time, zone));
  }
  for (const sunset of cached?.sunsets ?? []) missing.delete(getLocalDateStr(sunset, zone));
  if (missing.size === 0) return cached;
  const sunrises = [...(cached?.sunrises ?? [])];
  const sunsets = [...(cached?.sunsets ?? [])];
  for (const date of missing) {
    const { sunrise, sunset } = getDaylightWindow(beach.lat, beach.lon, localDateTimeToUTC(date, '12:00:00', zone));
    if (!(sunrise < sunset)) continue;
    sunrises.push(sunrise);
    sunsets.push(sunset);
  }
  return { sunrises, sunsets };
}

interface UsableLightInterval {
  start: Date;
  end: Date;
}

const FIRST_LIGHT_BEFORE_SUNRISE_MS = 30 * 60_000;
const LAST_LIGHT_AFTER_SUNSET_MS = 20 * 60_000;
const FORECAST_ROW_FALLBACK_DURATION_MS = 60 * 60_000;
const MAX_FORECAST_ROW_GAP_MS = 3 * 60 * 60_000;

/** Derive row liveness for one beach before filtering elapsed rows or dayparts. */
export function forecastRowLiveEnds(rowTimes: readonly number[]): Map<number, number> {
  const times = [...new Set(rowTimes)].filter(Number.isFinite).sort((a, b) => a - b);
  const gaps = times.slice(1).map((time, index) => time - times[index]).sort((a, b) => a - b);
  const middle = Math.floor(gaps.length / 2);
  const minimumSpacingMs = FORECAST_WINDOW_DURATION_MINUTES * 60 * 1000;
  const medianGapMs = gaps.length === 0
    ? minimumSpacingMs
    : gaps.length % 2 === 0 ? (gaps[middle - 1] + gaps[middle]) / 2 : gaps[middle];
  const spacingMs = Math.min(MAX_FORECAST_ROW_GAP_MS, Math.max(minimumSpacingMs, medianGapMs));
  return new Map(times.map((time, index) => [
    time,
    Math.min(times[index + 1] ?? time + spacingMs, time + MAX_FORECAST_ROW_GAP_MS),
  ]));
}

export function forecastRowIntervalEnd(start: Date, nextStart?: Date): Date {
  if (nextStart) {
    const gap = nextStart.getTime() - start.getTime();
    if (Number.isFinite(gap) && gap > 0 && gap <= MAX_FORECAST_ROW_GAP_MS) {
      return nextStart;
    }
  }
  return new Date(start.getTime() + FORECAST_ROW_FALLBACK_DURATION_MS);
}

function localTimeToDate(date: string, time: string, timezone: string): Date {
  try {
    return localDateTimeToUTC(date, time, timezone);
  } catch {
    return new Date(`${date}T${time}Z`);
  }
}

function addLocalDays(date: string, days: number): string {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

/**
 * Light intervals by the sunrise and sunset arrays, then by zone and date (with the array lengths,
 * so a list grown after a read is read again). Keyed on the arrays rather than the wrapper because
 * callers rebuild `{ sunrises, sunsets }` per check; a wrapper key missed on every edge-scan step.
 * Epoch ms are cached and every call returns fresh Dates.
 */
const lightIntervalCache = new WeakMap<Date[], WeakMap<Date[], Map<string, { startMs: number; endMs: number }>>>();

export function usableLightIntervalForDate(
  date: string,
  timezone: string,
  sunTimes?: BeachSunTimes,
): UsableLightInterval {
  if (!sunTimes) return computeUsableLightInterval(date, timezone);
  let bySunsets = lightIntervalCache.get(sunTimes.sunrises);
  if (!bySunsets) {
    bySunsets = new WeakMap();
    lightIntervalCache.set(sunTimes.sunrises, bySunsets);
  }
  let byDate = bySunsets.get(sunTimes.sunsets);
  if (!byDate) {
    byDate = new Map();
    bySunsets.set(sunTimes.sunsets, byDate);
  }
  const key = `${timezone}|${date}|${sunTimes.sunrises.length}|${sunTimes.sunsets.length}`;
  let cached = byDate.get(key);
  if (!cached) {
    const light = computeUsableLightInterval(date, timezone, sunTimes);
    cached = { startMs: light.start.getTime(), endMs: light.end.getTime() };
    byDate.set(key, cached);
  }
  return { start: new Date(cached.startMs), end: new Date(cached.endMs) };
}

function computeUsableLightInterval(
  date: string,
  timezone: string,
  sunTimes?: BeachSunTimes,
): UsableLightInterval {
  const sunrise = sunTimes?.sunrises.find(
    (time) => getLocalDateStr(time, timezone) === date,
  );
  const sunset = sunTimes?.sunsets.find(
    (time) => getLocalDateStr(time, timezone) === date,
  );

  return {
    start: sunrise
      ? new Date(sunrise.getTime() - FIRST_LIGHT_BEFORE_SUNRISE_MS)
      : localTimeToDate(date, '06:00:00', timezone),
    end: sunset
      ? new Date(sunset.getTime() + LAST_LIGHT_AFTER_SUNSET_MS)
      : localTimeToDate(date, '18:00:00', timezone),
  };
}

export function isDaylightInterval(
  start: Date,
  end: Date,
  timezone: string,
  sunTimes?: BeachSunTimes,
): boolean {
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    return false;
  }

  const firstDate = getLocalDateStr(start, timezone);
  const lastDate = getLocalDateStr(new Date(end.getTime() - 1), timezone);
  let date = firstDate;

  while (date <= lastDate) {
    const light = usableLightIntervalForDate(date, timezone, sunTimes);
    if (start < light.end && end > light.start) return true;
    date = addLocalDays(date, 1);
  }

  return false;
}

/**
 * `(t) => isDaylightInterval(t, t + 1 ms, ...)` for many nearby points. Edge
 * scans call it every few minutes, and each call formats two local dates; here
 * a UTC hour whose first and last millisecond share a local date shares that
 * date's light interval. An hour that crosses local midnight is checked per point.
 */
export function createDaylightPointChecker(
  timezone: string,
  sunTimes?: BeachSunTimes,
): (time: Date) => boolean {
  const byHour = new Map<number, { startMs: number; endMs: number } | null>();
  return (time) => {
    const ms = time.getTime();
    if (!Number.isFinite(ms)) return false;
    const hour = Math.floor(ms / HOUR_MS);
    let light = byHour.get(hour);
    if (light === undefined) {
      const hourStart = new Date(hour * HOUR_MS);
      const date = getLocalDateStr(hourStart, timezone);
      if (date === getLocalDateStr(new Date(hourStart.getTime() + HOUR_MS - 1), timezone)) {
        const interval = usableLightIntervalForDate(date, timezone, sunTimes);
        light = { startMs: interval.start.getTime(), endMs: interval.end.getTime() };
      } else {
        light = null;
      }
      byHour.set(hour, light);
    }
    if (!light) return isDaylightInterval(time, new Date(ms + 1), timezone, sunTimes);
    return ms >= light.startMs && ms < light.endMs;
  };
}

/**
 * Trim a window to the usable light of the first local day it overlaps, so a
 * daylight-only window never presents a start before first light or an end
 * after last light. Returns null when the window has no usable light.
 */
export function clampToUsableLight(
  start: Date,
  end: Date,
  timezone: string,
  sunTimes?: BeachSunTimes,
): UsableLightInterval | null {
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    return null;
  }

  const lastDate = getLocalDateStr(new Date(end.getTime() - 1), timezone);
  let date = getLocalDateStr(start, timezone);

  while (date <= lastDate) {
    const light = usableLightIntervalForDate(date, timezone, sunTimes);
    if (start < light.end && end > light.start) {
      return {
        start: start < light.start ? light.start : start,
        end: end > light.end ? light.end : end,
      };
    }
    date = addLocalDays(date, 1);
  }

  return null;
}

/** Use the light-clipped end for expiry, both before selection and after refinement. */
export function clampToLiveUsableLight(
  start: Date,
  end: Date,
  timezone: string,
  now: Date,
  sunTimes?: BeachSunTimes,
): UsableLightInterval | null {
  const lit = clampToUsableLight(start, end, timezone, sunTimes);
  return lit && lit.end.getTime() > now.getTime() ? lit : null;
}

export function nextFirstLight(
  after: Date,
  timezone: string,
  sunTimes?: BeachSunTimes,
): Date | null {
  if (!Number.isFinite(after.getTime())) return null;

  let date = getLocalDateStr(after, timezone);
  for (let day = 0; day < 8; day++) {
    const firstLight = usableLightIntervalForDate(date, timezone, sunTimes).start;
    if (firstLight > after) return firstLight;
    date = addLocalDays(date, 1);
  }

  return null;
}

/** The next usable-light interval that starts after `after`: next first light to that day's last light. */
export function nextUsableLight(
  after: Date,
  timezone: string,
  sunTimes?: BeachSunTimes,
): UsableLightInterval | null {
  const start = nextFirstLight(after, timezone, sunTimes);
  if (!start) return null;
  return usableLightIntervalForDate(getLocalDateStr(start, timezone), timezone, sunTimes);
}

export interface LightInterval {
  start: Date;
  end: Date;
}

interface LightMetadata {
  firstLight: string;
  lastLight: string;
  isDark: boolean;
  nextWindowStart?: string;
}

export function pointInterval(at: Date): LightInterval {
  return { start: at, end: new Date(at.getTime() + 1) };
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * The source row a client's current hour maps to: currentHourForecastRow, the
 * one rule every "now" surface uses. This is how the app interpolates hourly
 * rows, so Home NOW asks with this row even when it starts after now.
 */
export function currentHourRowStart(rowStarts: readonly Date[], now: Date): Date | null {
  const rows = rowStarts
    .filter((start) => Number.isFinite(start.getTime()))
    .map((start) => ({ forecast_at: start.toISOString() }));
  const row = currentHourForecastRow(rows, now);
  return row ? new Date(row.forecast_at) : null;
}

/**
 * The interval a response's light describes. The current row keeps the
 * request instant (NOW is never gated by the clock); any other scoped row is
 * described by its own interval, and an unscoped request by the request time.
 */
export function scopedLightInterval(
  forecastAt: string | undefined,
  scopedRow: LightInterval | null,
  now: Date,
  currentRowStart: Date | null = null,
): LightInterval {
  if (!forecastAt) return pointInterval(now);
  if (scopedRow) {
    const isCurrentRow = (scopedRow.start <= now && now < scopedRow.end)
      || scopedRow.start.getTime() === currentRowStart?.getTime();
    return isCurrentRow ? pointInterval(now) : scopedRow;
  }
  const requested = new Date(forecastAt);
  return Number.isFinite(requested.getTime()) && requested > now
    ? pointInterval(requested)
    : pointInterval(now);
}

/** Dark means the interval never overlaps usable light, as for bulk future hours. */
export function lightMetadataForInterval(
  interval: LightInterval,
  timezone: string,
  sunTimes?: BeachSunTimes,
): LightMetadata {
  const light = usableLightIntervalForDate(getLocalDateStr(interval.start, timezone), timezone, sunTimes);
  const isDark = !isDaylightInterval(interval.start, interval.end, timezone, sunTimes);
  const next = isDark ? nextFirstLight(interval.start, timezone, sunTimes) : null;
  return {
    firstLight: light.start.toISOString(),
    lastLight: light.end.toISOString(),
    isDark,
    ...(next ? { nextWindowStart: next.toISOString() } : {}),
  };
}

export function lightMetadata(
  at: Date,
  timezone: string,
  sunTimes?: BeachSunTimes,
): LightMetadata {
  return lightMetadataForInterval(pointInterval(at), timezone, sunTimes);
}

export function lightFieldsOf(source: Partial<LightMetadata> | null | undefined): Partial<LightMetadata> {
  if (!source || source.isDark === undefined) return {};
  return {
    firstLight: source.firstLight,
    lastLight: source.lastLight,
    isDark: source.isDark,
    ...(source.nextWindowStart ? { nextWindowStart: source.nextWindowStart } : {}),
  };
}
