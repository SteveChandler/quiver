import { getLocalDateString, resolveBeachTimezone } from "@/lib/utils/timezone-utils";

const ABSOLUTE_INSTANT_SUFFIX_PATTERN = /(?:Z|[+-]\d{2}:\d{2})$/;

export function normalizeForecastWindowParam(
  value: string | string[] | null | undefined,
): string | null {
  const text = (Array.isArray(value) ? value[0] : value)?.trim();
  if (!text) return null;
  if (
    !/^\d{4}-\d{2}-\d{2}T/.test(text) ||
    !ABSOLUTE_INSTANT_SUFFIX_PATTERN.test(text)
  ) {
    return null;
  }
  return Number.isNaN(Date.parse(text)) ? null : text;
}


export function normalizeForecastDateParam(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? value : null;
}

export interface ExpiredForecastWindow {
  start: string;
  end: string | null;
  today: string;
  timezone: string;
  hoursPast: number;
}

export function getExpiredForecastWindow(
  params: Record<string, string | string[] | undefined>,
  beachTimezone: string | null | undefined,
  now: number,
): ExpiredForecastWindow | null {
  const date = Array.isArray(params.date) ? params.date[0] : params.date;
  if (normalizeForecastDateParam(date)) return null;

  const start = normalizeForecastWindowParam(params.window);
  if (!start) return null;

  const end = normalizeForecastWindowParam(params.windowEnd);
  const startMs = Date.parse(start);
  const endMs = end ? Date.parse(end) : null;
  // A supplied but unusable end remains a comparison link, as before.
  if (params.windowEnd !== undefined && (endMs === null || endMs <= startMs)) return null;

  const timezone = resolveBeachTimezone(beachTimezone);
  const today = getLocalDateString(new Date(now), timezone);
  if (endMs !== null ? endMs >= now : getLocalDateString(new Date(startMs), timezone) >= today) {
    return null;
  }

  return { start, end, today, timezone, hoursPast: (now - (endMs ?? startMs)) / 3_600_000 };
}
