"use server";

import { createPublicReadClient } from "@/lib/supabase/server";
import { rankBeaches } from "@/lib/recommendations/selection";
import { parseLocationFromSlug } from "@/lib/utils/location-slug";
import {
  getDirectionDegrees,
  parseFloatSafe,
  parseWaveHeightRange,
  parseWindSpeed,
} from "@/lib/utils/number-parsing";
import {
  CALM_MPH,
  windRelation,
  type WindRelation,
} from "@/lib/analyzers/wind-analyzer";
import {
  resolveWindOrientation,
  type WindOrientationSource,
} from "@/lib/domains/shared/wind-orientation";
import type {
  BeginnerConditionsBadge,
  BeginnerConditionStatus,
  BeginnerBeachWithEditorial,
  BeginnerCityEditorial,
  RightNowConditions,
  MetricStatus,
  ConditionMetric,
  ConditionMetricWithIcon,
  BeginnerVerdictRating,
} from "@/types/beginner";
import type { BeginnerNotesContent } from "@/types/editorial-content";
import { getOptimizedImageUrl } from "@/lib/image-proxy";
import {
  CURRENT_CONDITIONS_TOLERANCE_MS,
  currentHourForecastRow,
} from "@/lib/services/current-conditions/current-row";
import { rateForecastHourDetails } from "@/lib/services/discovery/window-selector/hour-rating";
import { TIDE_OUTSIDE_BAND_EFFECT_CODE } from "@/lib/domains/scoring/tide-swing";
import { RATING_BEACH_COLUMNS } from "@/lib/services/discovery/window-selector/window-scorer";
import { isFallbackForecastRow } from "@/lib/utils/forecast-row-source";
import { SCORE_THRESHOLDS } from "@/lib/utils/score-color-utils";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";
import {
  evaluateBeginnerWindow,
  type BeginnerWindowEvaluation,
} from "@/lib/beginner/beginner-window-evaluator";
import {
  communityPhotoTargetKey,
  getResolvedSpotPhotoMap,
  type ResolvedSpotPhoto,
} from "@/lib/community-photos";

// ================================================
// Internal Helpers
// ================================================

interface BeginnerBeachRankingMeta {
  id: string;
  name: string;
  slug: string | null;
  timezone: string | null;
  average_rating: number | null;
  review_count?: number | null;
  break_type: string | null;
  skill_level: string | null;
  features: string[] | null;
  preference_model: unknown;
  preferred_tide_ft_min: number | null;
  preferred_tide_ft_max: number | null;
  wind_offshore_deg: number | null;
  wind_offshore_tol_deg: number | null;
  aspect_deg: number | null;
  learned_conditions: unknown;
}

interface BeginnerForecastForRanking {
  beach_id: string;
  wave_height: string | null;
  wind_speed: string | null;
  wind_direction: string | null;
  wind_direction_deg: number | null;
  tide_status: string | null;
  tide_height: string | null;
  forecast_at: string | null;
}

interface BeginnerBeachSort {
  conditionPriority: number;
  fitPriority: number;
  editorialPriority: number;
  rating: number;
  reviewCount: number;
  name: string;
}

function escapeLikePattern(pattern: string): string {
  return pattern.replace(/[%_]/g, "\\$&");
}

function cityNameFromSlug(citySlug: string): string {
  return parseLocationFromSlug(citySlug);
}

function readRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readBeginnerFit(preferenceModel: unknown): string | null {
  const preference = readRecord(preferenceModel);
  const beginnerWindow = readRecord(preference?.beginner_window);
  const fit = beginnerWindow?.beginner_fit;
  return typeof fit === "string" ? fit.toLowerCase() : null;
}

function getBeginnerFitPriority(beach: BeginnerBeachRankingMeta): number {
  const beginnerFit = readBeginnerFit(beach.preference_model);
  if (beginnerFit === "primary") return 0;
  if (beginnerFit === "conditional") return 1;
  if (beginnerFit === "no") return 4;

  const skillLevel = beach.skill_level?.toLowerCase() ?? "";
  const features = (beach.features ?? []).join(" ").toLowerCase();
  if (skillLevel.includes("beginner") || features.includes("beginner")) {
    return 1;
  }
  if (skillLevel.includes("longboard")) return 2;
  return 3;
}

function parseWaveHeightMaxOrNull(waveHeight: string | null): number | null {
  if (!waveHeight) return null;
  const range = parseWaveHeightRange(waveHeight);
  if (range) return range.max;
  const parsed = parseFloatSafe(waveHeight, Number.NaN);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseWindSpeedOrNull(windSpeed: string | null): number | null {
  const parsed = parseWindSpeed(windSpeed, Number.NaN);
  return Number.isFinite(parsed) ? parsed : null;
}

interface BeginnerWind {
  speedMph: number | null;
  relation: WindRelation | null;
  /** Calm, or a direction judged against the beach. Unknown wind stays out of every verdict. */
  known: boolean;
}

function readBeginnerWind(
  beach: WindOrientationSource,
  forecast: {
    wind_speed?: string | null;
    wind_direction?: string | null;
    wind_direction_deg?: number | null;
  },
): BeginnerWind {
  const speedMph = parseWindSpeedOrNull(forecast.wind_speed ?? null);
  const relation = windRelation(
    getDirectionDegrees(forecast.wind_direction_deg, forecast.wind_direction),
    resolveWindOrientation(beach),
  );
  const known = speedMph != null && (speedMph <= CALM_MPH || relation != null);
  return { speedMph, relation, known };
}

function parseTideHeightOrNull(tideHeight: string | null): number | null {
  const parsed = parseFloatSafe(tideHeight, Number.NaN);
  return Number.isFinite(parsed) ? parsed : null;
}

/** The rows that can describe the current hour, for `currentHourForecastRow` to choose from. */
function currentHourRange(now: Date): { from: string; to: string } {
  const reachMs = CURRENT_CONDITIONS_TOLERANCE_MS + 60 * 60 * 1000;
  return {
    from: new Date(now.getTime() - reachMs).toISOString(),
    to: new Date(now.getTime() + reachMs).toISOString(),
  };
}

async function getCurrentForecastMap(
  supabase: ReturnType<typeof createPublicReadClient>,
  beachIds: string[],
): Promise<Map<string, BeginnerForecastForRanking>> {
  if (beachIds.length === 0) return new Map();

  const now = new Date();
  const { from, to } = currentHourRange(now);
  const { data: forecasts } = await supabase
    .from("enhanced_forecasts")
    .select("beach_id, wave_height, wind_speed, wind_direction, wind_direction_deg, tide_status, tide_height, forecast_at")
    .in("beach_id", beachIds)
    .gte("forecast_at", from)
    .lt("forecast_at", to)
    .order("forecast_at", { ascending: false });

  const forecastMap = new Map<string, BeginnerForecastForRanking>();
  const rowsByBeach = new Map<string, BeginnerForecastForRanking[]>();
  for (const forecast of (forecasts ?? []) as BeginnerForecastForRanking[]) {
    const rows = rowsByBeach.get(forecast.beach_id);
    if (rows) rows.push(forecast);
    else rowsByBeach.set(forecast.beach_id, [forecast]);
  }
  for (const [beachId, rows] of rowsByBeach) {
    const current = currentHourForecastRow(rows, now);
    if (current) forecastMap.set(beachId, current);
  }

  return forecastMap;
}

function getConditionPriority(
  beach: BeginnerBeachRankingMeta,
  forecast: BeginnerForecastForRanking | undefined,
): number {
  if (!forecast) return 2;

  const waveHeightFtMax = parseWaveHeightMaxOrNull(forecast.wave_height);
  const wind = readBeginnerWind(beach, forecast);
  const tideHeightFt = parseTideHeightOrNull(forecast.tide_height);
  const evaluation = evaluateBeginnerWindow({
    beach,
    waveHeightFtMax,
    windSpeedMph: wind.known ? wind.speedMph : null,
    tideStatus: forecast.tide_status,
    tideHeightFt,
    forecastAt: forecast.forecast_at,
    timezone: beach.timezone,
  });

  if (!evaluation.applies) return 2;
  if (evaluation.rating === "ideal") return 0;
  if (evaluation.rating === "acceptable") return 1;
  if (evaluation.rating === "unknown") return 2;
  return 3;
}

function buildBeginnerBeachSort(
  beach: BeginnerBeachRankingMeta,
  forecast: BeginnerForecastForRanking | undefined,
  hasEditorial = false,
): BeginnerBeachSort {
  return {
    conditionPriority: getConditionPriority(beach, forecast),
    fitPriority: getBeginnerFitPriority(beach),
    editorialPriority: hasEditorial ? 0 : 1,
    rating: beach.average_rating ?? 0,
    reviewCount: beach.review_count ?? 0,
    name: beach.name,
  };
}

function compareBeginnerBeachSort(
  a: BeginnerBeachSort,
  b: BeginnerBeachSort,
): number {
  if (a.conditionPriority !== b.conditionPriority) {
    return a.conditionPriority - b.conditionPriority;
  }
  if (a.fitPriority !== b.fitPriority) return a.fitPriority - b.fitPriority;
  if (a.editorialPriority !== b.editorialPriority) {
    return a.editorialPriority - b.editorialPriority;
  }
  if (a.rating !== b.rating) return b.rating - a.rating;
  if (a.reviewCount !== b.reviewCount) return b.reviewCount - a.reviewCount;
  return a.name.localeCompare(b.name);
}

async function findTopBeginnerBeach(
  supabase: ReturnType<typeof createPublicReadClient>,
  citySlug: string,
  stateSlug: string,
): Promise<BeginnerBeachRankingMeta | null> {
  const cityName = cityNameFromSlug(citySlug);
  const escapedCity = escapeLikePattern(cityName);
  const normalizedState = stateSlug.toUpperCase();

  const { data, error } = await supabase
    .from("beaches")
    .select(
      `${RATING_BEACH_COLUMNS}, average_rating, features, preference_model`,
    )
    .or(
      `city.ilike.%${escapedCity}%,city.ilike.%${escapeLikePattern(citySlug)}%`,
    )
    .eq("state", normalizedState)
    .or("is_private.is.null,is_private.eq.false")
    .or("skill_level.ilike.%beginner%,skill_level.ilike.%longboard%")
    .order("average_rating", { ascending: false, nullsFirst: false });

  if (error || !data || data.length === 0) return null;

  const beaches = data as unknown as BeginnerBeachRankingMeta[];
  const forecastMap = await getCurrentForecastMap(
    supabase,
    beaches.map((beach) => beach.id),
  );

  const rankedBeaches = await rankBeaches(beaches, {
    compare: (left, right) => compareBeginnerBeachSort(
      buildBeginnerBeachSort(left, forecastMap.get(left.id)),
      buildBeginnerBeachSort(right, forecastMap.get(right.id)),
    ),
  });
  return rankedBeaches[0] ?? null;
}

async function getCurrentForecast(
  supabase: ReturnType<typeof createPublicReadClient>,
  beachId: string,
): Promise<EnhancedForecastEntity | null> {
  const now = new Date();
  const { from, to } = currentHourRange(now);
  const { data, error } = await supabase
    .from("enhanced_forecasts")
    .select("*")
    .eq("beach_id", beachId)
    .gte("forecast_at", from)
    .lt("forecast_at", to)
    .order("forecast_at", { ascending: false });

  if (error || !data) return null;
  return currentHourForecastRow(data as unknown as EnhancedForecastEntity[], now);
}

function parseWaveHeightMax(waveHeight: string | null): number {
  return parseWaveHeightMaxOrNull(waveHeight) ?? 0;
}

function formatWaveHeight(waveHeight: string | null): string {
  if (!waveHeight) return "N/A";
  const trimmed = waveHeight.trim();
  if (/ft|feet/i.test(trimmed)) return trimmed;
  return `${trimmed} ft`;
}

/** Direction is shown only when it was judged against the beach; otherwise a plain speed. */
function formatWind(
  speed: number | null,
  windDirection: string | null,
): string | null {
  if (speed == null) return null;
  const dir = windDirection ? windDirection.trim() : "";
  if (speed === 0) return "Calm";
  const dirLabel = dir ? ` ${dir.toLowerCase()}` : "";
  return `${Math.round(speed)} mph${dirLabel}`;
}

function formatWaterTemp(waterTemp: string | null): string {
  if (!waterTemp) return "N/A";
  const temp = parseFloatSafe(waterTemp, 0);
  if (temp === 0) return "N/A";
  if (/[F\u00B0]/i.test(waterTemp)) return waterTemp.trim();
  return `${Math.round(temp)}\u00B0F`;
}

const STATUS_ORDER: readonly BeginnerConditionStatus[] = ["great", "fair", "challenging"];

/**
 * The shared rating for a beginner decides. A beach with its own learner window (size, tide, time
 * of day) can only lower that, never lift it. Null when the hour has no surf to rate.
 */
function determineConditionStatus(
  forecast: EnhancedForecastEntity,
  beach: BeginnerBeachRankingMeta,
  beginnerWindow: BeginnerWindowEvaluation,
): { status: BeginnerConditionStatus | null; wrongTide: boolean } {
  if (isFallbackForecastRow(forecast) || parseWaveHeightMaxOrNull(forecast.wave_height) === null) {
    return { status: null, wrongTide: false };
  }
  const { score, appliedEffects } = rateForecastHourDetails(forecast, beach as unknown as Beach, "beginner");
  const rated: BeginnerConditionStatus =
    score >= SCORE_THRESHOLDS.GOOD ? "great" : score >= SCORE_THRESHOLDS.RIDEABLE ? "fair" : "challenging";
  const learner: BeginnerConditionStatus =
    beginnerWindow.rating === "poor"
      ? "challenging"
      : beginnerWindow.rating === "acceptable" || beginnerWindow.rating === "unknown"
        ? "fair"
        : "great";
  return {
    status: STATUS_ORDER[Math.max(STATUS_ORDER.indexOf(rated), STATUS_ORDER.indexOf(learner))],
    wrongTide: appliedEffects.includes(TIDE_OUTSIDE_BAND_EFFECT_CODE),
  };
}

/** The page's yes, maybe or no says the same thing as its badge. */
const STATUS_VERDICT: Record<BeginnerConditionStatus, BeginnerVerdictRating> = {
  great: "ideal",
  fair: "acceptable",
  challenging: "poor",
};

function statusToLabel(status: BeginnerConditionStatus): string {
  switch (status) {
    case "great":
      return "Great for Beginners Today";
    case "fair":
      return "Fair for Beginners";
    case "challenging":
      return "Not Ideal for Beginners Today";
  }
}

function getCrowdEstimate(): { value: string; status: MetricStatus } {
  const now = new Date();
  const dayOfWeek = now.getDay();
  const hour = now.getHours();
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

  if (isWeekend) {
    if (hour < 8) return { value: "Light", status: "good" };
    if (hour < 12) return { value: "Crowded", status: "warning" };
    return { value: "Moderate", status: "caution" };
  }
  if (hour < 9) return { value: "Empty", status: "good" };
  if (hour < 15) return { value: "Light", status: "good" };
  return { value: "Moderate", status: "caution" };
}

function getWaveHeightMetric(waveHeight: string | null): ConditionMetric {
  const maxHeight = parseWaveHeightMax(waveHeight);
  const value = formatWaveHeight(waveHeight);
  if (maxHeight < 3)
    return { value, label: "Ideal for learning", status: "good" };
  if (maxHeight <= 4)
    return { value, label: "Slightly challenging", status: "caution" };
  return { value, label: "Too large for beginners", status: "warning" };
}

function applyBeginnerWindowMetric(
  metric: ConditionMetric,
  status: BeginnerWindowEvaluation["statuses"][keyof BeginnerWindowEvaluation["statuses"]],
  label: string,
): ConditionMetric {
  if (status === "ideal") return { ...metric, label, status: "good" };
  if (status === "acceptable") return { ...metric, label, status: "caution" };
  if (status === "poor") return { ...metric, label, status: "warning" };
  return { ...metric, label, status: "caution" };
}

function getWindMetric(
  wind: BeginnerWind,
  value: string | null,
): ConditionMetric | undefined {
  const speed = wind.speedMph;
  if (!wind.known || speed == null || value == null) return undefined;
  // Speed alone can't say the surface is clean; that needs direction and beach orientation.
  if (speed < 8) return { value, label: "Light wind", status: "good" };
  if (speed <= 15)
    return {
      value,
      label: wind.relation === "offshore" ? "Offshore breeze" : "Moderate chop",
      status: "caution",
    };
  return { value, label: "Choppy - not ideal", status: "warning" };
}

function getWaterTempMetric(waterTemp: string | null): ConditionMetricWithIcon {
  const temp = parseFloatSafe(waterTemp, 0);
  const value = formatWaterTemp(waterTemp);
  if (temp >= 65)
    return { value, label: "Warm", status: "good", icon: "thermometer-sun" };
  if (temp >= 55)
    return {
      value,
      label: "Cool - wetsuit recommended",
      status: "caution",
      icon: "thermometer",
    };
  if (temp > 0)
    return {
      value,
      label: "Cold - full wetsuit required",
      status: "warning",
      icon: "thermometer-snowflake",
    };
  return {
    value,
    label: "Temperature unavailable",
    status: "good",
    icon: "thermometer",
  };
}

function getTideMetric(
  tideStatus: string | null,
  tideHeight: string | null,
  beginnerWindow: BeginnerWindowEvaluation | null = null,
): ConditionMetric {
  const height = tideHeight ? tideHeight.trim() : "";
  const status = tideStatus ? tideStatus.trim() : "Unknown";
  const heightDisplay = height ? ` (${height})` : "";
  const metric: ConditionMetric = {
    value: `${status}${heightDisplay}`,
    label: status,
    status: "good",
  };

  if (!beginnerWindow?.applies) return metric;
  return applyBeginnerWindowMetric(
    metric,
    beginnerWindow.statuses.tide,
    beginnerWindow.labels.tide,
  );
}

function generateSummary(
  status: BeginnerConditionStatus | null,
  waveStatus: MetricStatus,
  windStatus: MetricStatus | null,
  crowdStatus: MetricStatus,
  tideStatus: MetricStatus,
): string {
  // Missing wind (null) is left out: it neither blocks nor earns "clean".
  const statuses = [waveStatus, windStatus, crowdStatus, tideStatus].filter(
    (s): s is MetricStatus => s !== null,
  );
  if (status === "challenging" || statuses.includes("warning"))
    return "Consider waiting for conditions to improve";
  if (status === "great" && statuses.every((s) => s === "good"))
    return windStatus === null
      ? "Small, early, and low-to-mid tide - a strong learner window"
      : "Small, clean, early, and low-to-mid tide - a strong learner window";
  return "Decent learner setup, but check the details before paddling out";
}

// ================================================
// Public Server Actions
// ================================================

/**
 * Combined fetch for badge + right-now conditions.
 * Uses a single beach lookup + single forecast query instead of duplicating.
 */
export async function getBeginnerConditionsData(
  citySlug: string,
  stateSlug: string,
): Promise<{
  badge: BeginnerConditionsBadge | null;
  rightNow: RightNowConditions | null;
}> {
  try {
    const supabase = createPublicReadClient();
    const beach = await findTopBeginnerBeach(supabase, citySlug, stateSlug);
    if (!beach) return { badge: null, rightNow: null };

    const forecast = await getCurrentForecast(supabase, beach.id);
    if (!forecast) return { badge: null, rightNow: null };

    // Badge
    const beginnerWaveHeightMax = parseWaveHeightMaxOrNull(
      forecast.wave_height ?? null,
    );
    const wind = readBeginnerWind(beach, forecast);
    const judgedWindMph = wind.known ? wind.speedMph : null;
    const windReading = formatWind(
      wind.speedMph,
      wind.relation ? (forecast.wind_direction ?? null) : null,
    );
    const tideHeightNum = parseTideHeightOrNull(forecast.tide_height ?? null);
    const beginnerWindow = evaluateBeginnerWindow({
      beach,
      waveHeightFtMax: beginnerWaveHeightMax,
      windSpeedMph: judgedWindMph,
      tideStatus: forecast.tide_status,
      tideHeightFt: tideHeightNum,
      forecastAt: forecast.forecast_at,
      timezone: beach.timezone,
    });
    const { status, wrongTide } = determineConditionStatus(forecast, beach, beginnerWindow);

    const badge: BeginnerConditionsBadge | null = status && {
      status,
      statusLabel: statusToLabel(status),
      waveHeight: formatWaveHeight(forecast.wave_height ?? null),
      wind: windReading,
      waterTemp: formatWaterTemp(forecast.water_temp ?? null),
      spotName: beach.name,
      spotSlug: beach.slug ?? "",
    };

    // Right Now
    const rawWaveHeightMetric = getWaveHeightMetric(forecast.wave_height);
    const waveHeightMetric = beginnerWindow.applies
      ? applyBeginnerWindowMetric(
          rawWaveHeightMetric,
          beginnerWindow.statuses.wave,
          beginnerWindow.labels.wave,
        )
      : rawWaveHeightMetric;
    const rawWindMetric = getWindMetric(wind, windReading);
    const windMetric = rawWindMetric && beginnerWindow.applies
      ? applyBeginnerWindowMetric(
          rawWindMetric,
          beginnerWindow.statuses.wind,
          beginnerWindow.labels.wind,
        )
      : rawWindMetric;
    const waterTempMetric = getWaterTempMetric(forecast.water_temp ?? null);
    const learnerTideMetric = getTideMetric(
      forecast.tide_status ?? null,
      forecast.tide_height ?? null,
      beginnerWindow,
    );
    // The learner window reads the tide stage; the rating's tide limit is what made this hour a skip.
    const tideMetric: ConditionMetric = wrongTide
      ? { ...learnerTideMetric, label: "Outside this beach's tide range", status: "warning" }
      : learnerTideMetric;
    const crowdEstimate = getCrowdEstimate();
    const crowdMetric: ConditionMetric = {
      value: crowdEstimate.value,
      label: crowdEstimate.value,
      status: crowdEstimate.status,
    };

    const rightNow: RightNowConditions = {
      spotId: beach.id,
      spotName: beach.name,
      spotSlug: beach.slug ?? "",
      metrics: {
        waveHeight: waveHeightMetric,
        ...(windMetric ? { wind: windMetric } : {}),
        waterTemp: waterTempMetric,
        tide: tideMetric,
        crowd: crowdMetric,
      },
      beginnerVerdict: {
        rating:
          status === null || (beginnerWindow.rating === "unknown" && status === "fair")
            ? "unknown"
            : STATUS_VERDICT[status],
        reasons: [
          {
            factor: "Wave size",
            detail: beginnerWindow.applies
              ? beginnerWindow.labels.wave
              : waveHeightMetric.label,
          },
          ...(windMetric
            ? [
                {
                  factor: "Wind" as const,
                  detail: beginnerWindow.applies
                    ? beginnerWindow.labels.wind
                    : windMetric.label,
                },
              ]
            : []),
          {
            factor: "Tide",
            detail: tideMetric.label,
          },
          {
            factor: "Time window",
            detail: beginnerWindow.applies
              ? beginnerWindow.labels.time
              : "Verify the current window before leaving",
          },
        ],
      },
      summary: generateSummary(
        status,
        waveHeightMetric.status,
        windMetric?.status ?? null,
        crowdMetric.status,
        tideMetric.status,
      ),
      lastUpdated: forecast.updated_at || new Date().toISOString(),
    };

    return { badge, rightNow };
  } catch (error) {
    console.error("[getBeginnerConditionsData] Error:", error);
    return { badge: null, rightNow: null };
  }
}

export async function getBeginnerBeachesWithEditorial(
  citySlug: string,
  stateSlug: string,
): Promise<BeginnerBeachWithEditorial[]> {
  try {
    const supabase = createPublicReadClient();
    const cityName = cityNameFromSlug(citySlug);
    const escapedCity = escapeLikePattern(cityName);
    const normalizedState = stateSlug.toUpperCase();

    const { data: beaches, error } = await supabase
      .from("beaches")
      .select(
        `
        id, name, slug, city, state, timezone, average_rating, review_count,
        skill_level, break_type, features, preference_model,
        preferred_tide_ft_min, preferred_tide_ft_max,
        wind_offshore_deg, wind_offshore_tol_deg, aspect_deg, learned_conditions,
        beach_editorial_content!left ( content_type, content ),
        beach_photos!left ( image_url )
      `,
      )
      .or(
        `city.ilike.%${escapedCity}%,city.ilike.%${escapeLikePattern(citySlug)}%`,
      )
      .eq("state", normalizedState)
      .or("is_private.is.null,is_private.eq.false")
      .or("skill_level.ilike.%beginner%,skill_level.ilike.%longboard%")
      .order("average_rating", { ascending: false, nullsFirst: false });

    if (error || !beaches || beaches.length === 0) return [];

    const beachRows = await rankBeaches(
      beaches as BeginnerBeachRankingMeta[],
      { compare: () => 0 },
    );
    if (beachRows.length === 0) return [];
    const forecastMap = await getCurrentForecastMap(
      supabase,
      beachRows.map((beach) => beach.id),
    );
    let communityPhotoMap = new Map<string, ResolvedSpotPhoto[]>();
    try {
      communityPhotoMap = await getResolvedSpotPhotoMap({
        targets: beachRows.map((beach) => ({
          type: "beach" as const,
          id: beach.id,
        })),
        limitPerTarget: 1,
      });
    } catch (error) {
      console.error("[getBeginnerBeachesWithEditorial] Photo resolver error:", {
        message: error instanceof Error ? error.message : "Unknown error",
      });
    }

    const enriched = beachRows.map((beach: any) => {
      const editorialRows = Array.isArray(beach.beach_editorial_content)
        ? beach.beach_editorial_content
        : [];
      const beginnerNotesRow = editorialRows.find(
        (e: any) => e.content_type === "beginner_notes",
      );
      const content = beginnerNotesRow?.content as
        | BeginnerNotesContent
        | undefined;

      let editorial: BeginnerBeachWithEditorial["editorial"] = null;
      if (content?.why_beginners_love_it && content?.logistics) {
        editorial = {
          whyBeginnersLoveIt: content.why_beginners_love_it,
          logistics: {
            parking: content.logistics.parking ?? "",
            walkDistance: content.logistics.walk_distance ?? "",
            lifeguards: content.logistics.lifeguards ?? false,
            bestHours: content.logistics.best_hours ?? "",
            facilities: content.logistics.facilities ?? "",
          },
          description: content.description ?? "",
        };
      }

      // Pick first available beach photo
      const photoRows = Array.isArray(beach.beach_photos)
        ? beach.beach_photos
        : [];
      const firstPhoto = photoRows.find((p: any) => p.image_url);
      const resolvedPhoto = communityPhotoMap.get(
        communityPhotoTargetKey({ type: "beach", id: beach.id }),
      )?.[0];
      const rawPhotoUrl =
        resolvedPhoto?.thumbUrl ??
        resolvedPhoto?.imageUrl ??
        firstPhoto?.image_url ??
        null;
      const photoUrl = rawPhotoUrl ? getOptimizedImageUrl(rawPhotoUrl) : null;
      const forecast = forecastMap.get(beach.id);

      return {
        beach: {
          id: beach.id,
          name: beach.name,
          slug: beach.slug ?? "",
          city: beach.city ?? null,
          state: beach.state ?? null,
          rating: beach.average_rating ?? 0,
          reviewCount: beach.review_count ?? 0,
          skillLevel: beach.skill_level ?? "beginner",
          breakType: beach.break_type ?? "",
          currentWaveHeight: forecast?.wave_height
            ? formatWaveHeight(forecast.wave_height)
            : null,
          editorial,
          photoUrl,
        },
        sort: buildBeginnerBeachSort(beach, forecast, editorial !== null),
      };
    });
    const ranked = await rankBeaches(
      enriched.map((candidate) => ({
        id: candidate.beach.id,
        candidate,
      })),
      { compare: (left, right) => compareBeginnerBeachSort(left.candidate.sort, right.candidate.sort) },
    );
    return ranked.map(({ candidate }) => candidate.beach);
  } catch (error) {
    console.error("[getBeginnerBeachesWithEditorial] Error:", error);
    return [];
  }
}

export async function getBeginnerCityEditorial(
  citySlug: string,
  stateSlug: string,
): Promise<BeginnerCityEditorial | null> {
  try {
    const supabase = createPublicReadClient();

    // Try beginner-specific editorial first
    const { data: beginnerData } = await supabase
      .from("city_editorial_content")
      .select("*")
      .eq("city_slug", citySlug)
      .eq("state_slug", stateSlug)
      .eq("intent", "beginner")
      .limit(1);

    let row: any = beginnerData?.[0] ?? null;

    // Fallback to general editorial
    if (!row) {
      const { data: generalData } = await supabase
        .from("city_editorial_content")
        .select("*")
        .eq("city_slug", citySlug)
        .eq("state_slug", stateSlug)
        .is("intent", null)
        .limit(1);

      row = generalData?.[0] ?? null;
    }

    if (!row) return null;

    const sessionTiming =
      typeof row.session_timing === "string"
        ? JSON.parse(row.session_timing)
        : row.session_timing || [];
    const quickLinks =
      typeof row.quick_links === "string"
        ? JSON.parse(row.quick_links)
        : row.quick_links || [];

    return {
      id: row.id,
      citySlug: row.city_slug,
      stateSlug: row.state_slug,
      cityName: (row.city_name || "").trim() || cityNameFromSlug(citySlug),
      regionLabel: row.region_label || "",
      description: row.description || [],
      sessionTiming,
      quickLinks,
      planningChecklist: row.planning_checklist || [],
    };
  } catch (error) {
    console.error("[getBeginnerCityEditorial] Error:", error);
    return null;
  }
}
