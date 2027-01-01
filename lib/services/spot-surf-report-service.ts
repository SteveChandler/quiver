import "server-only";

import { cache } from 'react';
import { connection } from 'next/server';
import type { Beach } from '@/types/database';
import type { EnhancedForecastEntity } from '@/types/forecast';
import { computeSurfCall, computeSurfCallTiers, type SurfCallResult } from '@/lib/utils/surf-call-logic';
import { getTimezoneFromCoords } from '@/lib/utils/timezone-utils.server';
import { DEFAULT_TIMEZONE } from '@/lib/utils/timezone-constants';
import { formatDateInTimezone } from '@/lib/utils/date-time';
import { extractForecastDate } from '@/lib/utils/forecast-at-adapter';
import { localDateTimeToUTC } from '@/lib/utils/forecast-time-resolver';
import { createSupabaseServiceRoleClient } from '@/lib/supabase/server';
import { getBatchSunTimes } from '@/lib/services/discovery';
import { beachTideBand } from './discovery/window-selector/condition-limit';
import { loadTideSeriesByBeach, type TideSeriesClient, type TideSeriesSample } from '@/lib/services/tide-series-loader';
import type { PersonalizedForecastWindow } from '@/types/personalization';
import {
  buildForecastRecommendationContext,
  type ForecastRecommendationContext,
} from '@/lib/services/forecast-recommendation-context';
import { applyV51DisplayOverrideToForecasts } from '@/lib/services/forecast/v5-display-gate';
import { resolveTodayHeadline } from '@/lib/services/forecast/today-headline';
import {
  sanitizeSurfCallForMajorEventHold,
  type AuthorizedSurfCallTier,
  type MajorEventHoldSurfCallResult,
} from '@/lib/recommendations/major-event-hold/adapters/surf-call';
import { evaluateMajorEventHoldCandidates } from '@/lib/recommendations/major-event-hold/service';
import { resolveMajorEventHoldBoundary, withDisplayHoldCoverage } from '@/lib/recommendations/major-event-hold/adapters/shared';
import type { MajorEventHoldCandidate } from '@/lib/recommendations/major-event-hold/types';
import { aggregateDayForecasts, formatWaveRange } from '@/lib/utils/horizon-strip-utils';
import type { SpotAskTomorrowInputs } from '@/lib/app-store/spot-ask-tomorrow-height';
import type { PublicPresentCall } from '@/lib/utils/public-forecast-facts';
import { isDaylightInterval, type BeachSunTimes } from '@/lib/services/discovery/daylight-eligibility';
import { resolveImmediateForecast } from '@/lib/services/discovery/immediate-forecast';
import { DEFAULT_SKILL_LEVEL } from '@/lib/domains/user-preferences/skill-level';
import { withCurrentTide } from '@/lib/services/discovery/current-tide';
import { containsTime } from '@/lib/services/discovery/window-authority';

export interface SpotSurfReportResult {
  report: MajorEventHoldSurfCallResult;
  isTomorrow: boolean;
  forecastContext: ForecastRecommendationContext | null;
  /** The call for the hour in progress; `report` rates today's best window. Null when it is not known. */
  presentCall?: PublicPresentCall | null;
  /** Only produced by the cached spot report; `/api/surf/call` omits it. */
  hourlyForecasts?: PublicForecastHour[];
  hourlyForecastDay?: PublicForecastDay;
  /** Tomorrow's rows, only when the headline moved to tomorrow while today's rows stay in `hourlyForecasts`. */
  tomorrowHourlyForecasts?: PublicForecastHour[];
  /** Tomorrow's figures for the spot install asks; only set while the hero shows today. */
  tomorrowAsk?: SpotAskTomorrowInputs | null;
}

/** The call for the hour in progress, with the interval that a hold is checked against. */
type PresentCallRead = PublicPresentCall & { startsAt: string; endsAt: string; tideExitAt?: string };

interface CachedSpotSurfReportResult {
  report: SurfCallResult;
  isTomorrow: boolean;
  forecastContext: ForecastRecommendationContext | null;
  hourlyForecasts: PublicForecastHour[];
  hourlyForecastDay: PublicForecastDay;
  presentCall?: PresentCallRead | null;
  tomorrowHourlyForecasts?: PublicForecastHour[];
  tomorrowAsk?: SpotAskTomorrowInputs | null;
}

export type PublicForecastDay = 'today' | 'tomorrow';

/** Fields projected into the crawlable hourly table (keeps the cached payload small). */
const PUBLIC_FORECAST_HOUR_FIELDS = [
  'forecast_at',
  'wave_height',
  'swell_1_height',
  'swell_1_period',
  'swell_1_direction',
  'swell_2_height',
  'swell_2_period',
  'swell_2_direction',
  'wind_wave_height',
  'wind_wave_period',
  'wind_wave_direction',
  'wind_speed',
  'wind_direction',
  'tide_height',
  'tide_status',
  'confidence_score',
] as const;

export type PublicForecastHour = Pick<
  EnhancedForecastEntity,
  (typeof PUBLIC_FORECAST_HOUR_FIELDS)[number]
>;

const NO_POSITIVE_SURF_CALL_HOLD_EPOCH = 'no-positive-surf-call';

function surfCallCandidate(
  report: SurfCallResult,
  beachId: string,
): MajorEventHoldCandidate | null {
  if (
    typeof report.bestWindowStart !== 'string' ||
    typeof report.bestWindowEnd !== 'string'
  ) {
    return null;
  }
  return {
    candidateId:
      `surf-call:${beachId}:${report.bestWindowStart}:${report.bestWindowEnd}`,
    beachId,
    startsAt: report.bestWindowStart,
    endsAt: report.bestWindowEnd,
  };
}

function hasPositiveSurfCallSemantics(report: SurfCallResult): boolean {
  if (report.bestWindowStart !== null || report.bestWindowEnd !== null) {
    return true;
  }
  if (report.verdict !== 'NO') return true;
  if (!report.tiers) return false;
  return Object.values(report.tiers).some(({ verdict }) => verdict !== 'NO');
}

function unavailableUnboundSurfCall(
  report: SurfCallResult,
): MajorEventHoldSurfCallResult {
  return {
    ...report,
    verdict: 'NO',
    bestWindowStart: null,
    bestWindowEnd: null,
    windowMinutes: null,
    shortWindow: false,
    whySentence: '',
    score: null,
    peakTime: null,
    trendTags: [],
    character: null,
    tiers: null,
    recommendationAvailability: {
      state: 'none',
      reasonCode: 'hold_state_unavailable',
      holdEpoch: 'hold-state-unavailable',
    },
  };
}

function availableNonPositiveSurfCall(
  report: SurfCallResult,
): MajorEventHoldSurfCallResult {
  return {
    ...report,
    recommendationAvailability: {
      state: 'available',
      holdEpoch: NO_POSITIVE_SURF_CALL_HOLD_EPOCH,
    },
  };
}

async function applySurfCallMajorEventHold(
  result: CachedSpotSurfReportResult,
  beachId: string,
  profileExperience: unknown,
  authorizedTier: AuthorizedSurfCallTier,
): Promise<SpotSurfReportResult> {
  const { presentCall: presentRead, ...rest } = result;
  const candidate = surfCallCandidate(result.report, beachId);
  if (!candidate) {
    const report = hasPositiveSurfCallSemantics(result.report)
      ? unavailableUnboundSurfCall(result.report)
      : availableNonPositiveSurfCall(result.report);
    const held = report.recommendationAvailability.state === 'none';
    return {
      ...rest,
      report,
      forecastContext: held ? null : result.forecastContext,
      tomorrowAsk: held ? null : result.tomorrowAsk,
    };
  }

  const candidates = [candidate];
  const presentCandidate: MajorEventHoldCandidate | null = presentRead
    ? {
        candidateId: `surf-call-present:${beachId}:${presentRead.startsAt}`,
        beachId,
        startsAt: presentRead.startsAt,
        endsAt: presentRead.endsAt,
      }
    : null;
  const allDecisions = await evaluateMajorEventHoldCandidates({
    candidates: [withDisplayHoldCoverage(
      candidate,
      {
        start: result.forecastContext?.displayWindowStart,
        end: result.forecastContext?.displayWindowEnd,
        currentConditionsEnd: result.forecastContext?.currentConditionsEnd,
      },
      { start: result.forecastContext?.selectedWindowStart, end: result.forecastContext?.selectedWindowEnd },
    ), ...(presentCandidate ? [presentCandidate] : [])],
    profileExperience,
  });
  const decisions = allDecisions.filter(({ candidateId }) => candidateId !== presentCandidate?.candidateId);
  const report = sanitizeSurfCallForMajorEventHold(
    result.report,
    {
      candidateId: candidate.candidateId,
      beachId,
      authorizedTier,
    },
    candidates,
    decisions,
  );

  const held = report.recommendationAvailability.state === 'none';
  const presentAllowed = !held && presentCandidate !== null && resolveMajorEventHoldBoundary(
    [presentCandidate],
    [presentCandidate],
    allDecisions.filter(({ candidateId }) => candidateId === presentCandidate.candidateId),
  ).allowedCandidateIds.has(presentCandidate.candidateId);
  return {
    ...rest,
    report: presentAllowed && presentRead?.tideExitAt
      ? { ...report, currentConditionsEnd: presentRead.tideExitAt }
      : report,
    ...(presentRead && presentAllowed
      ? { presentCall: { verdict: presentRead.verdict, score: presentRead.score } }
      : {}),
    forecastContext: held ? null : result.forecastContext,
    tomorrowAsk: held ? null : result.tomorrowAsk,
  };
}

interface BuildReportOptions {
  isTomorrow?: boolean;
}

/**
 * Wrap `computeSurfCall` to also attach the per-skill tier verdict ladder.
 * The wrapper exists so the return sites in `buildRequestSurfReport` stay terse.
 */
function buildReport(
  window: PersonalizedForecastWindow | null,
  forecasts: EnhancedForecastEntity[],
  beach: Beach,
  options: BuildReportOptions,
): SurfCallResult {
  const surfCallOptions = { isTomorrow: options.isTomorrow };
  const baseline = computeSurfCall(window, forecasts, beach, surfCallOptions);
  const tiers = computeSurfCallTiers(window, forecasts, beach, surfCallOptions);

  return {
    ...baseline,
    score: clampScore(baseline.score),
    tiers,
    userTier: null,
    skillSource: null,
  };
}

/** Shorter than this, `computeSurfCall` lowers a call for its length; an hour in progress has no length to judge. */
const PRESENT_CALL_MINUTES = 180;

/** Use the public default explicitly. Ranking and immediate scoring disagree on null skill. */
function buildPresentCall(
  forecasts: EnhancedForecastEntity[],
  beach: Beach,
  timezone: string,
  now: Date,
  sunTimes: BeachSunTimes | undefined,
  tideSeries: readonly TideSeriesSample[] | undefined,
): PresentCallRead | null {
  // The signed-in call gives a dark hour no rating.
  if (!isDaylightInterval(now, new Date(now.getTime() + 1), timezone, sunTimes)) return null;
  const present = withCurrentTide(forecasts, beach, tideSeries, now);
  const current = resolveImmediateForecast({
    forecasts: present.forecasts, beach, userSkillLevel: DEFAULT_SKILL_LEVEL, currentTideBand: present.band,
  }, timezone, now, 'current-hour');
  if (!current || !Number.isFinite(current.score)) return null;

  const { forecast, start } = current;
  const end = new Date(start.getTime() + PRESENT_CALL_MINUTES * 60_000);
  const { verdict, score } = computeSurfCall({
    start,
    end,
    peakTime: start,
    tide: forecast.tide_status || 'Unknown',
    wind: forecast.wind_speed ?? '',
    waveHeight: forecast.wave_height || 'Unknown',
    wavePeriod: forecast.wave_period || 'Unknown',
    dataSource: forecast.data_source || 'FALLBACK',
    confidence: forecast.confidence_score || 50,
    timezone,
    score: present.skip ? Math.min(current.score, present.skip.verdictCeiling) : current.score,
  }, [forecast], beach, present.skip ? { verdict: 'NO' } : {});
  return {
    verdict, score: clampScore(score), startsAt: start.toISOString(), endsAt: end.toISOString(),
    ...(verdict !== 'NO' && present.tideExitAt ? { tideExitAt: present.tideExitAt.toISOString() } : {}),
  };
}

function clampScore(score: number | null): number | null {
  return score == null ? null : Math.max(0, Math.min(100, score));
}

/** Cookie-free, request-scoped report; personalization happens after hydration. */
export async function getSpotSurfReportPublic(beach: Beach): Promise<SpotSurfReportResult | null> {
  if (!beach.id) return null;

  // Outside the catch: Next must be able to interrupt static prerendering.
  await connection();

  try {
    return await getRequestSurfReport(JSON.stringify(canonicalizeBeachForSurfCall(beach)));
  } catch (error) {
    console.error('[getSpotSurfReportPublic] Error:', {
      beachId: beach.id,
      message: error instanceof Error ? error.message : 'Unknown error',
    });
    return null;
  }
}

/**
 * Canonicalize a beach to the stable subset that surf-call computation
 * actually reads. A serialized key lets different projections of the same
 * beach share one report within a render, without retaining it across requests.
 *
 * IMPORTANT: the field set below MUST mirror every `beach.*` read inside
 * `lib/services/discovery/window-selector/*` and `lib/utils/surf-call-logic.ts`.
 * Adding a new beach-field read in either path without extending this list
 * silently degrades the canonicalized beach to `undefined` for that field,
 * which can flip a verdict in production while leaving every test green.
 * If you add a read, add the field here and to every caller's beach projection.
 */
function canonicalizeBeachForSurfCall(beach: Beach): Beach {
  const b = beach as unknown as Record<string, unknown>;
  return {
    id: b.id,
    name: b.name,
    slug: b.slug,
    lat: b.lat ?? null,
    lon: b.lon ?? null,
    city: b.city ?? null,
    state: b.state ?? null,
    country: b.country ?? null,
    region: b.region ?? null,
    timezone: b.timezone ?? null,
    break_type: b.break_type ?? null,
    skill_level: b.skill_level ?? null,
    cdip_station: b.cdip_station ?? null,
    cdip_eligible: b.cdip_eligible ?? null,
    wind_offshore_deg: b.wind_offshore_deg ?? null,
    wind_offshore_tol_deg: b.wind_offshore_tol_deg ?? null,
    // Absence identifies a partial beach in the window scorer. Preserve a full row's explicit null.
    ...(Object.hasOwn(b, 'aspect_deg') ? { aspect_deg: b.aspect_deg ?? null } : {}),
    learned_conditions: b.learned_conditions ?? null,
    wind_cross_shore_ok_kt: b.wind_cross_shore_ok_kt ?? null,
    wind_onshore_bad_kt: b.wind_onshore_bad_kt ?? null,
    max_wind_onshore_mph: b.max_wind_onshore_mph ?? null,
    max_wind_any_mph: b.max_wind_any_mph ?? null,
    swell_window_min_deg: b.swell_window_min_deg ?? null,
    swell_window_max_deg: b.swell_window_max_deg ?? null,
    swell_window_center_deg: b.swell_window_center_deg ?? null,
    swell_window_halfwidth_deg: b.swell_window_halfwidth_deg ?? null,
    swell_access_factors: b.swell_access_factors ?? null,
    wind_exposure_factors: b.wind_exposure_factors ?? null,
    shoaling_factors: b.shoaling_factors ?? null,
    preferred_tide_direction: b.preferred_tide_direction ?? null,
    preferred_tide_ft_min: b.preferred_tide_ft_min ?? null,
    preferred_tide_ft_max: b.preferred_tide_ft_max ?? null,
    tide_direction_sensitivity: b.tide_direction_sensitivity ?? null,
    preference_model: b.preference_model ?? null,
    features: b.features ?? null,
    hazards: b.hazards ?? null,
    average_rating: b.average_rating ?? null,
    review_count: b.review_count ?? null,
  } as unknown as Beach;
}

function toPublicForecastHour(forecast: EnhancedForecastEntity): PublicForecastHour {
  return Object.fromEntries(
    PUBLIC_FORECAST_HOUR_FIELDS.map(field => [field, forecast[field] ?? null]),
  ) as PublicForecastHour;
}

// Share the safety decision with metadata and the body for this render only.
const getRequestSurfReport = cache(async (beachKey: string): Promise<SpotSurfReportResult> => {
  const beach = JSON.parse(beachKey) as Beach;
  const result = await buildRequestSurfReport(beach);
  return applySurfCallMajorEventHold(result, beach.id, null, null);
});

/**
 * The same cookie-free report for a cross-request cache. `unstable_cache`
 * forbids `connection()`, and a failed forecast read throws here so a cache
 * never keeps an outage as a beach with no call.
 */
export async function getSpotSurfReportPublicForSharedCache(beach: Beach): Promise<SpotSurfReportResult> {
  const canonical = JSON.parse(JSON.stringify(canonicalizeBeachForSurfCall(beach))) as Beach;
  const result = await buildRequestSurfReport(canonical, { throwOnReadError: true });
  return applySurfCallMajorEventHold(result, canonical.id, null, null);
}

function headlineForecasts(
  window: PersonalizedForecastWindow | null,
  forecasts: EnhancedForecastEntity[],
  beachId: string,
): EnhancedForecastEntity[] {
  // The peak can advance to now. The row the selector scored stays the same.
  const source = window?.sourceForecast;
  if (!window || !source || source.beach_id !== beachId) return forecasts;
  return containsTime(window.start, window.end, new Date(source.forecast_at)) ? [source] : forecasts;
}

/**
 * Tomorrow as this page would show it: the hero's resolver and context builder
 * in tomorrow mode, and the day strip's tomorrow card, from the rows the hero
 * already read. No extra query.
 */
function buildTomorrowAskInputs(
  beach: Beach,
  tomorrowForecasts: EnhancedForecastEntity[],
  sunTimesCache: Awaited<ReturnType<typeof getBatchSunTimes>>,
  timezone: string,
  tideSeries?: readonly TideSeriesSample[],
): SpotAskTomorrowInputs | null {
  if (tomorrowForecasts.length === 0) return null;

  const headline = resolveTodayHeadline({
    forecasts: tomorrowForecasts,
    beach,
    userPrefs: null,
    horizonHours: 48,
    sunTimesCache,
    tideSeries,
    rideabilityBand: null,
    userSkillLevel: DEFAULT_SKILL_LEVEL,
  });
  const context = buildForecastRecommendationContext({
    beach,
    forecasts: headlineForecasts(headline?.window ?? null, tomorrowForecasts, beach.id),
    window: headline?.window ?? null,
    timezone,
  });
  const [day] = aggregateDayForecasts(tomorrowForecasts, beach, {
    maxDays: 1,
    timezone,
    sunTimesCache,
  });
  const tableLabel = day
    ? day.headlineLabel ?? formatWaveRange(day.minHeight, day.maxHeight)
    : null;

  return { context, tableLabel };
}

interface BuildRequestSurfReportOptions {
  /** Throw on a failed forecast read instead of returning an empty report. */
  throwOnReadError?: boolean;
}

async function buildRequestSurfReport(
  beach: Beach,
  options: BuildRequestSurfReportOptions = {},
): Promise<CachedSpotSurfReportResult> {
  const beachId = beach.id;
  // 1. Determine beach timezone
  const beachTz = beach.lat != null && beach.lon != null
    ? getTimezoneFromCoords(beach.lat, beach.lon)
    : DEFAULT_TIMEZONE;

  // 2. Determine "today" and "tomorrow" in beach timezone
  const now = new Date();
  const todayStr = formatDateInTimezone(now, beachTz);
  // Advance the calendar date; elapsed 24-hour periods skip/repeat dates at DST.
  const tomorrow = new Date(`${todayStr}T00:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const tomorrowStr = tomorrow.toISOString().slice(0, 10);

  const dayAfterTomorrow = new Date(new Date(tomorrowStr + 'T00:00:00Z').getTime() + 86400000).toISOString().split('T')[0];
  const startIso = localDateTimeToUTC(todayStr, '00:00:00', beachTz).toISOString();
  const endIso = localDateTimeToUTC(dayAfterTomorrow, '00:00:00', beachTz).toISOString();
  const supabase = createSupabaseServiceRoleClient();
  const forecastQuery = supabase
    .from('enhanced_forecasts')
    .select('*')
    .eq('beach_id', beachId)
    .gte('forecast_at', startIso)
    .lt('forecast_at', endIso)
    .order('forecast_at', { ascending: true })
    .limit(48);

  const tides = beachTideBand(beach)
    ? loadTideSeriesByBeach(supabase as unknown as TideSeriesClient, [beachId], startIso, endIso)
      .catch((error: unknown) => {
        if (options.throwOnReadError) throw error;
        console.warn('[getRequestSurfReport] Tide series unavailable', {
          beachId, message: error instanceof Error ? error.message : 'Unknown error',
        });
        return null;
      })
    : null;
  const [sunTimesCache, { data, error }, tidesByBeach] = await Promise.all([
    getBatchSunTimes([beachId], [todayStr, tomorrowStr]),
    forecastQuery,
    tides,
  ]);
  const tideSeries = tidesByBeach?.get(beachId);

  if (error) {
    if (options.throwOnReadError) {
      throw new Error(`Forecast read failed for beach ${beachId}: ${error.message}`);
    }
    console.error('[getRequestSurfReport] Database error:', {
      beachId,
      message: error.message,
      code: error.code,
    });
    return {
      report: buildReport(null, [], beach, {}),
      isTomorrow: false,
      forecastContext: null,
      hourlyForecasts: [],
      hourlyForecastDay: 'today',
    };
  }

  if (!data || data.length === 0) {
    return {
      report: buildReport(null, [], beach, {}),
      isTomorrow: false,
      forecastContext: null,
      hourlyForecasts: [],
      hourlyForecastDay: 'today',
    };
  }

  const forecasts = await applyV51DisplayOverrideToForecasts(
    data as EnhancedForecastEntity[],
    { enabled: true },
  );

  // 4. Filter to today first; fall back to tomorrow if no viable window today
  const todayForecasts = forecasts.filter(f => extractForecastDate(f.forecast_at, beachTz) === todayStr);
  const tomorrowForecasts = forecasts.filter(f => extractForecastDate(f.forecast_at, beachTz) === tomorrowStr);
  const hasTodayForecasts = todayForecasts.length > 0;
  const publicHourlyForecasts = hasTodayForecasts ? todayForecasts : tomorrowForecasts;
  const hourlyForecastDay: PublicForecastDay = hasTodayForecasts ? 'today' : 'tomorrow';
  // Try today's forecasts first
  if (todayForecasts.length > 0) {
    const headline = resolveTodayHeadline({
      forecasts: todayForecasts,
      beach,
      userPrefs: null,
      horizonHours: 24,
      sunTimesCache,
      tideSeries,
      rideabilityBand: null,
      userSkillLevel: DEFAULT_SKILL_LEVEL,
    });

    if (headline) {
      const selected = headlineForecasts(headline.window, todayForecasts, beachId);
      const active = headline.window.displayWindowStart <= now && now < headline.window.displayWindowEnd;
      const rows = active ? withCurrentTide(selected, beach, tideSeries, now).forecasts : selected;
      const forecastContext = buildForecastRecommendationContext({
        beach,
        forecasts: rows,
        window: headline.window,
        timezone: beachTz,
      });
      return {
        report: buildReport(headline.window, rows, beach, { isTomorrow: false }),
        presentCall: buildPresentCall(todayForecasts, beach, beachTz, now, sunTimesCache.get(beachId), tideSeries),
        isTomorrow: false,
        forecastContext,
        hourlyForecasts: publicHourlyForecasts.map(toPublicForecastHour),
        hourlyForecastDay,
        tomorrowAsk: buildTomorrowAskInputs(beach, tomorrowForecasts, sunTimesCache, beachTz, tideSeries),
      };
    }
  }

  // Fall back to tomorrow if today has no viable window (or no data)
  if (tomorrowForecasts.length > 0) {
    const headline = resolveTodayHeadline({
      forecasts: tomorrowForecasts,
      beach,
      userPrefs: null,
      horizonHours: 48,
      sunTimesCache,
      tideSeries,
      rideabilityBand: null,
      userSkillLevel: DEFAULT_SKILL_LEVEL,
    });

    if (headline) {
      const rows = headlineForecasts(headline.window, tomorrowForecasts, beachId);
      const forecastContext = buildForecastRecommendationContext({
        beach,
        forecasts: rows,
        window: headline.window,
        timezone: beachTz,
      });
      return {
        report: buildReport(headline.window, rows, beach, { isTomorrow: true }),
        isTomorrow: true,
        forecastContext,
        hourlyForecasts: publicHourlyForecasts.map(toPublicForecastHour),
        hourlyForecastDay,
        ...(hasTodayForecasts && { tomorrowHourlyForecasts: tomorrowForecasts.map(toPublicForecastHour) }),
      };
    }
    return {
      report: buildReport(null, tomorrowForecasts, beach, { isTomorrow: true }),
      isTomorrow: true,
      forecastContext: buildForecastRecommendationContext({
        beach,
        forecasts: tomorrowForecasts,
        window: null,
        timezone: beachTz,
      }),
      hourlyForecasts: publicHourlyForecasts.map(toPublicForecastHour),
      hourlyForecastDay,
      ...(hasTodayForecasts && { tomorrowHourlyForecasts: tomorrowForecasts.map(toPublicForecastHour) }),
    };
  }

  // Keep today's physical forecast crawlable even when no recommendation window exists.
  if (todayForecasts.length > 0) {
    return {
      report: buildReport(null, todayForecasts, beach, { isTomorrow: false }),
      isTomorrow: false,
      forecastContext: buildForecastRecommendationContext({
        beach,
        forecasts: todayForecasts,
        window: null,
        timezone: beachTz,
      }),
      hourlyForecasts: publicHourlyForecasts.map(toPublicForecastHour),
      hourlyForecastDay,
      tomorrowAsk: buildTomorrowAskInputs(beach, tomorrowForecasts, sunTimesCache, beachTz),
    };
  }

  // No forecast data for either day
  return {
    report: buildReport(null, [], beach, {}),
    isTomorrow: false,
    forecastContext: null,
    hourlyForecasts: [],
    hourlyForecastDay: 'today',
  };
}
