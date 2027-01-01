"use server";

import { resolveOffshoreToleranceDeg } from "@/lib/domains/shared/wind-orientation";
import { cache } from "react";
import { unstable_rethrow } from "next/navigation";
import { describeThrownError } from "@/lib/services/forecast/error-message";
import { createPublicReadClient } from "@/lib/supabase/server";
import { rankBeaches } from "@/lib/recommendations/selection";
import { runWithPublicWaterQualityReadScope } from "@/lib/recommendations/major-event-hold/read-scope";
import { currentWaterQuality, readLastKnownClosures, unsampledWaterQualityRow } from "@/lib/services/water-quality/current-status";
import { WATER_QUALITY_HOLD_PREFETCH_BUFFER } from "@/lib/recommendations/major-event-hold/water-quality";
import { getBeachByIdFromDb } from "@/lib/services/beach-query-service";
import { getSpotSurfReportPublic, type PublicForecastDay, type PublicForecastHour } from "@/lib/services/spot-surf-report-service";
import { selectPublicDecisionWindow } from "@/lib/utils/public-forecast-facts";
import {
  compareBeachPageCalls,
  isBeachPageHeadlineNow,
  selectBeachPageHeadline,
} from "@/lib/utils/beach-page-headline";
import type { ScoreLabel } from "@/lib/utils/score-color-utils";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CityBeachCondition {
  beachId: string;
  beachName: string;
  beachSlug: string;
  citySlug: string;
  stateSlug: string;
  isClosed: boolean;
  /** The beach page headline height, from the same selection as the fields below. */
  waveHeight: string | null;
  /** When that height applies, as the beach page shows it: its best window, else the row time. */
  forecastTimeLabel: string | null;
  /** True only when the selected row is the current one. */
  isNow: boolean;
  isTomorrow: boolean;
  windDescription: string | null;
  /** The beach page's general call word for the same report; null when the page shows none. */
  callLabel: ScoreLabel | null;
  whySentence: string | null;
}

export interface CityBestForecast {
  hourlyForecasts: PublicForecastHour[];
  hourlyForecastDay?: PublicForecastDay;
  timezone: string;
  selectedRowTime: string | null;
  window: { start: string | null; end: string | null };
  orientation: {
    wind_offshore_deg: number | null;
    wind_offshore_tol_deg: number | null;
    aspect_deg: number | null;
  };
}

export interface CitySurfReportSummary {
  bestForecast?: CityBestForecast;
  /** The highest page call; its callLabel is the city's word. */
  bestBeach: CityBeachCondition | null;
  beaches: CityBeachCondition[];
  updatedAt: string | null;
}

// ---------------------------------------------------------------------------
// Condition helpers
// ---------------------------------------------------------------------------

/** Parse a string like "3-4 ft" or "5 ft" into a single numeric feet value. */
function parseWaveHeightFt(raw: string | null): number {
  if (!raw) return 0;
  // Handle range like "3-4 ft"
  const rangeMatch = raw.match(/([\d.]+)\s*-\s*([\d.]+)/);
  if (rangeMatch) {
    return (parseFloat(rangeMatch[1]) + parseFloat(rangeMatch[2])) / 2;
  }
  const single = parseFloat(raw);
  return isNaN(single) ? 0 : single;
}

/** Parse a string like "12 mph" or "8 kts" into numeric value. */
function parseWindSpeed(raw: string | null): number {
  if (!raw) return 0;
  const match = raw.match(/([\d.]+)/);
  return match ? parseFloat(match[1]) : 0;
}

/** Parse a string like "12 s" or "14" into seconds. */
function parsePeriod(raw: string | null): number {
  if (!raw) return 0;
  const match = raw.match(/([\d.]+)/);
  return match ? parseFloat(match[1]) : 0;
}

/** Build a short descriptive sentence from conditions. */
function buildWhySentence(
  waveHeight: string | null,
  windSpeed: string | null,
  wavePeriod: string | null,
): string | null {
  const h = parseWaveHeightFt(waveHeight);
  if (h === 0) return null;

  const w = parseWindSpeed(windSpeed);
  const p = parsePeriod(wavePeriod);

  const parts: string[] = [];

  if (p >= 12) parts.push("long-period swell");
  else if (p >= 8) parts.push("medium-period swell");

  if (w <= 5) parts.push("light winds");
  else if (w <= 10) parts.push("moderate winds");
  else parts.push("windy");

  return parts.length > 0 ? parts.join(", ").replace(/^./, (c) => c.toUpperCase()) : null;
}

/** Describe wind in a user-friendly way. */
function describeWind(windSpeed: string | null): string | null {
  const w = parseWindSpeed(windSpeed);
  if (w === 0 && !windSpeed) return null;
  if (w <= 5) return "Light";
  if (w <= 10) return "Moderate";
  if (w <= 18) return "Breezy";
  return "Strong";
}

// ---------------------------------------------------------------------------
// Main query
// ---------------------------------------------------------------------------

function logCitySurfReportError(error: unknown): void {
  const message = describeThrownError(error);
  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  if (code === "57014" || /statement timeout/i.test(message)) {
    console.warn("[getCitySurfReport] Forecast query timed out:", { message });
    return;
  }
  console.error("[getCitySurfReport] Query error:", { message });
}

interface CityHeadline {
  condition: CityBeachCondition;
  pageScore: number | null;
  sourceUpdatedAt: string | null;
  forecast?: CityBestForecast;
}

async function readCityClosures(
  client: ReturnType<typeof createPublicReadClient>,
  beachIds: string[],
  now: Date,
): Promise<Set<string>> {
  if (beachIds.length === 0) return new Set();
  try {
    const { data, error } = await client.from("beach_water_quality")
      .select("beach_id, status, latest_sample_date").in("beach_id", beachIds);
    if (error) throw error;

    const sampled = new Map(data?.map((row) => [row.beach_id, row]));
    const rows = await runWithPublicWaterQualityReadScope(() => currentWaterQuality(
      beachIds.map((id) => sampled.get(id) ?? unsampledWaterQualityRow(id)),
      undefined, now, { throwOnCountyReadFailure: true },
    ));
    if (rows.some((row) => row.county_advisory_status === "unavailable")) {
      throw new Error("Current county status unavailable");
    }
    return new Set(rows.filter((row) => row.status === "closure").map((row) => row.beach_id));
  } catch (error) {
    unstable_rethrow(error);
    console.warn("[getCitySurfReport] Water quality unavailable:", { message: describeThrownError(error) });
  }
  try {
    return new Set(await readLastKnownClosures(beachIds, now));
  } catch (error) {
    unstable_rethrow(error);
    console.warn("[getCitySurfReport] Last known closures unavailable:", { message: describeThrownError(error) });
    return new Set();
  }
}

/**
 * One beach as its page headline shows it: the page's own report, full beach
 * row and selectors, so value, time and wind come from one selected row. Null
 * when the page has no selected row, so the hub never shows a height without
 * its time. A failed read throws; readBeachPageHeadline drops that beach.
 */
async function resolveBeachPageHeadline(
  beachId: string,
  stateSlug: string,
  now: Date,
  isClosed: boolean,
): Promise<CityHeadline | null> {
  const beachResult = await getBeachByIdFromDb(beachId);
  if (!beachResult.success || !beachResult.data) {
    throw new Error(`Beach ${beachId} read failed: ${beachResult.error ?? "no row"}`);
  }
  const beach = beachResult.data;
  const identity = {
    beachId: beach.id,
    beachName: beach.name,
    beachSlug: beach.slug ?? "",
    citySlug: beach.city ?? "",
    stateSlug,
    isClosed,
  };

  if (isClosed) {
    return {
      condition: {
        ...identity, waveHeight: null, forecastTimeLabel: null, isNow: false, isTomorrow: false,
        windDescription: null, callLabel: null, whySentence: null,
      },
      pageScore: null,
      sourceUpdatedAt: null,
    };
  }

  // Null only when the report itself failed; it logs its own error.
  const result = await getSpotSurfReportPublic(beach);
  if (!result) throw new Error(`Beach ${beachId} report unavailable`);
  const context = result.forecastContext;
  const headline = selectBeachPageHeadline(result, beach);
  if (!context || !headline) return null;

  // The sentence reads the selected row's own height; the band is for display.
  const sentenceHeight = context.waveHeight ?? headline.waveHeight;

  const tomorrowRows = headline.isTomorrow ? result.tomorrowHourlyForecasts : undefined;
  const window = selectPublicDecisionWindow(context, result.report);
  const hasSourceWindow = Boolean(result.report?.bestWindowStart && result.report?.bestWindowEnd);

  return {
    forecast: {
      hourlyForecasts: result.report?.recommendationAvailability?.state === "none" ? [] : tomorrowRows ?? result.hourlyForecasts ?? [],
      hourlyForecastDay: tomorrowRows ? "tomorrow" : result.hourlyForecastDay,
      timezone: beach.timezone ?? context.timezone,
      selectedRowTime: headline.selectedRowTime,
      window: hasSourceWindow ? window : { start: null, end: null },
      orientation: {
        wind_offshore_deg: beach.wind_offshore_deg,
        // The chart gets one width: the learned one when there is one (learned_conditions).
        wind_offshore_tol_deg: resolveOffshoreToleranceDeg(beach),
        aspect_deg: beach.aspect_deg,
      },
    },
    condition: {
      ...identity,
      waveHeight: headline.waveHeight,
      forecastTimeLabel: headline.timeLabel,
      isNow: isBeachPageHeadlineNow(headline, now),
      isTomorrow: headline.isTomorrow,
      windDescription: describeWind(context.windSpeed),
      callLabel: headline.callLabel,
      whySentence: buildWhySentence(sentenceHeight, context.windSpeed, context.swellPeriod),
    },
    pageScore: headline.pageScore,
    sourceUpdatedAt: context.sourceDataUpdatedAt ?? null,
  };
}

/** Reads per hub render; a large city must not open dozens of report reads at once. */
const BEACH_PAGE_READ_CONCURRENCY = 6;

/**
 * One beach for the hub, or null. A failed read drops only that beach (and
 * logs it): one timeout must not hide the whole hub until the next revalidate.
 */
async function readBeachPageHeadline(
  beachId: string,
  stateSlug: string,
  now: Date,
  isClosed: boolean,
): ReturnType<typeof resolveBeachPageHeadline> {
  try {
    return await resolveBeachPageHeadline(beachId, stateSlug, now, isClosed);
  } catch (err) {
    // Next.js render-control errors (dynamic usage from the page report's connection()) must reach Next, not the log.
    unstable_rethrow(err);
    logCitySurfReportError(err);
    return null;
  }
}

async function mapInBatches<T, R>(items: T[], size: number, map: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += size) {
    results.push(...(await Promise.all(items.slice(start, start + size).map(map))));
  }
  return results;
}

async function discoverCityBeachIds(
  supabase: ReturnType<typeof createPublicReadClient>,
  cityName: string,
  stateSlug: string,
  now: Date,
  acceptedBeachIds?: string[],
): Promise<string[]> {
  const narrowStart = new Date(now.getTime() - 6 * 60 * 60 * 1000);
  const narrowEnd = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  // Preserve case-insensitive city matching without treating city characters
  // as ILIKE wildcards. The stored city display names are not normalised.
  const cityPattern = cityName.replace(/[\\%_]/g, "\\$&");

  const queryForecasts = (start: Date, end: Date) => {
    let query = supabase
      .from("enhanced_forecasts")
      .select(
        `
      beach_id,
      forecast_at,
      beaches!inner (
        id,
        name,
        slug,
        city,
        state
      )
    `,
      )
      .ilike("beaches.state", stateSlug)
      .ilike("beaches.city", cityPattern);

    if (acceptedBeachIds) {
      query = query.in("beach_id", acceptedBeachIds);
    }

    return query
      .gte("forecast_at", start.toISOString())
      .lt("forecast_at", end.toISOString())
      .order("forecast_at", { ascending: false })
      .limit(200 + WATER_QUALITY_HOLD_PREFETCH_BUFFER);
  };

  // These rows only find the city's beaches. Heights come from each beach
  // page's own report below.
  let { data: forecasts, error } = await queryForecasts(narrowStart, narrowEnd);
  if (!error && !forecasts?.length) {
    // A late model run can empty the current window; older rows still name the beaches.
    const recentStart = new Date(now);
    recentStart.setUTCDate(recentStart.getUTCDate() - 3);
    const tomorrowStart = new Date(now);
    tomorrowStart.setUTCHours(0, 0, 0, 0);
    tomorrowStart.setUTCDate(tomorrowStart.getUTCDate() + 1);
    ({ data: forecasts, error } = await queryForecasts(recentStart, tomorrowStart));
  }

  if (error) {
    logCitySurfReportError(error);
    return [];
  }

  // Filter to beaches matching the city name (case-insensitive).
  // The city slug could be "la-jolla-san-diego" while the DB city is "La Jolla".
  // We match on the slugified city name from the DB.
  const cityNameLower = cityName.toLowerCase();

  const cityBeachIds = new Set<string>();
  for (const row of forecasts ?? []) {
    // beaches is returned as a single object via !inner join
    const beach = row.beaches as unknown as { city: string | null };
    if (!beach?.city || beach.city.toLowerCase() !== cityNameLower) continue;
    cityBeachIds.add(row.beach_id);
  }
  return [...cityBeachIds];
}

interface CityReportPageScope {
  pageBeachIds: string[];
  includeAllPageBeaches?: boolean;
}

async function fetchCitySurfReport(
  cityName: string,
  stateSlug: string,
  acceptedBeachIds?: string[],
  pageBeachIds?: string[],
  includeAllPageBeaches = false,
): Promise<CitySurfReportSummary | null> {
  if (acceptedBeachIds?.length === 0) return null;

  try {
    const supabase = createPublicReadClient();
    const now = new Date();
    const cityBeachIds = includeAllPageBeaches ? pageBeachIds ?? []
      : await discoverCityBeachIds(supabase, cityName, stateSlug, now, acceptedBeachIds);
    const closedIds = await readCityClosures(supabase, [...new Set([...cityBeachIds, ...(pageBeachIds ?? [])])], now);
    const reportIds = [...new Set([...cityBeachIds, ...closedIds])];
    const resolved = await mapInBatches(reportIds, BEACH_PAGE_READ_CONCURRENCY, (beachId) =>
      readBeachPageHeadline(beachId, stateSlug, now, closedIds.has(beachId)),
    );
    const headlines = resolved.flatMap((entry) => (entry ? [entry] : []));
    const sourceUpdatedAt = new Map(
      headlines.map((entry) => [entry.condition.beachId, entry.sourceUpdatedAt] as const),
    );

    if (headlines.length === 0) return null;

    // Best page call first, then the page's score; ties keep discovery order.
    // A beach the page gives no call goes after rated breaks.
    const rankedConditions = await rankBeaches(
      headlines.filter(({ condition }) => !condition.isClosed).map(({ condition, pageScore }) => ({
        id: condition.beachId,
        condition,
        pageScore,
      })),
      {
        compare: (left, right) =>
          compareBeachPageCalls(
            { callLabel: left.condition.callLabel, pageScore: left.pageScore },
            { callLabel: right.condition.callLabel, pageScore: right.pageScore },
          ),
      },
    );
    const open = (includeAllPageBeaches ? rankedConditions : rankedConditions.slice(0, 15))
      .map(({ condition }) => condition);
    const bestBeach = open[0] ?? null;
    const closed = headlines.filter(({ condition }) => condition.isClosed).map(({ condition }) => condition);

    // Report source freshness, never the time we regenerated the page. Use the
    // oldest displayed source so one fresh beach cannot mask stale neighbours.
    const sourceTimes = open.map(({ beachId }) => {
      const updatedAt = sourceUpdatedAt.get(beachId);
      return updatedAt ? Date.parse(updatedAt) : NaN;
    });
    const updatedAt = sourceTimes.length > 0 && sourceTimes.every(Number.isFinite)
      ? new Date(Math.min(...sourceTimes)).toISOString()
      : null;

    return {
      bestBeach,
      bestForecast: headlines.find(({ condition }) => condition.beachId === bestBeach?.beachId)?.forecast,
      beaches: [...open, ...closed],
      updatedAt,
    };
  } catch (err) {
    // Next.js render-control errors (dynamic usage from the page report's connection()) must reach Next, not the log.
    unstable_rethrow(err);
    logCitySurfReportError(err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Cached public entry point
// ---------------------------------------------------------------------------

/**
 * Get a recent surf report summary for a city.
 *
 * Not wrapped in unstable_cache: Next.js would lower the calling ISR page's
 * window to the cache window, and a cached copy under an ISR page stacks ages.
 * The /{state}/{city} hub (app/beaches/[country]/[state]/[city]) owns the window.
 * Returns null when no forecast data is available so the UI degrades gracefully.
 */
export async function getCitySurfReport(
  cityName: string,
  stateSlug: string,
  acceptedBeachIds?: string[],
  islandSlug?: string,
  scope?: CityReportPageScope,
): Promise<CitySurfReportSummary | null> {
  const beachIdsKey = acceptedBeachIds ? [...acceptedBeachIds].sort().join(",") : null;
  const pageIdsKey = scope?.pageBeachIds.join(",") ?? null;
  return getCachedCitySurfReport(cityName, stateSlug, islandSlug ?? null, beachIdsKey, pageIdsKey, scope?.includeAllPageBeaches ?? false);
}

const getCachedCitySurfReport = cache(async (
  cityName: string,
  stateSlug: string,
  islandSlug: string | null,
  beachIdsKey: string | null,
  pageIdsKey: string | null,
  includeAllPageBeaches: boolean,
): Promise<CitySurfReportSummary | null> => {
  if (islandSlug && beachIdsKey === null) return null;
  return fetchCitySurfReport(
    cityName,
    stateSlug,
    beachIdsKey === null ? undefined : beachIdsKey ? beachIdsKey.split(",") : [],
    pageIdsKey ? pageIdsKey.split(",") : undefined,
    includeAllPageBeaches,
  );
});
