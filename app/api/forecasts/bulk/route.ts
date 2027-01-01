import { getLocalDateFormatter } from "@/lib/services/discovery/window-selector/time-slot-utils";
import { beachTideBand } from "@/lib/services/discovery/window-selector/condition-limit";
import { tideWindowForRows } from "@/lib/services/discovery/hourly-bridge-rows";
import { loadTideSeriesByBeach, type TideSeriesClient } from "@/lib/services/tide-series-loader";
import { recommendBoard, type RecommendedBoard } from "@/lib/scoring/personal-board";
import { conditionLabelForVerdict, recommendationLabelForVerdict } from "@/lib/recommendations/canonical-decision/engine";
import type { CanonicalDecisionReasonCode } from "@/lib/recommendations/canonical-decision/types";
import { lightMetadata } from "@/lib/services/discovery/daylight-eligibility";
import { resolveBulkWaterQuality } from '@/lib/services/forecast/bulk-water-quality';
import { fetchBulkDecisionContext, bulkSessionDecision, bulkRecommendationLabel, bulkRowLight, type BulkDecisionContext } from '@/lib/services/forecast/bulk-decision-context';
import { resolveWaterQualityHolds } from '@/lib/recommendations/major-event-hold/water-quality';
import type { NextRequest, NextResponse } from "next/server";
import {
  createValidationError,
  createSuccessResponse,
  handleApiError,
  withAuth,
  withRateLimit,
  type OptionalAuthContext,
  withNoStore,
} from "@/lib/middleware/api-wrappers";
import {
  sanitizeBulkForecastForMajorEventHold,
  type BulkForecastCandidateBinding,
  type BulkForecastResponseLike,
  type SanitizedBulkForecastResponse,
} from "@/lib/recommendations/major-event-hold/adapters/bulk-forecast";
import { evaluateMajorEventHoldCandidates } from "@/lib/recommendations/major-event-hold/service";
import type { RecommendationAvailability } from "@/lib/recommendations/major-event-hold/types";
import { applyV51DisplayOverrideToForecasts } from "@/lib/services/forecast/v5-display-gate";
import { rateForecastHour } from "@/lib/services/discovery/window-selector/hour-rating";
import { scoreWindowConditionScore } from "@/lib/services/discovery/window-selector/window-scorer";
import { getSkillLevelOrDefault, parseSkillLevel } from "@/lib/domains/user-preferences/skill-level";
import {
  resolveSelectedHourDisplay,
  resolveTodayHeadline,
  type ForecastDisplay,
} from "@/lib/services/forecast/today-headline";
import { extractForecastDate } from "@/lib/utils/forecast-at-adapter";
import { isFallbackForecastRow } from "@/lib/utils/forecast-row-source";
import {
  resolveDisplaySwell,
  type DisplaySwell,
  type DisplaySwellWindow,
} from "@/lib/domains/conditions/display-swell";
import {
  BULK_FORECAST_SELECT,
  currentHourForecastRow,
  fetchBulkForecastRowsWithV51Display,
  modelForecastRow,
  resolveForecastFetchWindow,
} from "@/lib/services/forecast/map-current-forecast";
import type { RecommendationLabel } from "@/lib/scoring";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type { Beach } from "@/types/database";
import type { Database } from "@/types/database.generated";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  conditionSummaryFromScore,
  interpolateSwellPartition,
  MAX_TIMELINE_FIELD_BEACHES,
  rowToSwellPartition,
  type ConditionSummary,
  type HourlySwellTimeline,
  type SwellPartition,
} from "@/lib/domains/conditions/map-forecast";

import { resolveMajorEventHoldBoundary, withDisplayHoldCoverage } from "@/lib/recommendations/major-event-hold/adapters/shared";
import { getClientIdentifier } from "@/lib/middleware/api-wrappers/rate-limit-wrapper";
import { withBulkForecastSlot, bulkForecastShedResponse, FORECAST_BULK_DEADLINE_MS } from "@/lib/api/bulk-forecast-guard";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

export const dynamic = 'force-dynamic';

const BULK_CANDIDATE_DURATION_MS = 3 * 60 * 60 * 1000;
const UNAVAILABLE_RECOMMENDATION: RecommendationAvailability = {
  state: "none",
  reasonCode: "hold_state_unavailable",
  holdEpoch: "hold-state-unavailable",
};

export type { SwellPartition, HourlySwellTimeline, ConditionSummary } from "@/lib/domains/conditions/map-forecast";

const emptyBulkForecastResponse = {
  forecasts: {},
  displayForecasts: {},
  todayHeadlines: {},
  waterTemps: {},
  isCalibrated: {},
  conditionScores: {},
  conditionSummaries: {},
  displaySwell: {},
  recommendationLabels: {},
  swellPartitions: {},
  swellPartitionTimeline: {},
};

const HOURLY_TIMELINE_SELECT =
  "beach_id, forecast_at, swell_height_om, swell_period_om, swell_direction_om, wave_direction_om, swell_1_height, swell_1_period, swell_1_direction, swell_2_height, swell_2_period, swell_2_direction, wind_wave_height, wind_wave_period, wind_wave_direction, wind_speed, wind_direction_deg" as const;

const SWELL_TIMELINE_HOUR_OFFSETS = [0, 3, 6, 9, 12] as const;
const HOURLY_SWELL_TIMELINE_HOUR_OFFSETS = Array.from(
  { length: 43 },
  (_, hourOffset) => hourOffset,
);
const DEFAULT_TIMELINE_HOURS = 48;
const MAX_TIMELINE_HOURS = 14 * 24;
const HOUR_MS = 60 * 60 * 1000;
const TIMELINE_ANCHOR_HOURS = 3;
const TIMELINE_ANCHOR_MS = TIMELINE_ANCHOR_HOURS * HOUR_MS;
const HOURLY_INTERPOLATION_SPAN_HOURS = 3;
const HOURLY_SAMPLE_HALO_MS = HOURLY_INTERPOLATION_SPAN_HOURS * HOUR_MS;
const ISO_TIMESTAMP_WITH_TIMEZONE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/;

interface HourlyTimelineWindow {
  start: Date;
  end: Date;
}

type HourlyTimelineWindowParseResult =
  | { window: HourlyTimelineWindow; error: null }
  | { window: null; error: string };

/**
 * GET /api/forecasts/bulk
 * Fetches current wave height forecasts for multiple beaches in a single request
 *
 * Security:
 * - Rate limited to prevent abuse of bulk data fetching
 * - Limited to 50 beaches per request
 *
 * Query params:
 * - beachIds: comma-separated list of beach IDs (required)
 * - timelineOnly=true: omit today-headline enrichment
 * - includeConditions=true: add safety-checked suitability scores to hourly partitions
 * - includeWaterQuality=true: add the per-beach `waterQuality` notice (live reads, as /api/surf/call)
 * - timelineLight=true (with includeConditions): add `hourlySwellTimeline.lightByBeach`, the daylight
 *   gate at the timeline's first hour and the next usable light (map region dots)
 *
 * Returns:
 * {
 *   success: true,
 *   data: {
 *     forecasts: {
 *       [beachId]: number | undefined
 *     },
 *     displayForecasts: {
 *       [beachId]: { label, minFt, maxFt, forecastAt, context } | undefined
 *     },
 *     todayHeadlines: {
 *       [beachId]: { label, minFt, maxFt, forecastAt, windowStart, windowEnd,
 *         displayWindowStart, displayWindowEnd, currentConditionsEnd? } | undefined
 *     }, // Additive best-window context; the web map does not consume this yet.
 *     waterTemps: {
 *       [beachId]: string | undefined
 *     },
 *     isCalibrated: { [beachId]: boolean },
 *     conditionScores: { [beachId]: number | undefined },
 *     conditionSummaries: {
 *       [beachId]: "EPIC" | "GOOD" | "FAIR" | "RIDEABLE" | "MEH" | "UNKNOWN"
 *     },
 *     displaySwell: {
 *       [beachId]: { periodSeconds, directionDeg, heightFt, source }
 *     },
 *     recommendationLabels: { [beachId]: "Worth it" | "Maybe" | "Skip" | null }
 *     safetyReasons: { [beachId]: CanonicalDecisionReasonCode | null } // set when the verdict is a safety override
 *     recommendationHolds: {
 *       [beachId]: "water_quality_hold" | "major_event_hold" | "hold_state_unavailable"
 *     }
 *     waterQuality?: { // only with includeWaterQuality=true; same shape as /api/surf/call data.waterQuality
 *       [beachId]: { status, source, countyKind?, checkedAt?, sampleDate?, rainAdvisory? } | null
 *     } // null = resolved clean; a missing field or beach = status not known
 *   }
 * }
 */
export { conditionSummaryFromScore } from "@/lib/domains/conditions/map-forecast";

function buildBulkCandidateBindings(
  response: BulkForecastResponseLike,
  selectedForecastAtByBeach: ReadonlyMap<string, string>
): BulkForecastCandidateBinding[] {
  const positiveBeachIds = new Set<string>();
  for (const [beachId, score] of Object.entries(response.conditionScores)) {
    if (typeof score === "number" && Number.isFinite(score)) {
      positiveBeachIds.add(beachId);
    }
  }
  for (const [beachId, summary] of Object.entries(response.conditionSummaries)) {
    if (summary !== undefined && summary !== "UNKNOWN") {
      positiveBeachIds.add(beachId);
    }
  }

  const bindings: BulkForecastCandidateBinding[] = [];
  for (const beachId of positiveBeachIds) {
    const startsAt = selectedForecastAtByBeach.get(beachId);
    const startsAtMs = startsAt ? Date.parse(startsAt) : NaN;
    if (!startsAt || !Number.isFinite(startsAtMs)) continue;
    const candidate = {
      candidateId: `bulk-forecast:${beachId}:${startsAt}`,
      beachId,
      startsAt,
      endsAt: new Date(startsAtMs + BULK_CANDIDATE_DURATION_MS).toISOString(),
    };
    bindings.push({ beachId, candidate });
  }
  return bindings;
}

async function sanitizeBulkResponse<TResponse extends BulkForecastResponseLike>(
  response: TResponse,
  selectedForecastAtByBeach: ReadonlyMap<string, string>,
  profileExperience: unknown,
  context?: BulkDecisionContext,
): Promise<SanitizedBulkForecastResponse<TResponse>> {
  const bindings = buildBulkCandidateBindings(response, selectedForecastAtByBeach);
  const candidates = bindings.map(({ candidate }) => candidate);
  const decisions = await evaluateMajorEventHoldCandidates({
    candidates: candidates.map((candidate) => {
      const headline = response.todayHeadlines?.[candidate.beachId];
      return withDisplayHoldCoverage(
        candidate,
        {
          start: headline?.displayWindowStart,
          end: headline?.displayWindowEnd,
          currentConditionsEnd: headline?.currentConditionsEnd,
        },
        { start: headline?.windowStart, end: headline?.windowEnd },
      );
    }),
    profileExperience,
    ...(context ? { applyWaterQualityHolds: true } : {}),
  }, context ? { resolveWaterQualityHolds: (rows) => resolveWaterQualityHolds(rows, { client: context.waterQuality }) } : undefined);
  const sanitized = sanitizeBulkForecastForMajorEventHold(
    response,
    bindings,
    candidates,
    decisions
  );
  if (!response.todayHeadlines) return sanitized;
  const todayHeadlines = { ...response.todayHeadlines };
  for (const [beachId, headline] of Object.entries(todayHeadlines)) {
    if (!headline) continue;
    const widened = Date.parse(headline.displayWindowEnd) > Date.parse(headline.windowEnd) ||
      Date.parse(headline.currentConditionsEnd ?? headline.windowEnd) > Date.parse(headline.windowEnd) ||
      Date.parse(headline.displayWindowStart) < Date.parse(headline.windowStart);
    if (!widened) continue;
    if (sanitized.recommendationHolds[beachId] || sanitized.recommendationAvailability.state === "none") {
      delete todayHeadlines[beachId];
    }
  }
  return { ...sanitized, todayHeadlines };
}


// Legacy `forecasts` field: keeps main's lower-bound reading so existing clients see no change.
function parseLegacyWaveHeight(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value.trim().toLowerCase() === "flat") return 0;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseIsoTimestampWithTimezone(value: string): number | null {
  const match = ISO_TIMESTAMP_WITH_TIMEZONE.exec(value);
  if (!match) return null;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction, zone] =
    match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const millisecond = Number((fraction ?? "").padEnd(3, "0").slice(0, 3));
  const localDate = new Date(0);
  localDate.setUTCFullYear(year, month - 1, day);
  localDate.setUTCHours(hour, minute, second, millisecond);

  if (
    localDate.getUTCFullYear() !== year ||
    localDate.getUTCMonth() !== month - 1 ||
    localDate.getUTCDate() !== day ||
    localDate.getUTCHours() !== hour ||
    localDate.getUTCMinutes() !== minute ||
    localDate.getUTCSeconds() !== second
  ) {
    return null;
  }

  if (zone !== "Z") {
    const offsetHours = Number(zone.slice(1, 3));
    const offsetMinutes = Number(zone.slice(4, 6));
    if (offsetHours > 14 || offsetMinutes > 59 || (offsetHours === 14 && offsetMinutes > 0)) {
      return null;
    }
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseHourlyTimelineWindow(
  searchParams: URLSearchParams,
  now: Date,
): HourlyTimelineWindowParseResult {
  const timelineHours = searchParams.get("timelineHours");
  if (timelineHours !== null && !/^\d+$/.test(timelineHours)) {
    return { window: null, error: "timelineHours must be a whole integer" };
  }
  const hours = timelineHours === null
    ? DEFAULT_TIMELINE_HOURS
    : Math.min(MAX_TIMELINE_HOURS, Math.max(1, Number(timelineHours)));

  const timelineStart = searchParams.get("timelineStart");
  const explicitStartMs = timelineStart === null
    ? null
    : parseIsoTimestampWithTimezone(timelineStart);
  if (timelineStart !== null && explicitStartMs === null) {
    return {
      window: null,
      error: "timelineStart must be an ISO-8601 timestamp with timezone",
    };
  }

  const startMs = explicitStartMs ?? Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  if (startMs % HOUR_MS !== 0) {
    return { window: null, error: "timelineStart must be aligned to an hour" };
  }
  const start = new Date(startMs);
  const end = new Date(startMs + hours * HOUR_MS);
  return { window: { start, end }, error: null };
}

function parseTimelineBeachIds(
  searchParams: URLSearchParams,
  requestedBeachIds: readonly string[],
): { beachIds: string[]; error: string | null } {
  const requestedBeachIdSet = new Set(requestedBeachIds);
  const timelineBeachIdsParam = searchParams.get("timelineBeachIds");
  if (
    timelineBeachIdsParam === null
    && requestedBeachIds.length > MAX_TIMELINE_FIELD_BEACHES
  ) {
    return {
      beachIds: [],
      error: `timelineBeachIds is required when beachIds includes more than ${MAX_TIMELINE_FIELD_BEACHES} beaches`,
    };
  }
  const timelineBeachIds = timelineBeachIdsParam === null
    ? [...requestedBeachIds]
    : Array.from(new Set(
        timelineBeachIdsParam
          .split(",")
          .map((beachId) => beachId.trim())
          .filter(Boolean),
      ));

  if (timelineBeachIds.length === 0) {
    return { beachIds: [], error: "timelineBeachIds must include at least one beach" };
  }
  if (timelineBeachIds.length > MAX_TIMELINE_FIELD_BEACHES) {
    return {
      beachIds: [],
      error: `timelineBeachIds supports at most ${MAX_TIMELINE_FIELD_BEACHES} beaches`,
    };
  }
  if (timelineBeachIds.some((beachId) => !requestedBeachIdSet.has(beachId))) {
    return {
      beachIds: [],
      error: "timelineBeachIds must be a subset of beachIds",
    };
  }

  return { beachIds: timelineBeachIds, error: null };
}

function timelineAnchorTimestamps(start: Date, end: Date): string[] {
  const firstAnchorMs = Math.floor(start.getTime() / TIMELINE_ANCHOR_MS)
    * TIMELINE_ANCHOR_MS;
  const finalAnchorMs = Math.ceil(end.getTime() / TIMELINE_ANCHOR_MS)
    * TIMELINE_ANCHOR_MS;
  const timestamps: string[] = [];

  for (
    let anchorMs = firstAnchorMs;
    anchorMs <= finalAnchorMs;
    anchorMs += TIMELINE_ANCHOR_MS
  ) {
    timestamps.push(new Date(anchorMs).toISOString());
  }

  return timestamps;
}

function forecastTimeMs(
  row: Pick<EnhancedForecastEntity, "forecast_at" | "forecast_date" | "forecast_time">
): number | null {
  const direct = Date.parse(String(row.forecast_at ?? ""));
  if (Number.isFinite(direct)) return direct;

  const fallback = Date.parse(
    `${row.forecast_date ?? ""}T${row.forecast_time ?? "00:00:00"}Z`
  );
  return Number.isFinite(fallback) ? fallback : null;
}

function nearestForecastRow(
  rows: EnhancedForecastEntity[],
  targetMs: number
): EnhancedForecastEntity | null {
  let best: EnhancedForecastEntity | null = null;
  let bestDelta = Infinity;
  let bestIsFuture = false;

  for (const row of rows) {
    const rowMs = forecastTimeMs(row);
    if (rowMs == null) continue;

    const delta = Math.abs(rowMs - targetMs);
    const isFuture = rowMs >= targetMs;
    if (
      delta < bestDelta ||
      (delta === bestDelta && isFuture && !bestIsFuture)
    ) {
      best = row;
      bestDelta = delta;
      bestIsFuture = isFuture;
    }
  }

  return best;
}

function buildSwellPartitionTimeline(
  rows: EnhancedForecastEntity[],
  now: Date,
  hourOffsets: readonly number[],
): Record<string, SwellPartition[]> {
  const rowsByBeach = Map.groupBy(rows, (row) => row.beach_id);

  const timeline: Record<string, SwellPartition[]> = {};
  const nowMs = now.getTime();

  rowsByBeach.forEach((beachRows, beachId) => {
    const partitions = hourOffsets.map((offsetHours) => {
      const targetMs = nowMs + offsetHours * 60 * 60 * 1000;
      const row = offsetHours === 0
        ? currentHourForecastRow(beachRows, now)
        : nearestForecastRow(beachRows, targetMs);
      return row ? rowToSwellPartition(row) : null;
    }).filter((partition): partition is SwellPartition => partition !== null);

    if (partitions.length > 0) {
      timeline[beachId] = partitions;
    }
  });

  return timeline;
}

function forecastAtMs(row: Pick<EnhancedForecastEntity, "forecast_at">): number | null {
  const value = Date.parse(String(row.forecast_at ?? ""));
  return Number.isFinite(value) ? value : null;
}

function partitionForTimelineHour(
  rowsByHour: ReadonlyMap<number, EnhancedForecastEntity>,
  hourMs: number,
  scores?: ReadonlyMap<EnhancedForecastEntity, number | null>,
  labelFor?: (row: EnhancedForecastEntity, at: Date) => RecommendationLabel | null,
): SwellPartition | null {
  const partition = (row: EnhancedForecastEntity, includeLabel = true): SwellPartition => {
    const score = scores?.get(row) ?? null;
    return {
      ...rowToSwellPartition(row),
      ...(scores ? {
        conditionScore: score,
        recommendationLabel: includeLabel ? labelFor?.(row, new Date(hourMs)) ?? null : null,
      } : {}),
    };
  };
  const exact = rowsByHour.get(hourMs);
  if (exact) return partition(exact);

  let previous: EnhancedForecastEntity | null = null;
  let next: EnhancedForecastEntity | null = null;
  for (
    let deltaHours = 1;
    deltaHours <= HOURLY_INTERPOLATION_SPAN_HOURS;
    deltaHours += 1
  ) {
    previous ??= rowsByHour.get(hourMs - deltaHours * HOUR_MS) ?? null;
    next ??= rowsByHour.get(hourMs + deltaHours * HOUR_MS) ?? null;
  }
  if (!previous || !next) return null;

  const previousMs = forecastAtMs(previous);
  const nextMs = forecastAtMs(next);
  if (
    previousMs == null
    || nextMs == null
    || nextMs <= previousMs
    || nextMs - previousMs > HOURLY_SAMPLE_HALO_MS
  ) {
    return null;
  }

  const interpolated = interpolateSwellPartition(
    partition(previous, false), partition(next, false), (hourMs - previousMs) / (nextMs - previousMs),
  );
  if (scores) {
    const nearest = hourMs - previousMs < nextMs - hourMs ? previous : next;
    interpolated.recommendationLabel = labelFor?.(nearest, new Date(hourMs)) ?? null;
  }
  return interpolated;
}

function buildHourlySwellTimeline(
  rows: EnhancedForecastEntity[],
  beachIds: string[],
  window: HourlyTimelineWindow,
  nextStart: string | null,
  scores?: ReadonlyMap<EnhancedForecastEntity, number | null>,
  labelFor?: (row: EnhancedForecastEntity, at: Date) => RecommendationLabel | null,
): HourlySwellTimeline {
  const requestedBeachIds = new Set(beachIds);
  const rowsByBeach = new Map<string, Map<number, EnhancedForecastEntity>>();

  for (const row of rows) {
    if (!requestedBeachIds.has(row.beach_id)) continue;

    const rowMs = forecastAtMs(row);
    if (rowMs == null) continue;

    if (
      rowMs < window.start.getTime() - HOURLY_SAMPLE_HALO_MS
      || rowMs >= window.end.getTime() + HOURLY_SAMPLE_HALO_MS
    ) {
      continue;
    }
    if (rowMs % HOUR_MS !== 0) continue;

    const beachRows = rowsByBeach.get(row.beach_id)
      ?? new Map<number, EnhancedForecastEntity>();
    if (!beachRows.has(rowMs)) beachRows.set(rowMs, row);
    rowsByBeach.set(row.beach_id, beachRows);
  }

  const hourKeys: number[] = [];
  for (
    let hourMs = window.start.getTime();
    hourMs < window.end.getTime();
    hourMs += HOUR_MS
  ) {
    hourKeys.push(hourMs);
  }

  const timestamps = hourKeys.map((hourMs) => new Date(hourMs).toISOString());
  const partitionsByBeach = Object.fromEntries(
    beachIds.map((beachId) => [
      beachId,
      hourKeys.map((hourMs) => {
        const beachRows = rowsByBeach.get(beachId);
        return beachRows
          ? partitionForTimelineHour(beachRows, hourMs, scores, labelFor)
          : null;
      }),
    ]),
  ) as Record<string, Array<SwellPartition | null>>;

  return {
    timestamps,
    partitionsByBeach,
    hasMore: nextStart !== null,
    nextStart,
  };
}

export async function fetchHourlySwellTimelineRows(
  supabase: SupabaseClient<Database>,
  beachIds: string[],
  start: Date,
  end: Date,
  includeConditions = false,
  signal?: AbortSignal,
): Promise<{
  data: EnhancedForecastEntity[] | null;
  error: { message: string } | null;
}> {
  signal?.throwIfAborted();
  const anchorTimestamps = timelineAnchorTimestamps(start, end);
  const chunks: string[][] = [];
  const chunkSize = Math.min(10, Math.max(1, Math.floor(999 / Math.max(1, anchorTimestamps.length))));
  for (let index = 0; index < beachIds.length; index += chunkSize) {
    chunks.push(beachIds.slice(index, index + chunkSize));
  }
  const chunkResults = await Promise.all(
    chunks.map((chunk) => {
      const query = supabase
        .from("enhanced_forecasts")
        .select((includeConditions ? BULK_FORECAST_SELECT : HOURLY_TIMELINE_SELECT) as string)
        .in("beach_id", chunk)
        .in("forecast_at", anchorTimestamps)
        .gte("forecast_at", new Date(start.getTime() - HOURLY_SAMPLE_HALO_MS).toISOString())
        .lt("forecast_at", new Date(end.getTime() + HOURLY_SAMPLE_HALO_MS).toISOString())
        .order("forecast_at", { ascending: true })
        .order("beach_id", { ascending: true });
      return signal ? query.abortSignal(signal) : query;
    }),
  );
  signal?.throwIfAborted();
  const rows: unknown[] = [];
  for (const result of chunkResults) {
    if (result.error) return { data: null, error: { message: result.error.message } };
    if (result.data?.length === 1000) {
      console.warn(
        "⚠️ [fetchHourlySwellTimelineRows] Chunk returned exactly 1000 rows — possible PostgREST truncation",
      );
    }
    rows.push(...(result.data ?? []));
  }

  return {
    data: rows as EnhancedForecastEntity[],
    error: null,
  };
}

async function fetchNextHourlySwellTimelineStart(
  supabase: SupabaseClient<Database>,
  beachIds: string[],
  end: Date,
  signal?: AbortSignal,
): Promise<{
  nextStart: string | null;
  error: { message: string } | null;
}> {
  signal?.throwIfAborted();
  const eligibleFutureAnchors = timelineAnchorTimestamps(
    end,
    new Date(end.getTime() + MAX_TIMELINE_HOURS * HOUR_MS),
  ).filter((timestamp) => Date.parse(timestamp) >= end.getTime());
  const query = supabase
    .from("enhanced_forecasts")
    .select("forecast_at")
    .in("beach_id", beachIds)
    .in("forecast_at", eligibleFutureAnchors)
    .gte("forecast_at", end.toISOString())
    .order("forecast_at", { ascending: true })
    .limit(1);
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  signal?.throwIfAborted();

  if (error) return { nextStart: null, error: { message: error.message } };

  const nextEpoch = Date.parse(String(data?.[0]?.forecast_at ?? ""));
  if (!Number.isFinite(nextEpoch) || nextEpoch % HOUR_MS !== 0) {
    return { nextStart: null, error: null };
  }

  return { nextStart: end.toISOString(), error: null };
}

async function buildScoredHourlySwellTimeline(
  rows: EnhancedForecastEntity[],
  displayRows: EnhancedForecastEntity[],
  beachIds: string[],
  window: HourlyTimelineWindow,
  nextStart: string | null,
  context?: BulkDecisionContext,
  options: { lightAtStart?: boolean } = {},
): Promise<HourlySwellTimeline> {
  const lightByBeach: NonNullable<HourlySwellTimeline["lightByBeach"]> = {};
  const windowStartMs = window.start.getTime();
  const displayByTime = new Map(displayRows.map((row) => [`${row.beach_id}:${row.forecast_at}`, row]));
  let scores: Map<EnhancedForecastEntity, number | null> | undefined;
  let beaches: Map<string, Beach> | undefined;
  const ratingSkillLevel = context?.skillAware ? getSkillLevelOrDefault(context.skillLevel) : context?.skillLevel;
  if (context) {
    beaches = new Map(context.beaches.map((beach) => [beach.id, beach]));
    scores = new Map();
    for (const row of rows) {
      const displayRow = displayByTime.get(`${row.beach_id}:${row.forecast_at}`) ?? row;
      const beach = beaches.get(row.beach_id);
      const score = beach && displayRow.wave_height != null && !isFallbackForecastRow(displayRow)
        ? rateForecastHour(displayRow, beach, ratingSkillLevel, null, context.boardClasses)
        : null;
      scores.set(row, score != null && Number.isFinite(score) ? score : null);
    }
  }
  const timeline = buildHourlySwellTimeline(
    rows,
    beachIds,
    window,
    nextStart,
    scores,
    context ? (row, at) => {
      const beach = beaches?.get(row.beach_id);
      const display = displayByTime.get(`${row.beach_id}:${row.forecast_at}`) ?? row;
      const score = scores?.get(row);
      if (beach && options.lightAtStart && at.getTime() === windowStartMs) {
        const light = bulkRowLight(context, beach, display, at);
        lightByBeach[beach.id] = {
          outsideLight: light.outsideLight,
          nextLightStart: light.nextLight?.start.toISOString() ?? null,
          nextLightEnd: light.nextLight?.end.toISOString() ?? null,
        };
      }
      return beach && score != null ? bulkRecommendationLabel(context, beach, display, score, at, { daylightOnly: true }) : null;
    } : undefined,
  );
  if (context && options.lightAtStart) timeline.lightByBeach = lightByBeach;
  if (context) {
    const candidates = Object.entries(timeline.partitionsByBeach).flatMap(([beachId, partitions]) =>
      partitions.flatMap((partition, index) => partition?.conditionScore == null ? [] : [{
        candidateId: `hourly-map:${beachId}:${timeline.timestamps[index]}`,
        beachId,
        startsAt: timeline.timestamps[index],
        endsAt: new Date(Date.parse(timeline.timestamps[index]) + HOUR_MS).toISOString(),
      }]),
    );
    const decisions = await evaluateMajorEventHoldCandidates({ candidates, profileExperience: ratingSkillLevel, applyWaterQualityHolds: true }, {
      resolveWaterQualityHolds: (rows) => resolveWaterQualityHolds(rows, { client: context.waterQuality }),
    });
    const boundary = resolveMajorEventHoldBoundary(candidates, candidates, decisions);
    const unavailable = boundary.recommendationAvailability.reasonCode === "hold_state_unavailable";
    for (const [beachId, partitions] of Object.entries(timeline.partitionsByBeach)) {
      partitions.forEach((partition, index) => {
        if (partition && (unavailable || boundary.blockedCandidateIds.has(`hourly-map:${beachId}:${timeline.timestamps[index]}`))) {
          partition.conditionScore = null;
          partition.recommendationLabel = null;
        }
      });
    }
  }
  return timeline;
}

function groupForecastsByBeach(
  rows: EnhancedForecastEntity[] | null | undefined
): Map<string, EnhancedForecastEntity[]> {
  return Map.groupBy(rows ?? [], (row) => row.beach_id);
}

function closestForecastRow(
  rows: EnhancedForecastEntity[],
  selectedAt: Date
): EnhancedForecastEntity | null {
  let best: { row: EnhancedForecastEntity; delta: number } | null = null;
  const targetMs = selectedAt.getTime();

  for (const row of rows) {
    const rowMs = Date.parse(row.forecast_at);
    if (!Number.isFinite(rowMs)) continue;
    const delta = Math.abs(rowMs - targetMs);
    if (!best || delta < best.delta) {
      best = { row, delta };
    }
  }

  return best?.row ?? null;
}

function beachTodayDate(beach: Beach, now: Date): string {
  return getLocalDateFormatter(beach.timezone || "America/Los_Angeles").format(now);
}

export async function bulkForecastHandler(
  request: NextRequest,
  context: OptionalAuthContext
): Promise<NextResponse> {
  const startedAt = Date.now();
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(FORECAST_BULK_DEADLINE_MS)]);
  const beachIds = request.nextUrl.searchParams.get("beachIds")?.split(",").map((id) => id.trim()).filter(Boolean) ?? [];

  try {
    signal.throwIfAborted();
    const searchParams = request.nextUrl.searchParams;
    const forecastAtParam = searchParams.get("forecastAt");
    const isHourlyTimeline = searchParams.get("timeline") === "hourly";
    const timelineOnlyParam = searchParams.get("timelineOnly");
    if (
      timelineOnlyParam !== null
      && timelineOnlyParam !== "true"
      && timelineOnlyParam !== "false"
    ) {
      return createValidationError("timelineOnly must be true or false");
    }
    const timelineLightParam = searchParams.get("timelineLight");
    if (timelineLightParam !== null && timelineLightParam !== "true" && timelineLightParam !== "false") {
      return createValidationError("timelineLight must be true or false");
    }
    if (timelineLightParam === "true" && !isHourlyTimeline) {
      return createValidationError("timelineLight requires timeline=hourly");
    }
    const includeWaterQualityParam = searchParams.get("includeWaterQuality");
    if (
      includeWaterQualityParam !== null
      && includeWaterQualityParam !== "true"
      && includeWaterQualityParam !== "false"
    ) {
      return createValidationError("includeWaterQuality must be true or false");
    }
    const isHourlyTimelineOnly =
      isHourlyTimeline && timelineOnlyParam === "true";
    if (timelineOnlyParam === "true" && !isHourlyTimeline) {
      return createValidationError("timelineOnly requires timeline=hourly");
    }
    const isHourlyTimelineExtension =
      isHourlyTimeline && searchParams.has("timelineStart");
    const hourlyTimelineParseResult = isHourlyTimeline
      ? parseHourlyTimelineWindow(searchParams, new Date())
      : null;
    if (hourlyTimelineParseResult?.error) {
      return createValidationError(hourlyTimelineParseResult.error);
    }
    const hourlyTimelineWindow = hourlyTimelineParseResult?.window ?? null;

    if (beachIds.length === 0) {
      return createSuccessResponse(
        await sanitizeBulkResponse(emptyBulkForecastResponse, new Map(), null)
      );
    }

    // Limit to prevent abuse
    const maxBeaches = 50;
    const limitedBeachIds = beachIds.slice(0, maxBeaches);
    const timelineBeachIdResult = isHourlyTimeline
      ? parseTimelineBeachIds(searchParams, limitedBeachIds)
      : null;
    if (timelineBeachIdResult?.error) {
      return createValidationError(timelineBeachIdResult.error);
    }
    const timelineBeachIds = timelineBeachIdResult?.beachIds ?? [];
    const { supabase, user } = context;
    const includeConditions = searchParams.get("includeConditions") === "true";
    const timelineResponseOnly = (isHourlyTimelineExtension && timelineOnlyParam !== "false") || isHourlyTimelineOnly;
    const loadScoring = includeConditions || !timelineResponseOnly;
    if (includeWaterQualityParam === "true" && timelineResponseOnly) {
      return createValidationError("includeWaterQuality requires the forecast response, not timelineOnly");
    }
    const now = new Date();
    const fetchWindow = resolveForecastFetchWindow(forecastAtParam);
    const [forecastResult, hourlyRowsResult, nextStartResult] = await Promise.all([
      timelineResponseOnly
        ? Promise.resolve({ data: [], timelineRows: [], error: null })
        : fetchBulkForecastRowsWithV51Display(supabase, limitedBeachIds, fetchWindow.start, fetchWindow.end, signal),
      hourlyTimelineWindow
        ? fetchHourlySwellTimelineRows(supabase, timelineBeachIds, hourlyTimelineWindow.start, hourlyTimelineWindow.end, includeConditions, signal)
            .catch((error: Error) => ({ data: [], error: { message: error.message } }))
        : Promise.resolve({ data: [], error: null }),
      hourlyTimelineWindow
        ? fetchNextHourlySwellTimelineStart(supabase, timelineBeachIds, hourlyTimelineWindow.end, signal)
            .catch((error: Error) => ({ nextStart: null, error: { message: error.message } }))
        : Promise.resolve({ nextStart: null, error: null }),
    ]);
    signal.throwIfAborted();
    if (forecastResult.error) {
      console.error("Error fetching bulk forecasts:", forecastResult.error);
      return handleApiError(new Error(forecastResult.error.message), "Failed to fetch bulk forecasts");
    }
    const timelineError = hourlyRowsResult.error ?? nextStartResult.error;
    if (timelineError) {
      console.error("Error fetching hourly swell timeline:", timelineError);
      return handleApiError(new Error(timelineError.message), "Failed to fetch hourly swell timeline");
    }
    const { data, timelineRows } = forecastResult;
    const hourlyRows = hourlyRowsResult.data ?? [];
    const hourlyDisplayRows = includeConditions ? await applyV51DisplayOverrideToForecasts(hourlyRows) : hourlyRows;
    signal.throwIfAborted();
    const selectedRows = [...groupForecastsByBeach(data).values()].flatMap((rows) => {
      const row = fetchWindow.selectedAt ? closestForecastRow(rows, fetchWindow.selectedAt)
        : currentHourForecastRow(rows, now);
      return row ? [row] : [];
    });
    const decisionContext = loadScoring ? await fetchBulkDecisionContext(
      user?.id ?? null, limitedBeachIds, [...selectedRows, ...(includeConditions ? hourlyDisplayRows : [])],
      hourlyTimelineWindow && hourlyTimelineWindow.start < fetchWindow.start ? hourlyTimelineWindow.start : fetchWindow.start,
      hourlyTimelineWindow && hourlyTimelineWindow.end > fetchWindow.end ? hourlyTimelineWindow.end : fetchWindow.end,
      signal,
    ) : undefined;
    signal.throwIfAborted();
    const userSkillLevel = decisionContext?.skillLevel ?? parseSkillLevel(searchParams.get("skillLevel"));
    if (decisionContext) decisionContext.skillLevel = userSkillLevel;
    // Rating and window shape use the beginner default; the board pick keeps the raw skill.
    const ratingSkillLevel = decisionContext?.skillAware ? getSkillLevelOrDefault(userSkillLevel) : userSkillLevel;
    const boardClasses = decisionContext?.boardClasses ?? [];
    const sunTimesCache = decisionContext?.sunTimes;
    const hourlySwellTimeline = hourlyTimelineWindow ? await buildScoredHourlySwellTimeline(
      hourlyRows, hourlyDisplayRows, timelineBeachIds, hourlyTimelineWindow, nextStartResult.nextStart,
      includeConditions ? decisionContext : undefined,
      { lightAtStart: timelineLightParam === "true" },
    ) : undefined;
    signal.throwIfAborted();
    if (timelineResponseOnly) {
      return createSuccessResponse({
        ...(isHourlyTimelineOnly ? emptyBulkForecastResponse : {}),
        hourlySwellTimeline, recommendationAvailability: UNAVAILABLE_RECOMMENDATION,
      });
    }

    // Water quality informs and never holds the call (Steven, 2026-10-28); the map shows it beside the rating.
    // Opt-in: the live water-quality reads sit outside the one-RPC read budget of the default request.
    const waterQualityPromise = decisionContext && includeWaterQualityParam === "true"
      ? resolveBulkWaterQuality(decisionContext.beaches.map((beach) => beach.id), fetchWindow.selectedAt ?? now, { signal })
      : Promise.resolve(null);
    // An early return leaves it unawaited; the await below still sees a rejection.
    waterQualityPromise.catch(() => undefined);
    const forecastsByBeach = groupForecastsByBeach(data);
    const waveHeightMap: Record<string, number | undefined> = {};
    const displayForecastMap: Record<string, ForecastDisplay | undefined> = {};
    const todayHeadlineMap: Record<string, {
      label: string;
      minFt: number;
      maxFt: number;
      forecastAt: string;
      windowStart: string;
      windowEnd: string;
      displayWindowStart: string;
      displayWindowEnd: string;
      currentConditionsEnd?: string;
    }> = {};
    const timelineByBeach = groupForecastsByBeach(timelineRows);
    const swellPartitionMap: Record<string, SwellPartition> = {};
    const swellPartitionRows = new Map<string, EnhancedForecastEntity>();
    const nowMs = now.getTime();
    for (const [beachId, rows] of timelineByBeach) {
      const row = fetchWindow.selectedAt
        ? closestForecastRow(rows, fetchWindow.selectedAt)
        : currentHourForecastRow(rows, now);
      if (row) {
        swellPartitionRows.set(beachId, row);
        swellPartitionMap[beachId] = rowToSwellPartition(row);
      }
    }
    const swellPartitionTimeline = buildSwellPartitionTimeline(
      timelineRows,
      now,
      isHourlyTimeline
        ? HOURLY_SWELL_TIMELINE_HOUR_OFFSETS
        : SWELL_TIMELINE_HOUR_OFFSETS,
    );
    const recommendedBoards: Record<string, RecommendedBoard | null> = {};
    const personalAdjustmentReasons: Record<string, string | null> = {};
    const safetyReasons: Record<string, CanonicalDecisionReasonCode | null> = {};
    const conditionLabels: Record<string, string> = {};
    const verdicts: Record<string, "go" | "maybe" | "no"> = {};
    const lightByBeach: Record<string, ReturnType<typeof lightMetadata>> = {};
    const conditionScoreMap: Record<string, number | undefined> = {};
    const recommendationLabelMap: Record<string, RecommendationLabel | null> =
      Object.fromEntries(limitedBeachIds.map((beachId) => [beachId, null]));
    const selectedScoreForecastAtByBeach = new Map<string, string>();
    const conditionSummaryMap: Record<string, ConditionSummary> =
      Object.fromEntries(
        limitedBeachIds.map((beachId) => [beachId, "UNKNOWN" as ConditionSummary])
      );

    // Expose only the calibration boolean; the context retains factors for scoring.
    const isCalibratedMap: Record<string, boolean> = {};
    const scoringBeachRows = decisionContext?.beaches ?? [];
    const beachById = new Map(scoringBeachRows.map((beach) => [beach.id, beach]));
    const tideIds = fetchWindow.selectedAt ? [] : scoringBeachRows
      .filter((beach) => forecastsByBeach.has(beach.id) && beachTideBand(beach))
      .map((beach) => beach.id);
    const tideWindow = tideWindowForRows(tideIds.flatMap((id) => forecastsByBeach.get(id) ?? []));
    const tides = tideWindow ? await loadTideSeriesByBeach(
      supabase as unknown as TideSeriesClient, tideIds, tideWindow.startIso, tideWindow.endIso,
    ).catch((error: unknown) => {
      console.warn("[bulk] Hourly tide read failed. Using the forecast rows.", error);
      return null;
    }) : null;
    signal.throwIfAborted();
    const displaySwellMap: Record<string, DisplaySwell> = {};

    for (const [beachId, row] of swellPartitionRows) {
      const beach = beachById.get(beachId);
      const centerDeg = beach?.swell_window_center_deg;
      const halfwidthDeg = beach?.swell_window_halfwidth_deg;
      const window: DisplaySwellWindow | null =
        typeof centerDeg === "number"
        && Number.isFinite(centerDeg)
        && typeof halfwidthDeg === "number"
        && Number.isFinite(halfwidthDeg)
          ? { centerDeg, halfwidthDeg }
          : null;
      displaySwellMap[beachId] = resolveDisplaySwell(row, window);
    }

    scoringBeachRows.forEach((row) => {
      isCalibratedMap[row.id] = row.shoaling_factors !== null;
    });

    for (const beach of scoringBeachRows) {
      const beachForecasts = forecastsByBeach.get(beach.id) ?? [];
      // A FALLBACK row carries no model wave data: no height to display and
      // a null height that would score as a flat 0 / MEH.
      const forecastForScore =
        fetchWindow.selectedAt === null
          ? null
          : modelForecastRow(closestForecastRow(beachForecasts, fetchWindow.selectedAt));

      let display: ForecastDisplay | null = null;
      let scoreForecast: EnhancedForecastEntity | null = forecastForScore;

      if (fetchWindow.selectedAt) {
        display = resolveSelectedHourDisplay(forecastForScore);
      } else {
        const currentRow = modelForecastRow(currentHourForecastRow(beachForecasts, now));
        display = resolveSelectedHourDisplay(currentRow);
        scoreForecast = currentRow;

        const localToday = beachTodayDate(beach, now);
        const todayForecasts = beachForecasts.filter(
          (forecast) =>
            extractForecastDate(
              forecast.forecast_at,
              beach.timezone || "America/Los_Angeles"
            ) === localToday
        );
        const headline = resolveTodayHeadline({
          forecasts: todayForecasts,
          tideSeries: tides?.get(beach.id),
          beach,
          now,
          userPrefs: null,
          horizonHours: 24,
          sunTimesCache,
          userSkillLevel: ratingSkillLevel,
          ...(decisionContext?.skillAware ? { boardClasses } : {}),
        });
        if (headline && headline.window.currentConditionsEndStatus !== "unknown") {
          const { window } = headline;
          todayHeadlineMap[beach.id] = {
            label: headline.display.label,
            minFt: headline.display.minFt,
            maxFt: headline.display.maxFt,
            forecastAt: headline.display.forecastAt,
            windowStart: window.start.toISOString(),
            windowEnd: window.end.toISOString(),
            displayWindowStart: window.displayWindowStart.toISOString(),
            displayWindowEnd: window.displayWindowEnd.toISOString(),
            ...(window.currentConditionsEnd ? { currentConditionsEnd: window.currentConditionsEnd.toISOString() } : {}),
          };
        }
      }

      if (display) {
        displayForecastMap[beach.id] = display;
        waveHeightMap[beach.id] =
          parseLegacyWaveHeight(scoreForecast?.wave_height) ?? display.minFt;
      }

      const forecast = scoreForecast;
      if (!forecast) continue;

      try {
        const score = scoreWindowConditionScore(
          forecast,
          beach,
          ratingSkillLevel,
          null,
          boardClasses,
        );
        if (!Number.isFinite(score)) continue;

        conditionScoreMap[beach.id] = score;
        conditionSummaryMap[beach.id] =
          conditionSummaryFromScore(score);
        selectedScoreForecastAtByBeach.set(beach.id, forecast.forecast_at);

        // Additive decision fields must never cost a beach its condition score.
        try {
          const decision = decisionContext
            // Selected hours match the scoped surf call for the same hour (ungated).
            ? bulkSessionDecision(decisionContext, beach, forecast, score, fetchWindow.selectedAt ?? now)
            : null;
          recommendationLabelMap[beach.id] = decision ? recommendationLabelForVerdict(decision.verdict) : null;
          personalAdjustmentReasons[beach.id] = decision?.personalAdjustmentReason ?? null;
          // Why a "no" is a safety override, not poor waves; the surf call carries the same decision.
          safetyReasons[beach.id] = decision?.decisionBasis === "safety_override" ? decision.reasonCode : null;
          const label = recommendationLabelMap[beach.id];
          verdicts[beach.id] = label === "Worth it" ? "go" : label === "Maybe" ? "maybe" : "no";
          // The decision's label already folds in the selected row's character (blown-out MAYBE reads MEH).
          conditionLabels[beach.id] =
            decision?.conditionLabel ?? conditionLabelForVerdict(verdicts[beach.id], score);
        } catch (error) {
          recommendationLabelMap[beach.id] = null;
          console.warn("Failed to resolve bulk forecast decision:", { beachId: beach.id, error });
        }
        try {
          recommendedBoards[beach.id] = recommendBoard(decisionContext?.boards ?? [], forecast, beach, userSkillLevel);
        } catch (error) {
          recommendedBoards[beach.id] = null;
          console.warn("Failed to recommend bulk board:", { beachId: beach.id, error });
        }
        try {
          lightByBeach[beach.id] = lightMetadata(fetchWindow.selectedAt ?? now, beach.timezone || "America/Los_Angeles", sunTimesCache?.get(beach.id));
        } catch (error) {
          console.warn("Failed to resolve bulk light metadata:", { beachId: beach.id, error });
        }
      } catch (error) {
        console.warn("Failed to score bulk forecast condition:", {
          beachId: beach.id,
          error,
        });
      }
    }

    const waterTempMap: Record<string, string | undefined> = {};
    for (const [beachId, rows] of timelineByBeach) {
      const currentTempRow = rows.find((row) => (
        Date.parse(row.forecast_at) >= nowMs && row.water_temp != null
      ));
      if (currentTempRow?.water_temp != null) {
        waterTempMap[beachId] = currentTempRow.water_temp;
      }
    }

    const waterQuality = await waterQualityPromise;
    const response = {
      forecasts: waveHeightMap,
      displayForecasts: displayForecastMap,
      todayHeadlines: todayHeadlineMap,
      waterTemps: waterTempMap,
      isCalibrated: isCalibratedMap,
      recommendedBoards,
      personalAdjustmentReasons,
      safetyReasons,
      conditionLabels,
      verdicts,
      lightByBeach,
      conditionScores: conditionScoreMap,
      conditionSummaries: conditionSummaryMap,
      displaySwell: displaySwellMap,
      recommendationLabels: recommendationLabelMap,
      swellPartitions: swellPartitionMap,
      swellPartitionTimeline,
      ...(hourlySwellTimeline ? { hourlySwellTimeline } : {}),
      ...(waterQuality ? { waterQuality } : {}),
    };
    return createSuccessResponse(
      await sanitizeBulkResponse(
        response,
        selectedScoreForecastAtByBeach,
        ratingSkillLevel,
        decisionContext,
      )
    );
  } catch (error) {
    if (signal.aborted) {
      console.warn("[forecast-bulk:shed]", { reason: "deadline", ip: getClientIdentifier(request), beachCount: beachIds.length, elapsedMs: Date.now() - startedAt });
      return bulkForecastShedResponse("deadline");
    }
    console.error("Unexpected error in bulk forecast API:", error);
    return handleApiError(error instanceof Error ? error : new Error(String(error)), "Unexpected error fetching forecasts");
  }
}

// Apply rate limiting to prevent abuse of bulk operations
const handleGet = withNoStore(
  withRateLimit(
    withBulkForecastSlot(withAuth(bulkForecastHandler, {
      optional: true,
      errorMessage: "Unexpected error fetching forecasts",
    })),
    "forecast-bulk"
  )
);

export const GET = withErrorNoStore(handleGet, "/api/forecasts/bulk");
