import { recommendBoard, type RecommendedBoard } from "@/lib/scoring/personal-board";
import type { NextRequest } from "next/server";
import {
  withAuth,
  validateUuidParam,
  createSuccessResponse,
  createNotFoundError,
  createValidationError,
  handleApiError,
  withNoStore,
} from "@/lib/middleware/api-wrappers";
import {
  sanitizeScoredForecastForMajorEventHold,
  scoredSlotDurationsMs,
  type ScoredForecastGoldenWindowBinding,
  type ScoredForecastSlotBinding,
} from "@/lib/recommendations/major-event-hold/adapters/bulk-forecast";
import { evaluateMajorEventHoldCandidates } from "@/lib/recommendations/major-event-hold/service";
import { resolveMajorEventHoldBoundary } from "@/lib/recommendations/major-event-hold/adapters/shared";
import { calculateRideableWaves } from "@/lib/domains/wave-frequency/calculator";
import { resolveNativeSkillLevel } from "@/lib/scoring/native-condition-score";
import { rateForecastHourDetails } from "@/lib/services/discovery/window-selector/hour-rating";
import { fetchUserBoardContext } from "@/lib/services/discovery/surf-discovery-orchestrator";
import type { BoardClass, SizeClass } from "@/lib/domains/rideability";
import { getConditionBoardPick, toForecastForScoring, type BoardForPick } from "@/lib/scoring";
import type { SkillLevel } from "@/lib/domains/user-preferences/skill-level";
import { getProfileExperienceLevel } from "@/lib/profile/skill-level";
import { isSkillAwareGoChecksOn, ratingExperience } from "@/lib/flags/skill-aware-go-checks";
import { parseWaveHeight } from "@/lib/utils/forecast-parsing";
import {
  parseWindSpeedOrNull,
  parseWavePeriod,
  getDirectionDegrees,
} from "@/lib/utils/number-parsing";
import { fetchLatestObservation } from "@/lib/services/observations/nowcast-anchor";
import {
  applyV51DisplayOverrideToForecasts,
} from "@/lib/services/forecast/v5-display-gate";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type { Beach } from "@/types/database";
import { resolveFeatureAccessFromRow } from "@/lib/alerts/entitlements";
import { readEntitlementRow, UNKNOWN_PLAN_FEATURE_ACCESS } from "@/lib/subscription/read-entitlement-row";
import { windWord, type WindWord } from "@/lib/domains/scoring/wind-word";
import { isHourlyBridgeEnabledFor } from "@/lib/flags/tide-swing";
import { bridgeForecastsHourly } from "@/lib/services/forecast/hourly-bridge";
import { isFallbackForecastRow } from "@/lib/utils/forecast-row-source";
import { SCORE_THRESHOLDS } from "@/lib/utils/score-color-utils";
import { aggregateOutlookDays, type OutlookDay } from "@/lib/utils/ecmwf-outlook-days";
import { extractForecastDate } from "@/lib/utils/forecast-at-adapter";
import { rateOutlookDays, type RatedOutlookDay } from "@/lib/utils/outlook-size-rating";
import { DEFAULT_TIMEZONE } from "@/lib/utils/timezone-constants";
import {
  loadTideSeriesByBeach,
  type TideSeriesClient,
  type TideSeriesSample,
} from "@/lib/services/tide-series-loader";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";
import { breakShapeForForecast, type BreakShape, type MopStepForShape } from "@/lib/domains/scoring/break-shape";
import { fetchMopForecast, MopRequestError } from "@/lib/services/cdip-mop/mop-client";
import { boardClassesOf } from '@/lib/domains/rideability';

export const dynamic = "force-dynamic";

const HOUR_MS = 60 * 60 * 1000;
const SLOT_DURATION_MS = 3 * HOUR_MS;
/** Hourly slots are filled for the first two days of the response only; later days stay 3-hourly. */
const HOURLY_BRIDGE_SPAN_MS = 48 * HOUR_MS;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface SwellInfo {
  height: number;
  period: number;
  direction: number;
  compass: string;
}

interface TimeSlot {
  forecastAt: string;
  /** Bridged slots only: an hour filled between two stored 3-hourly rows. Absent means stored. */
  bridged?: true;
  /** Bridged slots only: forecastAt of the stored row before this hour. */
  sourceSlotAt?: string;
  surfHeight: { min: number; max: number };
  swells: SwellInfo[];
  /** Null when the forecast has no wind (unknown, not calm). */
  windSpeed: number | null;
  windDirection: string;
  /** Null when the source gave no direction (e.g. calm); never a default. */
  windDirectionDeg: number | null;
  /** What the wind does to the waves, from the limits the rating uses; null when it cannot be judged. */
  windWord: WindWord | null;
  isOffshore: boolean;
  tideHeight: number;
  tideStatus: string;
  waterTemp: string;
  airTemp: string;
  compositeScore: number;
  generalScore?: number;
  rideableWavesPerHour: number;
  waveFrequencyConfidence: "high" | "medium" | "low";
  swellTrains: number;
  dominantBeatIntervalS: number | null;
  forecastDataConfidence: number;
  recommendedBoard?: RecommendedBoard | null;
  boardClass?: BoardClass | null;
  board?: { id: string; name: string; boardType: string } | null;
  sizeBand?: {
    idealMinFt: number;
    idealMaxFt: number;
    acceptableMinFt: number;
    acceptableMaxFt: number;
  } | null;
  scoreComponents?: {
    waveFit: number;
    period: number;
    wind: number;
    tide: number;
    windQuality?: number;
    swellAlignment?: number;
  };
  appliedEffects?: string[];
  boardLift?: boolean;
  /**
   * Peel vs closeout for the hour; null when there is no surf or no signal. A description of the waves, not a
   * recommendation, so a major-event hold clears the score but keeps it.
   */
  breakShape: BreakShape | null;
}

interface GoldenWindow {
  startTime: string;
  endTime: string;
  peakTime: string;
  peakScore: number;
  durationMinutes: number;
  peakWavesPerHour: number;
  waveFrequencyConfidence: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Classify wind as offshore (true) or onshore (false).
 * Offshore = wind blowing away from shore = negative cosine component.
 */
function classifyWind(
  windDirDeg: number | null,
  aspectDeg: number | null | undefined
): boolean {
  if (windDirDeg == null || aspectDeg == null) return false;
  const rad = ((windDirDeg - aspectDeg) * Math.PI) / 180;
  return Math.cos(rad) < 0;
}

/**
 * Parse a swell component from forecast fields.
 */
function parseSwell(
  forecast: EnhancedForecastEntity,
  prefix: "swell_1" | "swell_2" | "wind_wave"
): SwellInfo | null {
  const heightKey = `${prefix}_height` as keyof EnhancedForecastEntity;
  const periodKey = `${prefix}_period` as keyof EnhancedForecastEntity;
  const directionKey = `${prefix}_direction` as keyof EnhancedForecastEntity;

  const heightRaw = forecast[heightKey] as string | null | undefined;
  const periodRaw = forecast[periodKey] as string | null | undefined;
  const directionRaw = forecast[directionKey] as string | null | undefined;

  if (!heightRaw || !periodRaw) return null;

  const height = parseFloat(heightRaw);
  if (isNaN(height) || height <= 0) return null;

  const period = parseWavePeriod(periodRaw);
  if (period <= 0) return null;

  const directionDeg = getDirectionDegrees(null, directionRaw ?? null) ?? 0;
  const compass = directionRaw ?? "";

  return { height, period, direction: directionDeg, compass };
}

/**
 * Parse wave height range in feet from NOAA text ("3-4 ft").
 */
function parseWaveHeightRange(text: string | null | undefined): {
  min: number;
  max: number;
} {
  if (!text) return { min: 0, max: 0 };

  // Try range parsing via parseWaveHeight on each bound
  const FEET_PER_METER = 1 / 0.3048;

  const clean = text.replace(/[^\d\-.]/g, " ").trim();
  const nums = clean.match(/\d*\.?\d+/g);

  if (!nums || nums.length === 0) return { min: 0, max: 0 };

  const values = nums.map(Number).filter((n) => !isNaN(n));

  if (values.length >= 2) {
    return { min: values[0], max: values[1] };
  }

  const single = parseWaveHeight(text);
  const ft = single != null ? single * FEET_PER_METER : 0;
  return { min: ft, max: ft };
}

// ---------------------------------------------------------------------------
// Core logic — exported for unit testing
// ---------------------------------------------------------------------------

/**
 * Score a list of forecast slots for a beach.
 * Returns an array of TimeSlot objects with scores and wave frequency.
 */
export function scoreForecastSlots(
  forecasts: EnhancedForecastEntity[],
  beach: Beach,
  skillLevel?: SkillLevel | string | null,
  boardClasses: readonly SizeClass[] = [],
  boardsForPicks: BoardForPick[] = [],
  mopSteps: readonly MopStepForShape[] | null = null,
): TimeSlot[] {
  return forecasts.map((forecast) => {
    const scoreDetails = rateForecastHourDetails(
      forecast, beach,
      boardClassesOf(boardClasses).length > 0 ? skillLevel : resolveNativeSkillLevel(skillLevel),
      null, boardClasses,
    );
    // Additive board advice; scores and boardClass keep main's best-class meaning
    // so every surface reports the same score for the same hour.
    const recommendedBoard = recommendBoard(boardsForPicks, forecast, beach, skillLevel);
    const generalScore = rateForecastHourDetails(
      forecast,
      beach,
      "beginner",
      null,
      [],
    ).score;
    const boardPick = scoreDetails.boardClass
      ? getConditionBoardPick(
          toForecastForScoring(forecast),
          boardsForPicks,
          beach,
          { kind: "scored", boardClass: scoreDetails.boardClass },
        )
      : null;

    // Wave frequency
    const {
      rideableWavesPerHour,
      confidence: waveFrequencyConfidence,
      swellTrains,
      dominantBeatIntervalS,
    } = calculateRideableWaves(forecast, beach);

    // Wave height range
    const surfHeight = parseWaveHeightRange(forecast.wave_height);

    // Swells
    const swells: SwellInfo[] = [];
    const s1 = parseSwell(forecast, "swell_1");
    if (s1) swells.push(s1);
    const s2 = parseSwell(forecast, "swell_2");
    if (s2) swells.push(s2);
    const ww = parseSwell(forecast, "wind_wave");
    if (ww) swells.push(ww);

    // Wind: unknown stays null, and only a known wind can be offshore.
    const windSpeedMph = parseWindSpeedOrNull(forecast.wind_speed);
    const windDirectionDeg = getDirectionDegrees(
      forecast.wind_direction_deg ?? null,
      forecast.wind_direction ?? null
    );
    const isOffshore =
      windSpeedMph !== null && classifyWind(windDirectionDeg, beach.aspect_deg);

    // Tide
    const tideHeight = parseFloat(forecast.tide_height ?? "0") || 0;
    const tideStatus = forecast.tide_status ?? "unknown";

    // Temperature fields
    const waterTemp = forecast.water_temp ?? "";
    const airTemp = forecast.air_temperature ?? "";

    // Forecast confidence
    const forecastDataConfidence = forecast.confidence_score ?? 0;
    const bridge = forecast.raw_forecast?.hourly_bridge;

    return {
      forecastAt: forecast.forecast_at,
      // Stored slots carry neither key, so a flag-off response matches the 3-hourly contract.
      ...(bridge ? { bridged: true as const, sourceSlotAt: bridge.from } : {}),
      surfHeight,
      swells,
      windSpeed: windSpeedMph,
      windDirection: forecast.wind_direction ?? "",
      windDirectionDeg,
      windWord: windWord(windSpeedMph, windDirectionDeg, beach),
      isOffshore,
      tideHeight,
      tideStatus,
      waterTemp,
      airTemp,
      compositeScore: scoreDetails.score,
      generalScore,
      rideableWavesPerHour,
      waveFrequencyConfidence,
      swellTrains,
      dominantBeatIntervalS,
      forecastDataConfidence,
      recommendedBoard,
      boardClass: scoreDetails.boardClass,
      board: boardPick
        ? {
            id: boardPick.boardId,
            name: boardPick.boardName,
            boardType: boardPick.boardType,
          }
        : null,
      sizeBand: scoreDetails.rideabilityBand
        ? {
            idealMinFt: scoreDetails.rideabilityBand.ideal.min,
            idealMaxFt: scoreDetails.rideabilityBand.ideal.max,
            acceptableMinFt: scoreDetails.rideabilityBand.acceptable.min,
            acceptableMaxFt: scoreDetails.rideabilityBand.acceptable.max,
          }
        : null,
      scoreComponents: scoreDetails.components,
      appliedEffects: scoreDetails.appliedEffects,
      boardLift: scoreDetails.boardClass !== null,
      breakShape: breakShapeForForecast(forecast, beach, mopSteps),
    };
  });
}

/**
 * Identify golden windows: contiguous runs of slots with a GOOD rating.
 */
export function identifyGoldenWindows(slots: TimeSlot[]): GoldenWindow[] {
  const slotDurations = scoredSlotDurationsMs(slots);

  const windows: GoldenWindow[] = [];
  let runSlots: TimeSlot[] = [];

  const flushRun = () => {
    if (runSlots.length === 0) return;

    const startTime = runSlots[0].forecastAt;
    const lastSlot = runSlots[runSlots.length - 1];
    const lastSlotDurationMs = slotDurations.get(lastSlot) ?? SLOT_DURATION_MS;
    const endTime = new Date(
      new Date(lastSlot.forecastAt).getTime() + lastSlotDurationMs
    ).toISOString();

    const peakSlot = runSlots.reduce((best, s) =>
      s.compositeScore > best.compositeScore ? s : best
    );

    const durationMs =
      new Date(lastSlot.forecastAt).getTime() -
      new Date(startTime).getTime() +
      lastSlotDurationMs;
    const durationMinutes = Math.round(durationMs / 60_000);

    windows.push({
      startTime,
      endTime,
      peakTime: peakSlot.forecastAt,
      peakScore: peakSlot.compositeScore,
      durationMinutes,
      peakWavesPerHour: peakSlot.rideableWavesPerHour,
      waveFrequencyConfidence: peakSlot.waveFrequencyConfidence,
    });

    runSlots = [];
  };

  for (const slot of slots) {
    if (slot.compositeScore >= SCORE_THRESHOLDS.GOOD) {
      runSlots.push(slot);
    } else {
      flushRun();
    }
  }

  // Flush final run
  flushRun();

  return windows;
}

function slotEnd(forecastAt: string, durationMs: number): string {
  const startsAtMs = Date.parse(forecastAt);
  return Number.isFinite(startsAtMs)
    ? new Date(startsAtMs + durationMs).toISOString()
    : "";
}

function buildSlotBindings(
  beachId: string,
  timeSlots: readonly TimeSlot[]
): ScoredForecastSlotBinding[] {
  const durations = scoredSlotDurationsMs(timeSlots);
  return timeSlots.map((slot) => ({
    forecastAt: slot.forecastAt,
    candidate: {
      candidateId: `scored-slot:${beachId}:${slot.forecastAt}`,
      beachId,
      startsAt: slot.forecastAt,
      endsAt: slotEnd(slot.forecastAt, durations.get(slot) ?? SLOT_DURATION_MS),
    },
  }));
}

function buildGoldenBindings(
  beachId: string,
  goldenWindows: readonly GoldenWindow[]
): ScoredForecastGoldenWindowBinding[] {
  return goldenWindows.map(({ startTime, endTime }) => ({
    startTime,
    endTime,
    candidate: {
      candidateId: `scored-golden:${beachId}:${startTime}:${endTime}`,
      beachId,
      startsAt: startTime,
      endsAt: endTime,
    },
  }));
}


interface OutlookDayCandidate {
  candidateId: string;
  beachId: string;
  startsAt: string;
  endsAt: string;
}

/**
 * One hold candidate per outlook day, from its first stored slot to the end of
 * its last. No model slot reaches these days, so a hold there clears nothing else.
 */
function buildOutlookCandidates(
  beachId: string,
  days: readonly OutlookDay[],
  rows: readonly EnhancedForecastEntity[],
  timezone: string
): Map<string, OutlookDayCandidate> {
  const wanted = new Set(days.map((day) => day.localDate));
  const spans = new Map<string, { startMs: number; endMs: number }>();
  for (const row of rows) {
    if (!row.forecast_at || !isFallbackForecastRow(row)) continue;
    const date = extractForecastDate(row.forecast_at, timezone);
    if (!wanted.has(date)) continue;
    const ms = Date.parse(row.forecast_at);
    if (!Number.isFinite(ms)) continue;
    const span = spans.get(date);
    spans.set(date, {
      startMs: Math.min(span?.startMs ?? ms, ms),
      endMs: Math.max(span?.endMs ?? ms, ms + SLOT_DURATION_MS),
    });
  }
  const candidates = new Map<string, OutlookDayCandidate>();
  for (const [localDate, { startMs, endMs }] of spans) {
    const startsAt = new Date(startMs).toISOString();
    candidates.set(localDate, {
      candidateId: `scored-outlook:${beachId}:${localDate}`,
      beachId,
      startsAt,
      endsAt: new Date(endMs).toISOString(),
    });
  }
  return candidates;
}

/**
 * The beach's hourly tide series for the bridged span, one hour either side so the rate has
 * neighbours at its edges. A failed read leaves the response 3-hourly (undefined); a beach with
 * no series still bridges, its hours' tide from the two rows (tide_source row_lerp).
 */
async function loadScoredTideSeries(
  client: TideSeriesClient,
  beachId: string,
  startMs: number,
  endMs: number,
): Promise<TideSeriesSample[] | undefined> {
  try {
    const series = await loadTideSeriesByBeach(
      client,
      [beachId],
      new Date(startMs - HOUR_MS).toISOString(),
      new Date(endMs + HOUR_MS).toISOString(),
    );
    return series.get(beachId) ?? [];
  } catch (error) {
    console.warn("[scored] tide series read failed; hourly bridge skipped", {
      beachId,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

/**
 * The MOP forecast when the beach has a point. When THREDDS is down or slow, null: beach-break hours then get no
 * break shape (the scene's neutral wave). Any other error is a bug and still fails the request.
 */
export async function loadMopSteps(
  pointId: string | null | undefined,
  fetchForecast: typeof fetchMopForecast = fetchMopForecast,
): Promise<MopStepForShape[] | null> {
  if (!pointId) return null;
  try {
    return await fetchForecast(pointId);
  } catch (error) {
    if (!(error instanceof MopRequestError)) throw error;
    console.warn(`[scored-forecast] CDIP MOP ${pointId} forecast unavailable; beach-break shapes are null:`, error);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

const handleGet = withNoStore(withAuth(
  async (request: NextRequest, context) => {
    const params = context.params ?? {};
    const beachId = (params as Record<string, string>).beachId;

    // Validate beachId
    const uuidResult = validateUuidParam(beachId, "beachId");
    if ("error" in uuidResult) return uuidResult.error;
    const validBeachId = uuidResult.value;
    const { supabase } = context;
    const range = request.nextUrl.searchParams.get("range");
    if (range !== null && range !== "14day") {
      return createValidationError("range must be 14day when provided");
    }
    const extended = range === "14day";

    // Fetch beach
    const { data: beach, error: beachError } = await supabase
      .from("beaches")
      .select("*")
      .eq("id", validBeachId)
      .single();

    if (beachError && beachError.code !== "PGRST116") {
      return handleApiError(beachError, "Failed to fetch scored forecast");
    }
    if (!beach) {
      return createNotFoundError("Beach");
    }

    // Keep the legacy 24-hour response; native can request its full timeline.
    const nowMs = Date.now();
    const startsAt = new Date(nowMs - (extended ? 8 : 0) * 3_600_000).toISOString();
    const endsAt = new Date(nowMs + (extended ? 14 : 1) * 24 * 3_600_000).toISOString();
    // Bridged after the fetch, so the row limit still counts stored rows and none is pushed out.
    const bridgeStartMs = Date.parse(startsAt);
    const bridgeEndMs = Math.min(Date.parse(endsAt), bridgeStartMs + HOURLY_BRIDGE_SPAN_MS);
    const bridgeHourly = isHourlyBridgeEnabledFor("scored");

    const [forecastsResult, latestObservation, tideSeries, mopSteps] = await Promise.all([
      supabase
        .from("enhanced_forecasts")
        .select("*")
        .eq("beach_id", validBeachId)
        .gte("forecast_at", startsAt)
        .lt("forecast_at", endsAt)
        .order("forecast_at")
        .limit(extended ? 344 : 8),
      fetchLatestObservation(supabase, validBeachId),
      bridgeHourly
        ? loadScoredTideSeries(supabase as unknown as TideSeriesClient, validBeachId, bridgeStartMs, bridgeEndMs)
        : Promise.resolve(undefined),
      loadMopSteps((beach as Beach).mop_point_id),
    ]);

    const { data: forecasts, error: forecastError } = forecastsResult;

    if (forecastError) {
      throw new Error(forecastError.message);
    }

    // FALLBACK rows carry no model wave data; scoring them would publish a
    // flat 0 for slots no model covers yet.
    const displayForecasts = await applyV51DisplayOverrideToForecasts(
      ((forecasts ?? []) as EnhancedForecastEntity[]).filter(
        (forecast) => !isFallbackForecastRow(forecast)
      )
    );
    const forecastList = tideSeries === undefined
      ? displayForecasts
      : bridgeForecastsHourly(displayForecasts, tideSeries, {
          timezone: beach.timezone ?? undefined,
          startMs: bridgeStartMs,
          endMs: bridgeEndMs,
        });

    // Score all slots
    const userSkillLevel = await getProfileExperienceLevel(
      supabase,
      context.user?.id
    );
    // Only the scores use the rating skill; the hold gate keeps the raw skill.
    const ratingSkillLevel = ratingExperience(userSkillLevel, isSkillAwareGoChecksOn(context.user?.id));

    const entitlementRead = context.user
      ? await readEntitlementRow(supabase, context.user.id)
      : { status: "ok" as const, row: null };
    // A failed read still scores the beach, but with no paid features and no plan label.
    const planUnknown = entitlementRead.status === "unknown";
    const { isPro } = planUnknown
      ? UNKNOWN_PLAN_FEATURE_ACCESS
      : await resolveFeatureAccessFromRow(context.user?.id, entitlementRead.row);
    const boardContext = context.user
      ? await fetchUserBoardContext(supabase, context.user.id)
      : null;
    const timeSlots = scoreForecastSlots(
      forecastList, beach as Beach, ratingSkillLevel, boardContext?.boardClasses,
      boardContext?.boardsForPicks, mopSteps,
    );

    // Identify golden windows
    const goldenWindows = identifyGoldenWindows(timeSlots);

    // Calibration status — true when beach has an empirical shoaling
    // calibration, false for ML-only beaches. Derived here (not exposed as
    // raw JSONB) so the client can distinguish calibrated face heights from
    // forecast-only sig-wave heights in the UI.
    const isCalibrated = beach.shoaling_factors !== null;

    const response = {
      timeSlots,
      goldenWindows,
      beach: {
        aspectDeg: beach.aspect_deg ?? null,
        breakType: beach.break_type ?? null,
        isCalibrated,
      },
      // Top-level (not per-slot) — the live observation is a single "now"
      // reading that doesn't vary across the 8 forecast slots.
      latestObservation,
      // Installed native builds parse `plan` as "free" | "pro"; an unknown plan omits it.
      ...(planUnknown ? { planStatus: "unknown" as const } : { plan: isPro ? "pro" as const : "free" as const }),
      boardPicksEnabled: true,
      generalProfile: { skill: "beginner", board: null },
    };
    const slotBindings = buildSlotBindings(validBeachId, timeSlots);
    const goldenBindings = buildGoldenBindings(validBeachId, goldenWindows);
    const candidates = [...slotBindings, ...goldenBindings].map(
      ({ candidate }) => candidate
    );
    const decisions = await evaluateMajorEventHoldCandidates({
      candidates,
      profileExperience: userSkillLevel,
    });
    const sanitized = sanitizeScoredForecastForMajorEventHold(
      response,
      validBeachId,
      slotBindings,
      goldenBindings,
      candidates,
      decisions
    );
    if (!extended) return createSuccessResponse(sanitized);

    // Days past the model forecast, from the FALLBACK rows scoring leaves out.
    // They take the slots' rating skill; a hold that clears any slot score clears them too.
    const holdClearedScores =
      sanitized.recommendationAvailability.state === "none" ||
      sanitized.timeSlots.some((slot) => slot.compositeScore === null);
    const storedRows = (forecasts ?? []) as EnhancedForecastEntity[];
    const outlookTimezone = beach.timezone || DEFAULT_TIMEZONE;
    const days = aggregateOutlookDays(storedRows, outlookTimezone);
    const rated = rateOutlookDays(days, holdClearedScores ? null : ratingSkillLevel);
    // A hold on a day past the model reaches no slot, so each rated day gets its own check.
    const outlookCandidates = buildOutlookCandidates(validBeachId, days, storedRows, outlookTimezone);
    const candidateList = [...outlookCandidates.values()];
    const outlookBoundary = rated.some((day) => day.sizeLabel !== null) && candidateList.length > 0
      ? resolveMajorEventHoldBoundary(
          candidateList,
          candidateList,
          await evaluateMajorEventHoldCandidates({
            candidates: candidateList,
            profileExperience: userSkillLevel,
          })
        )
      : null;
    const outlookDays: RatedOutlookDay[] = rated.map((day) => {
      const candidate = outlookCandidates.get(day.localDate);
      const allowed = candidate !== undefined &&
        outlookBoundary?.allowedCandidateIds.has(candidate.candidateId) === true;
      return allowed ? day : { ...day, sizeLabel: null };
    });
    return createSuccessResponse({ ...sanitized, outlookDays });
  },
  { optional: true, rejectInvalidCredentials: true, errorMessage: "Failed to fetch scored forecast" }
));

export const GET = withErrorNoStore(handleGet, "/api/forecasts/scored/[beachId]");
