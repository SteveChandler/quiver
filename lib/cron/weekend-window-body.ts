import { getDaylightWindow } from "@/lib/alerts/sunrise";
import {
  forecastsServingWindow,
  withinReadBudget,
  writeBodyV2,
  type DailyCallBodyV2Deps,
  type EvaluatedCandidate,
} from "@/lib/cron/daily-call-runner";
import {
  DAILY_CALL_BODY_MAX_CHARS,
  localMinutes,
  shownPeriodSeconds,
} from "@/lib/notifications/copy/daily-call-body";
import { formatWindowLabel, notificationBeachName } from "@/lib/notifications/copy/daily-call-copy";
import { pushTitle } from "@/lib/notifications/copy/push-title";
import { shortWindowTitle, TITLE_MAX_CHARS } from "@/lib/notifications/copy/select-title";
import { zonedFormatter } from "@/lib/utils/zoned-formatter";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

/**
 * The weekend push's v2 title and body (WEEKEND_WINDOW_BODY_V2_ENABLED): the Daily Call v2 writer and its
 * reads, on the lead result's display window. Null sends today's weekend copy.
 */

export interface WeekendWindowBodyRequest {
  profile: { id: string; experienceLevel: string | null };
  beach: Beach;
  /** The display window the payload carries in lead_window_time. */
  window: { start: string; end: string };
  /** Week Scout's peak time; the row nearest it is the row Week Scout described. */
  peakTime: string;
  /** The lead result's numbers, as the snapshot stored them from that row. */
  shown: { waveHeight: string | null; period: string | null; windSpeed: string | null };
  timezone: string;
  qualifyingCount: number;
  now: Date;
}

export interface WeekendWindowBody {
  title: string;
  body: string;
}

export type WeekendWindowBodyResult =
  | { status: "written"; copy: WeekendWindowBody }
  | { status: "no_rows" | "source_mismatch" | "no_body" };

const NOON_MINUTES = 12 * 60;
const EVENING_MINUTES = 17 * 60;
const SPELLED_COUNT = ["", "One", "Two"] as const;

const dayFormatter = zonedFormatter("en-US", { weekday: "long" });
const dateFormatter = zonedFormatter("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });

/** YYYY-MM-DD of the instant in the zone. */
export function localDateOf(at: Date, timezone: string): string {
  return dateFormatter(timezone).format(at);
}

/** "morning" ends by noon, "afternoon" starts at or after noon, "evening" at or after 5 PM; across noon is "midday". */
export function windowPartOfDay(window: { start: string; end: string }, timezone: string): string {
  const startMinutes = localMinutes(window.start, timezone);
  const endMinutes = localMinutes(window.end, timezone);
  if (startMinutes >= EVENING_MINUTES) return "evening";
  if (startMinutes >= NOON_MINUTES) return "afternoon";
  if (endMinutes <= NOON_MINUTES && endMinutes >= startMinutes) return "morning";
  return "midday";
}

/**
 * "Sunday midday. Scripps 10 AM to 12:30 PM". Past the title limit the part of day goes first, then the
 * day: the last form is the Daily Call's short "{beach} {window}" title.
 */
export function weekendWindowTitle(beach: Beach, window: { start: string; end: string }, timezone: string): string {
  const vars = { beach: notificationBeachName(beach), window: formatWindowLabel(window.start, window.end, timezone) };
  const day = dayFormatter(timezone).format(new Date(window.start));
  const fitting = [
    `${day} ${windowPartOfDay(window, timezone)}. ${vars.beach} ${vars.window}`,
    `${day}. ${vars.beach} ${vars.window}`,
  ].map(pushTitle).find((title) => [...title].length <= TITLE_MAX_CHARS);
  return fitting ?? shortWindowTitle(vars);
}

/** The body with the more-spots sentence, which is left out first when the body would pass the limit. */
export function withMoreSpots(body: string, qualifyingCount: number): string {
  const more = moreSpotsSentence(qualifyingCount);
  const withMore = more ? `${body} ${more}` : body;
  return withMore.length <= DAILY_CALL_BODY_MAX_CHARS ? withMore : body;
}

/** "Two more spots look good this weekend." for the other qualifying results; empty for none. */
export function moreSpotsSentence(qualifyingCount: number): string {
  const more = SPELLED_COUNT[qualifyingCount - 1];
  if (!more) return "";
  return qualifyingCount - 1 === 1 ? `${more} more spot looks good this weekend.` : `${more} more spots look good this weekend.`;
}

function sameNumber(left: unknown, right: unknown, digits: number): boolean {
  const a = Number.parseFloat(String(left ?? ""));
  const b = Number.parseFloat(String(right ?? ""));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return !Number.isFinite(a) && !Number.isFinite(b);
  return a.toFixed(digits) === b.toFixed(digits);
}

/** The row nearest the peak, as Week Scout picks the row it describes. */
function peakRow(rows: readonly EnhancedForecastEntity[], peakTime: string): EnhancedForecastEntity | null {
  const peakMs = Date.parse(peakTime);
  return [...rows].sort((left, right) =>
    Math.abs(Date.parse(left.forecast_at) - peakMs) - Math.abs(Date.parse(right.forecast_at) - peakMs))[0] ?? null;
}

/**
 * The size, period and wind the body names must be the lead result's own; a row that reads otherwise
 * sends today's copy, never a body that disagrees with the app.
 */
function matchesShown(row: EnhancedForecastEntity, beach: Beach, shown: WeekendWindowBodyRequest["shown"]): boolean {
  if (!sameNumber(row.wave_height, shown.waveHeight, 1)) return false;
  if (!sameNumber(row.wind_speed, shown.windSpeed, 1)) return false;
  const period = shownPeriodSeconds(row, beach);
  return period === null || sameNumber(period, shown.period, 0);
}

export async function writeWeekendWindowBody(
  request: WeekendWindowBodyRequest,
  deps: Required<DailyCallBodyV2Deps>,
  summary: { skippedCounts: Record<string, number> },
): Promise<WeekendWindowBodyResult> {
  const { beach, window, timezone, now } = request;
  // The Daily Call's read budget; a read over it throws, and the push sends today's copy.
  const { forecasts, tideSamples } = await withinReadBudget(deps.loadBeachDay({
    beach, timezone, localDate: localDateOf(new Date(window.start), timezone),
  }));
  const source = peakRow(forecasts, request.peakTime);
  if (!source) return { status: "no_rows" };
  if (!matchesShown(source, beach, request.shown)) return { status: "source_mismatch" };
  const refined = { start: window.start, end: window.end, minutes: (Date.parse(window.end) - Date.parse(window.start)) / 60_000, drivers: [] };
  const daylight = getDaylightWindow(beach.lat, beach.lon, new Date(window.start));
  const winner: EvaluatedCandidate = {
    pool: { beach, relation: "nearby", distanceMiles: null },
    window: refined,
    physicalScore: 0,
    personalFit: 0,
    verdict: "go",
    decisionId: "",
    sessionDecision: null,
    sourceForecast: source,
    timezone,
    servingForecasts: forecastsServingWindow(forecasts, refined, now),
    tideSamples,
    dayForecasts: forecasts,
    daylight: { sunrise: daylight.sunrise.toISOString(), sunset: daylight.sunset.toISOString() },
  };
  const body = await writeBodyV2({
    winner, profile: request.profile, windowTimezone: timezone, comparison: null, now, deps, summary,
  });
  if (!body) return { status: "no_body" };
  return {
    status: "written",
    copy: { title: weekendWindowTitle(beach, window, timezone), body: withMoreSpots(body, request.qualifyingCount) },
  };
}
