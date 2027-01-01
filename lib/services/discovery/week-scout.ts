import 'server-only';

import { createHash } from 'node:crypto';
import { createSupabaseServiceRoleClient } from '@/lib/supabase/server';
import { recordStage, timeStage, timeStageSync } from '@/lib/observability/request-timing';
import { resolveRecommendationLabel } from './recommendation-label';
import {
  getCanonicalPersonalCall,
  getCanonicalRecommendationLabel,
} from '@/lib/recommendations/canonical-decision/discovery-adapter';
import { getProfileExperienceLevel } from '@/lib/profile/skill-level';
import { fetchUserSizeClasses } from '@/lib/profile/board-classes';
import { batchFetchForecasts } from '@/lib/services/discovery/forecast-batch-fetcher';
import { getBatchSunTimes } from '@/lib/services/discovery/surf-discovery-orchestrator';
import {
  fetchWeekScoutRankingContext,
  fetchWeekScoutMatchEvidence,
  calculatePersonalizationBonus,
  type PersonalizationContext,
} from '@/lib/services/discovery/personalization-layer';
import {
  selectBestWindows,
  scoreWindowConditionDetails,
  scoreWindowConditionScore,
  scoreWindowWithComposite,
  getLocalDateStr,
  type WindowConditionScoreDetails,
} from '@/lib/services/discovery/window-selector';
import {
  daypartForTime,
  selectBeachDayWindows,
  type AuthoritativeWindow,
} from '@/lib/services/discovery/window-authority';
import {
  beachToSpotProfile,
  getDiscoveryScoringEngine,
  scoreBeachWithEngine,
} from '@/lib/domains/scoring';
import { rerankHero, type RerankResult } from '@/lib/services/discovery/hero-ranking';
import { resolveBeachTimezone } from '@/lib/utils/timezone-utils';
import { zonedWallClockToUtc } from './local-date';
import {
  getSkillLevelOrDefault,
  type SkillLevel,
} from '@/lib/domains/user-preferences';
import type { SizeClass } from '@/lib/domains/rideability';
import type { SpotProfile } from '@/lib/domains/spot-profile/types';
import type { Beach } from '@/types/database';
import type { EnhancedForecastEntity } from '@/types/forecast';
import type {
  DetailedScore,
  PersonalizedForecastWindow,
  SurfDiscoveryRecommendation,
} from '@/types/personalization';
import {
  sanitizeWeekScoutForMajorEventHold,
  type MajorEventHoldWeekScoutResponse,
} from '@/lib/recommendations/major-event-hold/adapters/week-scout';
import { evaluateMajorEventHoldCandidates } from '@/lib/recommendations/major-event-hold/service';
import { withDisplayHoldCoverage } from '@/lib/recommendations/major-event-hold/adapters/shared';
import { rankBeaches } from '@/lib/recommendations/selection';
import type { WaterQualityHoldResolution } from '@/lib/recommendations/major-event-hold/water-quality';
import type { MajorEventHoldCandidate } from '@/lib/recommendations/major-event-hold/types';
import {
  calculateDriveRangeDistancePenalty,
  compareDiscoveryRecommendations,
  WORTH_THE_DRIVE_DISTANCE_MILES,
  WORTH_THE_DRIVE_REASON,
} from '@/lib/services/discovery/distance-friction';
import { calculateDistanceInMiles } from '@/lib/utils/distance-utils';
import { getDirectionDegrees } from '@/lib/utils/number-parsing';
import { pickDominantSwell } from '@/lib/domains/conditions';
import {
  beachDisplaySwellWindow,
  formatDisplaySwellPeriod,
  resolveDisplaySwell,
} from '@/lib/domains/conditions/display-swell';
import { degreeToCardinal } from '@/lib/utils/geo-utils';
import type { Coordinates } from '@/lib/types/coordinates';
import {
  buildCanonicalSessionDecision,
  candidateHasSafetyVeto,
  type CanonicalDecisionCandidate,
  type CanonicalSessionDecision,
} from '@/lib/recommendations/canonical-decision';

import { overlapsSessionTime, type SessionTime } from '@/lib/scoring/session-time-preference';
import {
  SWELL_EVENT_BASELINE_LOOKBACK_HOURS,
  SWELL_EVENT_KEY_REUSE_DAYS,
  loadRecentSwellSnapshots,
  loadSwellCrossingHistory,
  loadSwellForecastRows,
  type SwellCrossingHistory,
  type SwellEventForecastRow,
  type SwellEventSnapshot,
} from '@/lib/alerts/swell-events';
import { createContextLogger } from '@/lib/logger';
import {
  buildWeekScoutSwells,
  weekScoutRideableBands,
  weekScoutWaveHeightFt,
  type WeekScoutSwell,
} from '@/lib/services/discovery/week-scout-swells';
import { isHourlyBridgeEnabledFor } from '@/lib/flags/tide-swing';
import { isSkillAwareGoChecksOn } from '@/lib/flags/skill-aware-go-checks';
import { loadTideSeriesByBeach, type TideSeriesClient, type TideSeriesSample } from '@/lib/services/tide-series-loader';
import { bridgeBeachForecastRows } from '@/lib/services/discovery/hourly-bridge-rows';
import { beachTideBand } from './window-selector/condition-limit';
import { localDateTimeToUTC } from '@/lib/utils/forecast-time-resolver';
import { runWithScoringMemo } from '@/lib/domains/scoring/scoring-memo-scope';
import {
  codeContradictsVerdict,
  isLeadCode,
  prependReasons,
  reasonList,
  reasonsForVerdict,
  type ReasonCode,
} from '@/lib/domains/scoring/reason-sentences';
import { orderSizeClasses } from '@/lib/domains/rideability';

const WEEK_SCOUT_SCORER_VERSION = 'week-scout-v2:day-window-authority-v1';
/** Window ids hash the scorer version, so bridged scoring gets its own ids and flag-off ids stay. */
const WEEK_SCOUT_HOURLY_BRIDGE_SUFFIX = '+hourly-bridge-v1';
/** Skill-aware go checks label windows by another rule, so they get their own ids. */
const WEEK_SCOUT_SKILL_AWARE_SUFFIX = '+skill-aware-go-v1';
const HOUR_MS = 60 * 60 * 1000;
// Fallback life of an answer when the request's local date cannot give a day end.
const WEEK_SCOUT_FALLBACK_TTL_MS = 60 * 60 * 1000;
// A correct local date ends within 25 h (a DST day); a client date ahead of ours must not stretch it.
const WEEK_SCOUT_MAX_TTL_MS = 25 * 60 * 60 * 1000;
const WEEK_SCOUT_RESPONSE_RANK_LIMIT = 8;
// The swell reads start with the forecast fetch, so this bounds the extra
// wait after the main result is ready; a slower snapshot read omits `swells`.
const WEEK_SCOUT_SWELLS_SNAPSHOT_TIMEOUT_MS = 1500;
// Crossing rarity looks back over the last 30 days of snapshot runs.
const SWELL_CROSSING_HISTORY_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
// The week's headline pick stays inside this many days; later days are an early look.
const HEADLINE_DAY_COUNT = 7;
const log = createContextLogger('WeekScout');

export type WeekScoutBucket = 'morning' | 'midday' | 'evening';
export type WeekScoutVerdict = 'worth_it' | 'maybe' | 'skip';
export type WeekScoutDayExclusionReason =
  | 'no_forecasts'
  | 'no_safe_windows'
  | 'no_rideable_windows'
  | 'no_recommendable_windows'
  | 'major_event_hold';

export interface WeekScoutRequest {
  candidateBeachIds: string[];
  localTimezone: string;
  startLocalDate: string;
  dayCount: 7 | 10;
  userLocation?: Coordinates;
  /** The surfer's drive range; beaches inside it carry no distance friction. */
  driveRadiusMiles?: number;
  /** Complete-radius routes opt into row-level source freshness enforcement. */
  requirePerRowFreshness?: boolean;
  /** profiles.preferred_session_time; the session pick stays inside it when any window does. */
  sessionTime?: SessionTime | null;
  /** Adds the flagged `swells` planning field; any failure omits it. */
  includeSwells?: boolean;
}

export interface WeekScoutDaysRequest extends Omit<WeekScoutRequest, 'dayCount'> {
  dayCount: number;
}

/** `/api/surf/call`'s `sessionDecision.verdict` vocabulary. */
type WeekScoutPersonalVerdict = 'go' | 'maybe' | 'no';
/** The labels a client prints for a call; EPIC stays off until the server can mark a day rare. */
export type WeekScoutPersonalLabel = 'EPIC' | 'GOOD' | 'FAIR' | 'RIDEABLE' | 'MEH';

/**
 * The call Beach Detail makes for this window, additive and present only for a
 * signed-in user on a window that carries a verdict. It is computed by the same
 * canonical decision as `/api/surf/call` (skill, personal match, decision
 * effects), so a card can print the label Detail prints: a `maybe` never reads
 * above FAIR, however high `conditionScore` is. `verdict` maps onto it:
 * worth_it = go, maybe = maybe, skip = no.
 */
interface WeekScoutPersonalCall {
  personalVerdict?: WeekScoutPersonalVerdict;
  personalLabel?: WeekScoutPersonalLabel;
}

export interface WeekScoutRankedSpotResponse extends WeekScoutPersonalCall {
  beachId: string;
  beachName: string;
  conditionScore: number;
  rankingScore: number;
  verdict: WeekScoutVerdict;
  reason?: string;
  /**
   * This spot's own conditions at the window.
   *
   * Additive, and the point of the field: clients had only three scores per
   * ranked spot, so every row in the list could say no more than "good
   * conditions" — identical text for every entry, since the window's own
   * `forecast` describes the representative beach, not each spot. The data was
   * already computed here and discarded during the mapping below.
   */
  forecast: {
    waveHeight: string | null;
    period: string | null;
    swellDirection: string | null;
    windSpeed: string | null;
    windDirection: string | null;
    components?: WeekScoutForecastComponent[];
    /** Existing scorer's dominant partition, only when all inputs identify one. */
    scoringComponent?: WeekScoutForecastComponent['kind'] | null;
  };
}

/**
 * A source partition from the exact forecast row scored for this window.
 * This is presentation data only; it must not be used to alter ranking.
 */
export interface WeekScoutForecastComponent {
  kind: 'swell_1' | 'swell_2' | 'wind_sea';
  height: string | null;
  period: string | null;
  direction: string | null;
  heightUnit: 'ft';
  periodUnit: 's';
  directionUnit: null;
  validAt: string;
  source: string | null;
}

export interface WeekScoutWindowResponse extends WeekScoutPersonalCall {
  id: string;
  bucket: WeekScoutBucket;
  start: string;
  end: string;
  displayWindowStart: string;
  displayWindowEnd: string;
  /** Additive, NOW only; a Week Scout window never sets it. Kept for clients that read it. */
  currentConditionsEnd?: string;
  peakTime: string;
  beachId: string;
  isBeachDayBest: boolean;
  conditionScore: number;
  rankingScore: number;
  verdict: WeekScoutVerdict;
  rideable: boolean;
  safe: boolean;
  confidence: number | null;
  forecast: {
    waveHeight: string | null;
    period: string | null;
    swellDirection: string | null;
    windSpeed: string | null;
    windDirection: string | null;
    components?: WeekScoutForecastComponent[];
    /** Existing scorer's dominant partition, only when all inputs identify one. */
    scoringComponent?: WeekScoutForecastComponent['kind'] | null;
    waterTemp?: string | null;
    tideHeightFt: number | null;
    tidePhase: string | null;
    freshnessAt: string;
  };
  takeaway: string | null;
  rankedSpots: WeekScoutRankedSpotResponse[];
}

export interface WeekScoutDayResponse {
  localDate: string;
  /**
   * Additive: present only on days 7+ after `startLocalDate`. These days are
   * ranked per day but never carry the week's session pick.
   */
  earlyLook?: true;
  windows: WeekScoutWindowResponse[];
  bestWindowId: string | null;
  bestDayWindow: WeekScoutWindowResponse | null;
  exclusionReasons: WeekScoutDayExclusionReason[];
  /**
   * Additive, for diagnostics (quiver#1741): the day's best window before the week's session
   * pick replaced it, equal to `bestWindowId` when nothing replaced it. It is taken after the
   * preferred-session-time choice, so it is not always the day rank's own pick. No client reads
   * it, and the window itself can be compacted out of `windows`.
   */
  preSessionBestWindowId?: string | null;
  /**
   * Additive, opt-in (`?fartherOut=1`): a beach past the drive range, at most
   * 45 drive minutes out, whose best window is at least one label above this
   * day's best. Absent when there is no such beach.
   */
  fartherOut?: WeekScoutFartherOut;
}

export interface WeekScoutFartherOut {
  beachId: string;
  beachName: string;
  waveHeight: string | null;
  personalLabel: WeekScoutPersonalLabel;
  /** The day part the app names; beach detail shows its own clock window, so the row shows no clock time. */
  bucket: WeekScoutBucket;
  displayWindowStart: string;
  displayWindowEnd: string;
  /** lib/profile/drive-range.ts rule, rounded up to the next 5. */
  driveMinutes: number;
  /** From the request's scope anchor to the beach. */
  direction: 'north' | 'south' | 'east' | 'west';
}

export interface WeekScoutResponse {
  generatedAt: string;
  scorerVersion: string;
  candidateFingerprint: string;
  days: WeekScoutDayResponse[];
}

interface WeekScoutCoverageBucket {
  bucket: WeekScoutBucket;
  eligible: number;
  evaluated: number;
  missing: number;
  /** Rows reached selection but did not form a viable/daily window. */
  noWindow: number;
  /** Filled after hold evaluation; null means the service cannot isolate it. */
  held: number | null;
}

interface WeekScoutCoverageDay {
  localDate: string;
  eligible: number;
  evaluated: number;
  missing: number;
  excluded: null;
  buckets: WeekScoutCoverageBucket[];
}

export interface WeekScoutCoverage {
  expiresAt: string;
  days: WeekScoutCoverageDay[];
}

export type CanonicalWeekScoutResponse = MajorEventHoldWeekScoutResponse & {
  sessionDecision: CanonicalSessionDecision;
  coverage?: WeekScoutCoverage;
  /** The preferred session time the session pick was limited to; null when it came from all windows. */
  sessionTimePreference?: SessionTime | null;
  /** Flagged, additive: detected swells joined to this response's windows. */
  swells?: WeekScoutSwell[];
};

interface GeneratedWeekScoutContext {
  heldResponse: MajorEventHoldWeekScoutResponse;
  beaches: Beach[];
  forecastsByBeach: Map<string, EnhancedForecastEntity[]>;
  userSkillLevel: SkillLevel | null;
  /** The skill the engine rates with: beginner for a missing skill under skill-aware go checks. */
  ratingSkillLevel: SkillLevel | null;
  boardClasses: SizeClass[];
  generatedAt: string;
  now: Date;
  coverage: WeekScoutCoverage;
}

interface PersonalizationBonus {
  affinityBonus: number;
  personalizationBonus: number;
  reasons: string[];
  reasonCodes?: ReasonCode[];
}

interface ScoreBeachOptions {
  affinityBonus?: number;
  userSkillLevel?: SkillLevel | null;
  beachSkillLevel?: string | null;
}

export interface WeekScoutServiceDependencies {
  now: Date;
  fetchBeaches: (ids: string[]) => Promise<Beach[]>;
  fetchForecasts: (
    beaches: Beach[],
    forecastWindowHours: number,
    options?: { requirePerRowFreshness?: boolean },
  ) => Promise<Map<string, EnhancedForecastEntity[]>>;
  fetchSunTimes: (
    beachIds: string[],
    dates: string[],
  ) => Promise<Map<string, { sunrises: Date[]; sunsets: Date[] }>>;
  fetchRankingContext: typeof fetchWeekScoutRankingContext;
  fetchSkill: (userId: string) => Promise<SkillLevel | null>;
  fetchBoardClasses?: (userId: string) => Promise<SizeClass[]>;
  fetchMatchEvidence: typeof fetchWeekScoutMatchEvidence;
  calculatePersonalizationBonus: (
    beach: Beach,
    forecast: EnhancedForecastEntity,
    context: PersonalizationContext,
  ) => PersonalizationBonus;
  selectBestWindows: typeof selectBestWindows;
  scoreWindowCondition: (
    forecast: EnhancedForecastEntity,
    beach: Beach,
    skillLevel?: SkillLevel | null,
    boardClasses?: readonly SizeClass[],
  ) => number;
  scoreWindowConditionDetails?: (
    forecast: EnhancedForecastEntity,
    beach: Beach,
    skillLevel?: SkillLevel | null,
    boardClasses?: readonly SizeClass[],
  ) => Pick<WindowConditionScoreDetails, 'score' | 'boardClass'>;
  scoreBeach: (
    beach: Beach,
    forecast: EnhancedForecastEntity,
    options?: ScoreBeachOptions,
  ) => DetailedScore;
  beachToSpotProfile: (beach: Beach) => SpotProfile;
  rankWindows: (recommendations: SurfDiscoveryRecommendation[]) => RerankResult;
  loadSwellSnapshots?: (beachIds: string[], since: Date) => Promise<SwellEventSnapshot[]>;
  loadSwellCrossingHistory?: (beachIds: string[], since: Date) => Promise<SwellCrossingHistory>;
  /** Narrow past swell rows for the detector baseline; never feeds window selection. */
  loadSwellHistory?: (beachIds: string[], from: Date, to: Date) => Promise<Map<string, SwellEventForecastRow[]>>;
  /** Hourly tides for the ranked windows and optional hourly bridge. */
  fetchTideSeries?: (beachIds: string[], startIso: string, endIso: string) => Promise<Map<string, TideSeriesSample[]>>;
}

interface DraftWindow {
  response: Omit<WeekScoutWindowResponse, 'rankingScore' | 'rankedSpots'>;
  recommendation: SurfDiscoveryRecommendation;
  /** Code of the takeaway line; the final window verdict decides if it may show. */
  takeawayCode: ReasonCode;
}

const BUCKETS: readonly WeekScoutBucket[] = ['morning', 'midday', 'evening'];

function hash(parts: string[]): string {
  return createHash('sha256').update(parts.join('|')).digest('hex');
}

function addLocalDays(localDate: string, days: number): string {
  const date = new Date(`${localDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Whole local days from `startLocalDate` to `localDate`. */
function localDayOffset(startLocalDate: string, localDate: string): number {
  return Math.round(
    (Date.parse(`${localDate}T00:00:00.000Z`) - Date.parse(`${startLocalDate}T00:00:00.000Z`)) / DAY_MS,
  );
}

function isEarlyLookDay(startLocalDate: string, localDate: string): boolean {
  return localDayOffset(startLocalDate, localDate) >= HEADLINE_DAY_COUNT;
}

function weekScoutScorerVersion(skillAware = false): string {
  const version = isHourlyBridgeEnabledFor('week-scout')
    ? `${WEEK_SCOUT_SCORER_VERSION}${WEEK_SCOUT_HOURLY_BRIDGE_SUFFIX}`
    : WEEK_SCOUT_SCORER_VERSION;
  return skillAware ? `${version}${WEEK_SCOUT_SKILL_AWARE_SUFFIX}` : version;
}

const defaultScoreWindowConditionDetails: NonNullable<WeekScoutServiceDependencies['scoreWindowConditionDetails']> = (
  forecast,
  beach,
  skillLevel,
  boardClasses,
) => scoreWindowConditionDetails(forecast, beach, skillLevel, null, boardClasses);

/**
 * Include the last daylight hours for beaches a few zones west of the request.
 */
function headlineTideWindow(request: WeekScoutDaysRequest, now: Date, hasTideBand: boolean): { startIso: string; endIso: string } {
  const headlineEnd = localDateTimeToUTC(
    addLocalDays(request.startLocalDate, hasTideBand ? request.dayCount : Math.min(request.dayCount, HEADLINE_DAY_COUNT)),
    '00:00:00',
    request.localTimezone,
  );
  return {
    startIso: new Date(now.getTime() - 2 * HOUR_MS).toISOString(),
    endIso: new Date(headlineEnd.getTime() + 6 * HOUR_MS).toISOString(),
  };
}

/**
 * Bridged hourly rows for daylight on headline days 0-6 only, from the current hour on. Days are
 * the beach's local days, as the slots group them. Early-look days never carry the headline, so
 * they keep their 3-hourly rows and their cost.
 */
function bridgeHeadlineForecasts(
  beaches: readonly Beach[],
  forecastsByBeach: Map<string, EnhancedForecastEntity[]>,
  tideByBeach: Map<string, TideSeriesSample[]> | null,
  sunTimes: Map<string, { sunrises: Date[]; sunsets: Date[] }>,
  startLocalDate: string,
  now: Date,
): Map<string, EnhancedForecastEntity[]> {
  const bridged = new Map(forecastsByBeach);
  const headlineEndDate = addLocalDays(startLocalDate, HEADLINE_DAY_COUNT);
  for (const candidate of beaches) {
    const rows = forecastsByBeach.get(candidate.id);
    if (!rows || rows.length === 0) continue;
    const timezone = resolveBeachTimezone(candidate.timezone);
    bridged.set(candidate.id, bridgeBeachForecastRows(rows, {
      timezone,
      tide: tideByBeach?.get(candidate.id) ?? null,
      sunTimes: sunTimes.get(candidate.id),
      startMs: Math.max(
        now.getTime() - HOUR_MS,
        localDateTimeToUTC(startLocalDate, '00:00:00', timezone).getTime(),
      ),
      endMs: localDateTimeToUTC(headlineEndDate, '00:00:00', timezone).getTime(),
    }));
  }
  return bridged;
}

function slotKey(localDate: string, bucket: WeekScoutBucket): string {
  return `${localDate}|${bucket}`;
}

/**
 * Bucket a beach's forecast rows by local date and daypart in a single pass.
 *
 * The naive form re-derives each row's local date and hour once per
 * (day x bucket) pair — 21 times over a 7-day request — and each derivation
 * built a fresh Intl.DateTimeFormat. Resolving every row once keeps the output
 * identical (buckets are ordered and disjoint, and insertion order preserves
 * the original row order) while cutting the timezone work by 21x.
 */
function groupForecastsByLocalSlot(
  forecasts: EnhancedForecastEntity[],
  timezone: string,
): Map<string, EnhancedForecastEntity[]> {
  const grouped = new Map<string, EnhancedForecastEntity[]>();

  for (const row of forecasts) {
    const date = new Date(row.forecast_at);
    const bucket = daypartForTime(date, timezone);
    if (!bucket) continue;

    const key = slotKey(getLocalDateStr(date, timezone), bucket);
    const existing = grouped.get(key);
    if (existing) {
      existing.push(row);
      continue;
    }
    grouped.set(key, [row]);
  }

  return grouped;
}

function finiteNumber(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function forecastComponents(forecast: EnhancedForecastEntity): WeekScoutForecastComponent[] {
  // `data_source` describes the assembled forecast row, not each partition.
  // Do not fabricate per-component provider provenance from that aggregate.
  const source = null;
  const validAt = forecast.forecast_at;
  const partitions: Array<Pick<WeekScoutForecastComponent, 'kind' | 'height' | 'period' | 'direction'>> = [
    { kind: 'swell_1', height: forecast.swell_1_height ?? null, period: forecast.swell_1_period ?? null, direction: forecast.swell_1_direction ?? null },
    { kind: 'swell_2', height: forecast.swell_2_height ?? null, period: forecast.swell_2_period ?? null, direction: forecast.swell_2_direction ?? null },
    { kind: 'wind_sea', height: forecast.wind_wave_height ?? null, period: forecast.wind_wave_period ?? null, direction: forecast.wind_wave_direction ?? null },
  ];
  return partitions
    .filter((partition) => partition.height !== null || partition.period !== null || partition.direction !== null)
    .map((partition) => ({ ...partition, heightUnit: 'ft', periodUnit: 's', directionUnit: null, validAt, source }));
}

/**
 * The swell Beach Detail's NOW shows for this row (`/api/surf/call` resolves it
 * the same way), not the raw peak columns, so one beach never reads 17s in
 * Week Scout and 10s in NOW. Period and direction come from one resolution;
 * when it has no period the raw pair is returned together instead.
 */
function displaySwellFields(
  forecast: EnhancedForecastEntity,
  beach: Beach,
): { period: string | null; swellDirection: string | null } {
  const display = resolveDisplaySwell(forecast, beachDisplaySwellWindow(beach));
  const period = formatDisplaySwellPeriod(display.periodSeconds);
  if (period === null) {
    return { period: forecast.wave_period ?? null, swellDirection: forecast.wave_direction ?? null };
  }
  return {
    period,
    swellDirection: display.directionDeg === null ? null : degreeToCardinal(display.directionDeg),
  };
}

function scoringComponentForForecast(
  forecast: EnhancedForecastEntity,
): WeekScoutForecastComponent['kind'] | null {
  const partition = (
    height: string | number | null | undefined,
    period: string | number | null | undefined,
    direction: string | number | null | undefined,
  ) => {
    const heightFt = finiteNumber(height);
    const periodSeconds = finiteNumber(period);
    const directionDegrees = getDirectionDegrees(direction);
    if (heightFt === null || periodSeconds === null || directionDegrees === null) return null;
    return { height: heightFt, period: periodSeconds, direction: directionDegrees };
  };
  const dominant = pickDominantSwell({
    swell_1: partition(forecast.swell_1_height, forecast.swell_1_period, forecast.swell_1_direction),
    swell_2: partition(forecast.swell_2_height, forecast.swell_2_period, forecast.swell_2_direction),
    wind_wave: partition(forecast.wind_wave_height, forecast.wind_wave_period, forecast.wind_wave_direction),
  });
  if (!dominant) return null;
  return dominant.source === 'wind_wave' ? 'wind_sea' : dominant.source;
}

/**
 * The answer is good until the end of the surfer's local day: a week planner needs one answer a
 * day, and the app marks passed windows itself in between. The app refetches at this deadline
 * (the session decision shares it), and a 60 s deadline made every open Home ask for a heavy
 * answer once a minute (Nov 4 2026). Holds carry their own deadlines. Our ingest
 * age is not the forecast's age: a CDIP row the sync has not revisited in a few
 * hours still holds the same forward forecast, so it must not expire the
 * answer before it arrives (a past deadline voided the whole week).
 */
export function weekScoutAnswerExpiry(
  generatedAt: string,
  startLocalDate: string,
  timezone: string,
): string {
  const generatedMs = Date.parse(generatedAt);
  let dayEndMs = Number.NaN;
  try {
    dayEndMs = Date.parse(zonedWallClockToUtc(addLocalDays(startLocalDate, 1), '00:00:00', timezone));
  } catch {
    // An unknown zone or a malformed date falls through to the fixed fallback.
  }
  // A client date that is already past (or wrong) must not hand out an expired answer.
  if (!Number.isFinite(dayEndMs) || dayEndMs <= generatedMs) {
    return new Date(generatedMs + WEEK_SCOUT_FALLBACK_TTL_MS).toISOString();
  }
  return new Date(Math.min(dayEndMs, generatedMs + WEEK_SCOUT_MAX_TTL_MS)).toISOString();
}

function isSafe(score: DetailedScore): boolean {
  return !score.warnings.some((warning) => (
    // "above your usual range" left this list: no warning ever carried it (it was the
    // orchestrator's Heads up reason, which Week Scout never scores), so the result is unchanged.
    /\b(danger|hazard|closure|unsafe)\b/i.test(warning)
  ));
}

function isRideable(
  forecast: EnhancedForecastEntity,
  skillLevel: SkillLevel | null,
  boardClasses: readonly SizeClass[] = [],
): boolean {
  const waveHeight = weekScoutWaveHeightFt(forecast.wave_height);
  if (waveHeight === null) return false;

  return weekScoutRideableBands(skillLevel, boardClasses)
    .some((band) => waveHeight >= band.min && waveHeight <= band.max);
}

function clampScore(score: number): number {
  return Math.max(0, Math.min(100, score));
}

/** @public The live dependencies on a fixed clock (scripts/check-call-parity.ts); forecast rows stay the current batch. */
export function weekScoutDependenciesAt(now: Date): WeekScoutServiceDependencies {
  return defaultDependencies(now);
}

function defaultDependencies(now: Date): WeekScoutServiceDependencies {
  const scoringEngine = getDiscoveryScoringEngine();

  return {
    now,
    fetchBeaches: async (ids) => {
      const supabase = createSupabaseServiceRoleClient();
      const rows: Beach[] = [];
      for (let offset = 0; offset < ids.length; offset += 100) {
        const { data, error } = await supabase
          .from('beaches')
          .select('*')
          .in('id', ids.slice(offset, offset + 100))
          .eq('is_private', false);
        if (error) throw new Error(`Failed to load Week Scout beaches: ${error.message}`);
        rows.push(...((data ?? []) as Beach[]));
      }
      const byId = new Map(rows.map((candidate) => [candidate.id, candidate]));
      return ids.map((id) => byId.get(id)).filter((candidate): candidate is Beach => Boolean(candidate));
    },
    fetchForecasts: async (beaches, forecastWindowHours, options) => {
      const result = await batchFetchForecasts(beaches, {
        forecastWindowHours,
        requirePerRowFreshness: options?.requirePerRowFreshness,
      });
      return new Map(result.successful.map(({ beach, forecasts }) => [beach.id, forecasts]));
    },
    fetchSunTimes: getBatchSunTimes,
    fetchRankingContext: fetchWeekScoutRankingContext,
    fetchSkill: async (userId) => (
      getProfileExperienceLevel(createSupabaseServiceRoleClient(), userId)
    ),
    fetchBoardClasses: (userId) => fetchUserSizeClasses(createSupabaseServiceRoleClient(), userId),
    fetchMatchEvidence: fetchWeekScoutMatchEvidence,
    calculatePersonalizationBonus,
    selectBestWindows,
    scoreWindowCondition: (forecast, beach, skillLevel, boardClasses) => (
      scoreWindowConditionScore(forecast, beach, skillLevel, null, boardClasses)
    ),
    scoreWindowConditionDetails: defaultScoreWindowConditionDetails,
    scoreBeach: (beach, forecast, options) => (
      scoreBeachWithEngine(scoringEngine, beach, forecast, options)
    ),
    beachToSpotProfile,
    rankWindows: rerankHero,
    loadSwellSnapshots: (beachIds, since) => (
      loadRecentSwellSnapshots(createSupabaseServiceRoleClient(), beachIds, since)
    ),
    loadSwellCrossingHistory: (beachIds, since) => (
      loadSwellCrossingHistory(createSupabaseServiceRoleClient(), beachIds, since)
    ),
    loadSwellHistory: (beachIds, from, to) => (
      loadSwellForecastRows(createSupabaseServiceRoleClient(), beachIds, from, to)
    ),
    fetchTideSeries: (beachIds, startIso, endIso) => (
      loadTideSeriesByBeach(createSupabaseServiceRoleClient() as unknown as TideSeriesClient, beachIds, startIso, endIso)
    ),
  };
}

function representativeForecast(
  forecasts: EnhancedForecastEntity[],
  window: PersonalizedForecastWindow,
): EnhancedForecastEntity | null {
  if (window.sourceForecast) return window.sourceForecast;
  if (forecasts.length === 0) return null;

  const target = window.peakTime?.getTime() ?? window.start.getTime();
  return forecasts.reduce((closest, candidate) => (
    Math.abs(new Date(candidate.forecast_at).getTime() - target)
      < Math.abs(new Date(closest.forecast_at).getTime() - target)
      ? candidate
      : closest
  ));
}

function buildDraftWindow(args: {
  beach: Beach;
  bucket: WeekScoutBucket;
  localDate: string;
  window: AuthoritativeWindow;
  isBeachDayBest: boolean;
  forecasts: EnhancedForecastEntity[];
  userSkillLevel: SkillLevel | null;
  boardClasses: readonly SizeClass[];
  personalizationContext: PersonalizationContext | null;
  generatedAt: string;
  distanceMiles?: number;
  deps: WeekScoutServiceDependencies;
  skillAware?: boolean;
}): DraftWindow | null {
  const skillLevel = getSkillLevelOrDefault(args.userSkillLevel);
  const { window } = args;

  const forecast = representativeForecast(args.forecasts, window);
  if (!forecast) return null;

  const personalization = args.personalizationContext
    ? args.deps.calculatePersonalizationBonus(args.beach, forecast, args.personalizationContext)
    : { affinityBonus: 0, personalizationBonus: 0, reasons: [] };
  const detailed = args.deps.scoreBeach(args.beach, forecast, {
    affinityBonus: personalization.affinityBonus,
    userSkillLevel: skillLevel,
    beachSkillLevel: args.beach.skill_level,
  });
  // The learner gate needs the best board, so skill-aware windows read the score details.
  const details = args.skillAware
    ? (args.deps.scoreWindowConditionDetails ?? defaultScoreWindowConditionDetails)(
      forecast,
      args.beach,
      skillLevel,
      args.boardClasses,
    )
    : null;
  const conditionScore = details
    ? details.score
    : args.deps.scoreWindowCondition(
      forecast,
      args.beach,
      skillLevel,
      args.boardClasses,
    );
  const representativeScore = clampScore(
    conditionScore + personalization.affinityBonus + personalization.personalizationBonus,
  );
  const id = hash([
    args.beach.id,
    args.localDate,
    args.bucket,
    weekScoutScorerVersion(args.skillAware),
  ]).slice(0, 24);
  const windowForecasts = args.forecasts.filter((row) => {
    const time = new Date(row.forecast_at).getTime();
    return time >= window.start.getTime() && time < window.end.getTime();
  });
  const sourcesDisagree = windowForecasts.some((row) =>
    row.raw_forecast?.wave_source_selection?.disagreement === true,
  );
  const { label, character } = resolveRecommendationLabel({
    beach: args.beach, forecast, score: conditionScore,
    ...(details ? { learner: { skill: skillLevel, boardClass: details.boardClass } } : {}),
  });
  const slotScores = windowForecasts
    .map((row) => args.deps.scoreWindowCondition(
      row,
      args.beach,
      skillLevel,
      args.boardClasses,
    ));
  const subscores = {
    ...detailed.subscores,
    personalizationBonus: personalization.personalizationBonus,
  };
  const allReasons = prependReasons(
    prependReasons(
      reasonList(detailed.reasons, detailed.reasonCodes),
      personalization.reasons,
      reasonList(personalization.reasons, personalization.reasonCodes).reasonCodes,
    ),
    sourcesDisagree ? ['Wave forecasts disagree; check conditions before choosing this window.'] : [],
    ['caution_sources_disagree'],
  );
  // The sources warning leads when present; otherwise the wave sentence beats a
  // personalization line, which can name the surfer's level (Steven: never).
  const leadIndex = sourcesDisagree ? 0 : Math.max(0, allReasons.reasonCodes.findIndex((code) => isLeadCode(code)));
  const lead = allReasons.reasons[leadIndex];
  // The final window verdict (set after the canonical and personal calls) drops a
  // takeaway that contradicts it; see `dropContradictingTakeaway`.
  const takeaway = lead ?? null;
  const takeawayCode = takeaway ? allReasons.reasonCodes[leadIndex] ?? null : null;

  return {
    response: {
      id,
      bucket: args.bucket,
      start: window.start.toISOString(),
      end: window.end.toISOString(),
      displayWindowStart: window.displayWindowStart.toISOString(),
      displayWindowEnd: window.displayWindowEnd.toISOString(),
      ...(window.currentConditionsEnd ? { currentConditionsEnd: window.currentConditionsEnd.toISOString() } : {}),
      peakTime: window.peakTime.toISOString(),
      beachId: args.beach.id,
      isBeachDayBest: args.isBeachDayBest,
      conditionScore,
      verdict: sourcesDisagree ? 'skip' : 'maybe',
      rideable: isRideable(forecast, args.userSkillLevel, args.boardClasses),
      safe: isSafe(detailed),
      confidence: finiteNumber(forecast.confidence_score),
      forecast: {
        waveHeight: forecast.wave_height ?? null,
        ...displaySwellFields(forecast, args.beach),
        windSpeed: forecast.wind_speed ?? null,
        windDirection: forecast.wind_direction ?? null,
        components: forecastComponents(forecast),
        scoringComponent: scoringComponentForForecast(forecast),
        waterTemp: forecast.water_temp ?? null,
        tideHeightFt: finiteNumber(forecast.tide_height),
        tidePhase: forecast.tide_status ?? null,
        freshnessAt: forecast.updated_at ?? forecast.forecast_at,
      },
      takeaway,
    },
    recommendation: {
      recommendationId: id,
      beach: args.beach,
      window,
      forecast,
      score: representativeScore,
      recommendationLabel: sourcesDisagree ? 'Skip' : label,
      character,
      effects: detailed.effects,
      matchQuality: detailed.matchQuality,
      subscores,
      summary: takeaway ?? '',
      reasons: allReasons.reasons,
      reasonCodes: allReasons.reasonCodes,
      warnings: detailed.warnings,
      spotProfile: args.deps.beachToSpotProfile(args.beach),
      windowSlotScores: slotScores,
      similarity: null,
      distanceMiles: args.distanceMiles,
      generated_at: args.generatedAt,
    },
    takeawayCode,
  };
}

/**
 * A "Good size" or period takeaway beside a skip or MEH chip contradicts it;
 * no line is the honest state. Runs on the returned window after its final
 * verdict and personal call are set.
 */
function dropContradictingTakeaway(
  window: Pick<WeekScoutWindowResponse, 'personalVerdict' | 'takeaway'> & { verdict: WeekScoutVerdict | null },
  draft: DraftWindow | undefined,
): void {
  if (!draft) return;
  const negativeVerdict = window.verdict === 'skip' || window.personalVerdict === 'no';
  // The reason list follows the same shown verdict as the takeaway.
  const shown = reasonsForVerdict(reasonList(draft.recommendation.reasons, draft.recommendation.reasonCodes), negativeVerdict);
  draft.recommendation.reasons = shown.reasons;
  draft.recommendation.reasonCodes = shown.reasonCodes;
  if (!codeContradictsVerdict(draft.takeawayCode, negativeVerdict)) return;
  window.takeaway = null;
  draft.recommendation.summary = '';
}

function rankDrafts(
  drafts: DraftWindow[],
  deps: WeekScoutServiceDependencies,
  driveRadiusMiles: number | undefined,
): WeekScoutWindowResponse[] {
  if (drafts.length === 0) return [];

  const ranked = deps.rankWindows(drafts.map((draft) => draft.recommendation));
  const scoreById = new Map(ranked.reranked.map((recommendation, index) => [
    recommendation.recommendationId,
    ranked.diagnostics[index]?.heroWindowScore ?? recommendation.score,
  ]));
  const draftById = new Map(drafts.map((draft) => [draft.response.id, draft]));
  const distanceOf = (windowId: string): number | undefined =>
    draftById.get(windowId)?.recommendation.distanceMiles;
  const responses = drafts
    .map((draft) => ({
      ...draft.response,
      rankingScore: (
        scoreById.get(draft.response.id) ?? draft.recommendation.score
      ) + calculateDriveRangeDistancePenalty(draft.recommendation.distanceMiles, driveRadiusMiles),
    }))
    .sort((left, right) =>
      compareWeekScoutWindows(left, right, distanceOf(left.id), distanceOf(right.id)));
  const rankedSpots = responses
    .filter((window) => window.safe && window.rideable && window.verdict !== 'skip')
    .map((window, index): WeekScoutRankedSpotResponse => ({
      beachId: window.beachId,
      beachName: draftById.get(window.id)?.recommendation.beach.name ?? '',
      conditionScore: window.conditionScore,
      rankingScore: window.rankingScore,
      verdict: window.verdict,
      ...(index <= 1
        && (draftById.get(window.id)?.recommendation.distanceMiles ?? 0)
          > WORTH_THE_DRIVE_DISTANCE_MILES
        ? { reason: WORTH_THE_DRIVE_REASON }
        : {}),
      // Carry each spot's own conditions through instead of dropping them.
      forecast: {
        waveHeight: window.forecast.waveHeight,
        period: window.forecast.period,
        swellDirection: window.forecast.swellDirection,
        windSpeed: window.forecast.windSpeed,
        windDirection: window.forecast.windDirection,
        components: window.forecast.components,
        scoringComponent: window.forecast.scoringComponent,
      },
    }));

  return responses.map((window) => ({ ...window, rankedSpots }));
}

export function compareWeekScoutWindows(
  left: Pick<WeekScoutWindowResponse, 'conditionScore' | 'rankingScore'>,
  right: Pick<WeekScoutWindowResponse, 'conditionScore' | 'rankingScore'>,
  leftDistance: number | undefined,
  rightDistance: number | undefined,
): number {
  if (leftDistance === undefined || rightDistance === undefined) {
    return right.rankingScore - left.rankingScore;
  }

  return compareDiscoveryRecommendations(
    {
      score: left.conditionScore,
      rankingScore: left.rankingScore,
      distanceMiles: leftDistance,
    },
    {
      score: right.conditionScore,
      rankingScore: right.rankingScore,
      distanceMiles: rightDistance,
    },
  );
}

function nearestForecastForWindow(
  forecasts: readonly EnhancedForecastEntity[],
  peakTime: string,
): EnhancedForecastEntity | null {
  if (forecasts.length === 0) return null;
  const target = Date.parse(peakTime);
  return forecasts.reduce((closest, candidate) => (
    Math.abs(Date.parse(candidate.forecast_at) - target)
      < Math.abs(Date.parse(closest.forecast_at) - target)
      ? candidate
      : closest
  ));
}

function canonicalLabelForVerdict(
  verdict: WeekScoutVerdict,
): CanonicalDecisionCandidate['recommendationLabel'] {
  if (verdict === 'worth_it') return 'Worth it';
  if (verdict === 'maybe') return 'Maybe';
  return 'Skip';
}

function buildWeekScoutCanonicalCandidates(args: {
  profileExperience: unknown;
  response: MajorEventHoldWeekScoutResponse;
  beaches: readonly Beach[];
  forecastsByBeach: ReadonlyMap<string, EnhancedForecastEntity[]>;
  /** Each beach's best window per day inside the preferred session time; replaces the day best. */
  eligibleWindowIds?: ReadonlySet<string>;
}): CanonicalDecisionCandidate[] {
  const beachById = new Map(args.beaches.map((candidate) => [candidate.id, candidate]));

  return args.response.days.flatMap((day) =>
    day.windows.flatMap((window) => {
      const beach = beachById.get(window.beachId);
      const eligible = args.eligibleWindowIds
        ? args.eligibleWindowIds.has(window.id)
        : window.isBeachDayBest === true;
      if (
        !beach
        || !eligible
        || window.rankingScore === null
        || window.verdict === null
      ) {
        return [];
      }
      const forecast = nearestForecastForWindow(
        args.forecastsByBeach.get(window.beachId) ?? [],
        window.peakTime,
      );

      const candidate: CanonicalDecisionCandidate = {
        candidateId: window.id,
        beachId: window.beachId,
        beachName: beach.name,
        beachSkillLevel: beach.skill_level,
        windowStart: window.start,
        windowEnd: window.end,
        timezone: resolveBeachTimezone(beach.timezone),
        forecastId: forecast?.id ?? '',
        forecastAt: forecast?.forecast_at ?? '',
        waveHeight: window.forecast.waveHeight,
        utilityScore: window.rankingScore,
        // Same decision effects as surf/call and bulk, so a tide or swell
        // ceiling also caps the ranking-score label here.
        effects: forecast ? [...(scoreWindowWithComposite(forecast, beach).effects ?? [])] : [],
        // window.verdict already carries personal history (applied once in the
        // verdict pass), so the pool gets no second personal-match input.
        recommendationLabel: canonicalLabelForVerdict(window.verdict),
      };
      // Skips stay out, as on main, except unsafe or unrideable ones the engine
      // will veto: those go in so the decision carries the specific safety reason.
      if (
        window.verdict === 'skip'
        && !((!window.safe || !window.rideable) && candidateHasSafetyVeto(candidate, args.profileExperience))
      ) {
        return [];
      }
      return [candidate];
    }),
  );
}

/**
 * The day that holds the session pick names that pick as its best, so the day
 * cards and the Best card cannot name different beaches for the same day.
 * Distance friction still orders each day's list and picks every other day.
 */
export function alignDayBestWithSessionPick<T extends MajorEventHoldWeekScoutResponse>(
  response: T,
  sessionDecision: CanonicalSessionDecision,
): T {
  const selectedId = sessionDecision.verdict === 'no' ? null : sessionDecision.selection?.candidateId ?? null;
  if (!selectedId) return response;
  return {
    ...response,
    days: response.days.map((day) => {
      if (day.bestWindowId === null || day.bestWindowId === selectedId) return day;
      if (!day.windows.some((window) => window.id === selectedId)) return day;
      return {
        ...day,
        bestWindowId: selectedId,
        exclusionReasons: exclusionReasonsForDay(day.windows, selectedId),
      };
    }),
  };
}

/** Keeps each day's own best, which alignDayBestWithSessionPick can replace, so a replay can tell the two rules apart. */
function recordPreSessionBest<T extends MajorEventHoldWeekScoutResponse>(response: T): T {
  return {
    ...response,
    days: response.days.map((day) => ({ ...day, preSessionBestWindowId: day.bestWindowId })),
  } as T;
}

function applyCanonicalDecisionToWeekScout(
  response: MajorEventHoldWeekScoutResponse,
  sessionDecision: CanonicalSessionDecision,
): CanonicalWeekScoutResponse {
  return {
    ...alignDayBestWithSessionPick(response, sessionDecision),
    sessionDecision,
  };
}

function exclusionReasonsForDay(
  windows: ReadonlyArray<MajorEventHoldWeekScoutResponse['days'][number]['windows'][number]>,
  bestWindowId: string | null,
): WeekScoutDayExclusionReason[] {
  if (bestWindowId !== null) return [];
  if (windows.length === 0) return ['no_forecasts'];
  const dayBestWindows = windows.filter((window) => window.isBeachDayBest);
  if (dayBestWindows.length === 0) return ['no_recommendable_windows'];
  const safeWindows = dayBestWindows.filter((window) => window.safe);
  if (safeWindows.length === 0) return ['no_safe_windows'];
  const rideableWindows = safeWindows.filter((window) => window.rideable);
  if (rideableWindows.length === 0) return ['no_rideable_windows'];
  const recommendableWindows = rideableWindows.filter(
    (window) => window.verdict !== 'skip',
  );
  if (recommendableWindows.length === 0) {
    return ['no_recommendable_windows'];
  }
  return [];
}

function compactHeldResponse<T extends MajorEventHoldWeekScoutResponse>(
  response: T,
  selectedWindowId?: string | null,
): T {
  return {
    ...response,
    days: response.days.map((day) => {
      const windows = BUCKETS.flatMap((bucket) => {
        const bucketWindows = day.windows.filter((window) => window.bucket === bucket);
        const visibleWindows = bucketWindows.filter((window) => window.rankingScore !== null);
        const selected = (
          visibleWindows.length > 0 ? visibleWindows : bucketWindows
        ).slice(0, WEEK_SCOUT_RESPONSE_RANK_LIMIT);
        const required = bucketWindows.filter((window) => (
          window.isBeachDayBest === true
          || window.id === day.bestWindowId
          || window.id === selectedWindowId
        ));
        const missingRequired = required.filter((window) => !selected.some((item) => item.id === window.id));
        if (missingRequired.length > 0) {
          const requiredIds = new Set(required.map((window) => window.id));
          const alreadySelectedRequired = selected.filter((window) => requiredIds.has(window.id));
          const nonRequired = selected.filter((window) => !requiredIds.has(window.id));
          const preservedRequired = [...alreadySelectedRequired, ...missingRequired];
          const availableSlots = Math.max(0, WEEK_SCOUT_RESPONSE_RANK_LIMIT - preservedRequired.length);
          selected.splice(0, selected.length, ...nonRequired.slice(0, availableSlots), ...preservedRequired);
        }

        return selected.map((window) => ({
          ...window,
          rankedSpots: window.rankedSpots.slice(0, WEEK_SCOUT_RESPONSE_RANK_LIMIT),
        }));
      });

      return {
        ...day,
        windows,
      };
    }),
  } as T;
}

function attachBestDayWindows<T extends MajorEventHoldWeekScoutResponse>(response: T): T {
  return {
    ...response,
    days: response.days.map((day) => ({
      ...day,
      bestDayWindow: day.windows.find((window) => window.id === day.bestWindowId) ?? null,
    })),
  } as T;
}

interface FinalizeWeekScoutContext {
  userId: string;
  generatedAt: string;
  beachIds: string[];
  ratingSkillLevel: SkillLevel | null;
  distanceByBeachId: ReadonlyMap<string, number | undefined>;
  draftsById: ReadonlyMap<string, DraftWindow>;
  draftsBySlot: ReadonlyMap<string, DraftWindow>;
  compactResponse: boolean;
  deps: WeekScoutServiceDependencies;
  skillAware?: boolean;
}

/**
 * Safety filter, hold boundary, compaction and personal verdicts for a run of
 * days. `coverageDays` receives the per-bucket held counts for those days.
 */
async function finalizeWeekScoutDays(
  context: FinalizeWeekScoutContext,
  segmentDays: WeekScoutDayResponse[],
  coverageDays: WeekScoutCoverageDay[],
): Promise<MajorEventHoldWeekScoutResponse> {
  const {
    userId, generatedAt, beachIds, ratingSkillLevel, distanceByBeachId, draftsById, draftsBySlot, compactResponse, deps,
    skillAware,
  } = context;
  let response: WeekScoutResponse = {
    generatedAt,
    scorerVersion: weekScoutScorerVersion(skillAware),
    candidateFingerprint: hash([...beachIds].sort()),
    days: segmentDays,
  };
  // With no beach in scope there is nothing to hold; beaches without fresh
  // windows still go through the fail-closed boundary below.
  const noBeachesInScope = beachIds.length === 0;
  let waterQualityResolution: WaterQualityHoldResolution | undefined;
  const safeWindows = await rankBeaches(
    response.days.flatMap((day) => day.windows).map((window) => ({
      id: window.beachId,
      window,
    })),
    {
      compare: (left, right) =>
        right.window.rankingScore - left.window.rankingScore,
      startsAt: ({ window }) => window.start,
      onWaterQualityResolution: (resolution) => { waterQualityResolution = resolution; },
    },
  );
  const safeWindowIds = new Set(safeWindows.map(({ window }) => window.id));
  const unfilteredResponse = response;
  response = {
    ...response,
    days: response.days.map((day) => {
      // `rankedSpots` was baked into every window by rankDrafts before this
      // safety filter ran, so dropping a beach's windows here leaves the
      // survivors pointing at a beach that no longer has one in their bucket.
      // The major-event-hold adapter treats that dangling reference as a
      // structurally untrustworthy response and voids the ENTIRE week for every
      // beach — one held spot took Week Scout dark. Prune the references with
      // the windows so the survivors stay internally consistent.
      const kept = day.windows.filter((window) => safeWindowIds.has(window.id));
      const beachIdsByBucket = new Map<string, Set<string>>();
      for (const window of kept) {
        const bucketBeaches = beachIdsByBucket.get(window.bucket) ?? new Set<string>();
        bucketBeaches.add(window.beachId);
        beachIdsByBucket.set(window.bucket, bucketBeaches);
      }
      const windows = kept.map((window) => ({
        ...window,
        rankedSpots: window.rankedSpots.filter((spot) =>
          beachIdsByBucket.get(window.bucket)?.has(spot.beachId) === true,
        ),
      }));
      const bestWindowId = day.bestWindowId && safeWindowIds.has(day.bestWindowId)
        ? day.bestWindowId
        : null;
      return {
        ...day,
        windows,
        bestWindowId,
        exclusionReasons: exclusionReasonsForDay(windows, bestWindowId),
      };
    }),
  };
  // When every beach is held (72 h after rain, say) the filter leaves no
  // candidates and the boundary fails closed as hold_state_unavailable. Give it
  // the unfiltered windows so it reports the hold and when it lifts.
  if (safeWindowIds.size === 0 && unfilteredResponse.days.some((day) => day.windows.length > 0)) {
    response = unfilteredResponse;
  }
  const windows = response.days.flatMap((day) => day.windows);
  const candidates: MajorEventHoldCandidate[] = windows.map((window) => ({
    candidateId: window.id,
    beachId: window.beachId,
    startsAt: window.start,
    endsAt: window.end,
  }));
  // The hold boundary fails closed on an empty list, which read as "can't
  // confirm beach safety" for a surfer with no beach in range.
  let heldResponse: MajorEventHoldWeekScoutResponse = noBeachesInScope
    ? { ...response, recommendationAvailability: { state: "available", holdEpoch: "no-candidates" } }
    : sanitizeWeekScoutForMajorEventHold(
      response,
      candidates,
      await evaluateMajorEventHoldCandidates({
        candidates: candidates.map((candidate, index) =>
          withDisplayHoldCoverage(candidate, {
            start: windows[index].displayWindowStart,
            end: windows[index].displayWindowEnd,
            currentConditionsEnd: windows[index].currentConditionsEnd,
          })),
        profileExperience: ratingSkillLevel,
        applyWaterQualityHolds: true,
      }, waterQualityResolution ? {
        // Both gates evaluate the same fresh beach-level evidence within this request.
        resolveWaterQualityHolds: async () => waterQualityResolution!,
      } : undefined),
    );
  for (const coverageDay of coverageDays) {
    const before = response.days.find((day) => day.localDate === coverageDay.localDate);
    const after = heldResponse.days.find((day) => day.localDate === coverageDay.localDate);
    for (const bucketCoverage of coverageDay.buckets) {
      const beforeIds = new Set(
        before?.windows
          .filter((window) => window.bucket === bucketCoverage.bucket)
          .map((window) => window.id) ?? [],
      );
      const afterIds = new Set(
        after?.windows
          .filter((window) => window.bucket === bucketCoverage.bucket)
          .map((window) => window.id) ?? [],
      );
      bucketCoverage.held = [...beforeIds].filter((id) => !afterIds.has(id)).length;
    }
  }

  if (compactResponse) heldResponse = compactHeldResponse(heldResponse);
  const returnedDrafts = new Map<string, DraftWindow>();
  for (const day of heldResponse.days) {
    for (const window of day.windows) {
      if (window.verdict === null) continue;
      const draft = draftsById.get(window.id);
      if (draft) returnedDrafts.set(window.id, draft);
      for (const spot of window.rankedSpots) {
        const spotDraft = draftsBySlot.get(`${day.localDate}:${window.bucket}:${spot.beachId}`);
        if (spotDraft) returnedDrafts.set(spotDraft.response.id, spotDraft);
      }
    }
  }
  const similarity = await timeStage('ws-match', () => deps.fetchMatchEvidence(userId, beachIds,
    [...returnedDrafts.values()].map((draft) => draft.recommendation.forecast)));
  const verdicts = new Map<string, WeekScoutVerdict>();
  const personalCalls = new Map<string, ReturnType<typeof getCanonicalPersonalCall>>();
  for (const [id, draft] of returnedDrafts) {
    const forecast = draft.recommendation.forecast;
    // Personal history may only move safe, rideable windows.
    const eligibleForPersonal = draft.response.safe && draft.response.rideable;
    // One decision yields the verdict and the label Detail prints for it, so the
    // personal call costs no pass beyond the verdict this loop already computes.
    const call = getCanonicalPersonalCall({
      ...draft.recommendation, score: draft.response.conditionScore,
      similarity: eligibleForPersonal
        ? similarity.get(`${forecast.beach_id}:${forecast.forecast_at}`) ?? null
        : null,
    }, ratingSkillLevel);
    personalCalls.set(id, call);
    verdicts.set(id, call.verdict === 'go' ? 'worth_it' : call.verdict === 'maybe' ? 'maybe' : 'skip');
  }
  const attachPersonalCall = (target: WeekScoutPersonalCall, id: string): void => {
    const call = userId ? personalCalls.get(id) : undefined;
    if (!call) return;
    target.personalVerdict = call.verdict;
    target.personalLabel = call.label;
  };
  for (const day of heldResponse.days) {
    for (const window of day.windows) {
      if (window.verdict === null) continue;
      window.verdict = verdicts.get(window.id) ?? window.verdict;
      attachPersonalCall(window, window.id);
      dropContradictingTakeaway(window, draftsById.get(window.id));
      for (const spot of window.rankedSpots) {
        const draft = draftsBySlot.get(`${day.localDate}:${window.bucket}:${spot.beachId}`);
        if (!draft) continue;
        spot.verdict = verdicts.get(draft.response.id) ?? spot.verdict;
        attachPersonalCall(spot, draft.response.id);
      }
    }
    // Preserve hold fallback selection; only replace a day best rejected by its new personal verdict.
    if (!day.bestWindowId || day.windows.find((window) => window.id === day.bestWindowId)?.verdict !== 'skip') continue;
    const best = day.windows.filter((window) => window.isBeachDayBest && window.safe
      && window.rideable && window.verdict !== null && window.verdict !== 'skip')
      .sort((left, right) => compareWeekScoutWindows(
        { conditionScore: left.conditionScore ?? 0, rankingScore: left.rankingScore ?? 0 },
        { conditionScore: right.conditionScore ?? 0, rankingScore: right.rankingScore ?? 0 },
        distanceByBeachId.get(left.beachId), distanceByBeachId.get(right.beachId)))[0];
    day.bestWindowId = best?.id ?? null;
    day.exclusionReasons = exclusionReasonsForDay(day.windows, day.bestWindowId);
  }

  return heldResponse;
}

function generateWeekScoutForecastInternal(
  userId: string,
  request: WeekScoutDaysRequest,
  dependencies?: WeekScoutServiceDependencies,
  compactResponse = true,
): Promise<GeneratedWeekScoutContext> {
  return runWithScoringMemo(() => generateWeekScoutForecastScoped(userId, request, dependencies, compactResponse));
}

async function generateWeekScoutForecastScoped(
  userId: string,
  request: WeekScoutDaysRequest,
  dependencies: WeekScoutServiceDependencies | undefined,
  compactResponse: boolean,
): Promise<GeneratedWeekScoutContext> {
  const skillAware = isSkillAwareGoChecksOn(userId);
  const deps = dependencies ?? defaultDependencies(new Date());
  const generatedAt = deps.now.toISOString();
  const localDates = Array.from(
    { length: request.dayCount },
    (_, index) => addLocalDays(request.startLocalDate, index),
  );
  const sunDates = [
    addLocalDays(request.startLocalDate, -1),
    ...localDates,
    addLocalDays(localDates[localDates.length - 1], 1),
  ];
  // Canonical order breaks exact ties consistently before shared-setup ranking.
  const requestedEligibleCount = new Set(request.candidateBeachIds).size;
  const beaches = [...await timeStage('ws-beaches', () => deps.fetchBeaches(request.candidateBeachIds))]
    .sort((left, right) => left.id.localeCompare(right.id));
  const beachIds = beaches.map((candidate) => candidate.id);
  const forecastRequest = request.requirePerRowFreshness
    ? deps.fetchForecasts(beaches, 24 * (request.dayCount + 1), { requirePerRowFreshness: true })
    : deps.fetchForecasts(beaches, 24 * (request.dayCount + 1));
  const bridgeHourly = isHourlyBridgeEnabledFor('week-scout');
  const bandIds = beaches.filter(beachTideBand).map((candidate) => candidate.id);
  const tideIds = bridgeHourly ? beachIds : bandIds;
  const tideWindow = tideIds.length ? headlineTideWindow(request, deps.now, bandIds.length > 0) : null;
  const tideRequest = tideWindow && deps.fetchTideSeries
    ? deps.fetchTideSeries(tideIds, tideWindow.startIso, tideWindow.endIso).catch((error: unknown) => {
        log.warn('Hourly tide read failed. Using the forecast rows.', error);
        return null;
      })
    : Promise.resolve(null);
  const forecastReadsStartedAt = performance.now();
  const [fetchedForecastsByBeach, sunTimes, personalizationContext, userSkillLevel, boardClasses, tideByBeach] = await Promise.all([
    // Each read has its own stage so the timing line shows which one holds ws-reads.
    timeStage('ws-read-forecasts', () => forecastRequest),
    timeStage('ws-read-sun', () => deps.fetchSunTimes(beachIds, sunDates)),
    timeStage('ws-read-context', () => deps.fetchRankingContext(userId)),
    timeStage('ws-read-skill', () => deps.fetchSkill(userId)),
    timeStage('ws-read-boards', () => deps.fetchBoardClasses?.(userId).then((classes) => (
      skillAware ? orderSizeClasses(classes) : classes
    )) ?? Promise.resolve([])),
    timeStage('ws-read-tide', () => tideRequest),
  ]);
  recordStage('ws-reads', performance.now() - forecastReadsStartedAt);
  // Swells and rideability keep the raw skill; only the engine rates a missing skill as beginner.
  const ratingSkillLevel = skillAware ? getSkillLevelOrDefault(userSkillLevel) : userSkillLevel;
  const forecastsByBeach = bridgeHourly
    ? bridgeHeadlineForecasts(beaches, fetchedForecastsByBeach, tideByBeach, sunTimes, request.startLocalDate, deps.now)
    : fetchedForecastsByBeach;

  const userPrefs = personalizationContext?.learnedPrefs ?? null;
  const draftsById = new Map<string, DraftWindow>();
  const draftsBySlot = new Map<string, DraftWindow>();

  const slotsByBeach = new Map(beaches.map((candidate) => [
    candidate.id,
    groupForecastsByLocalSlot(
      forecastsByBeach.get(candidate.id) ?? [],
      resolveBeachTimezone(candidate.timezone),
    ),
  ]));
  const distanceByBeachId = new Map(beaches.map((candidate) => {
    if (!request.userLocation) return [candidate.id, undefined] as const;
    const distanceMiles = calculateDistanceInMiles(request.userLocation, {
      lat: candidate.lat,
      lon: candidate.lon,
    });
    return [
      candidate.id,
      Number.isFinite(distanceMiles) ? distanceMiles : undefined,
    ] as const;
  }));

  // Synchronous: this pass is most of the request's CPU and blocks the instance.
  const authoritiesByDate = timeStageSync('ws-select', () => new Map(localDates.map((localDate) => [
    localDate,
    new Map(beaches.map((candidate) => [
      candidate.id,
      selectBeachDayWindows({
        forecasts: forecastsByBeach.get(candidate.id) ?? [],
        tideSeries: tideByBeach?.get(candidate.id),
        beach: candidate,
        userPrefs,
        sunTimesCache: sunTimes,
        now: deps.now,
        userSkillLevel: getSkillLevelOrDefault(userSkillLevel),
        boardClasses,
        localDate,
        selectWindows: deps.selectBestWindows,
        rowLiveness: 'until-next-row',
        prioritizeActiveWindow: true,
      }),
    ])),
  ])));
  const coverageByDate = new Map<string, WeekScoutCoverageDay>();
  const days = timeStageSync('ws-drafts', () => localDates.map((localDate): WeekScoutDayResponse => {
    const authoritiesByBeach = authoritiesByDate.get(localDate)!;
    const bucketCoverage: WeekScoutCoverageBucket[] = [];
    const windows = BUCKETS.flatMap((bucket) => {
      let evaluated = 0;
      let noWindow = 0;
      const drafts = beaches.flatMap((candidate) => {
        const bucketForecasts = slotsByBeach.get(candidate.id)?.get(slotKey(localDate, bucket)) ?? [];
        const authority = authoritiesByBeach.get(candidate.id);
        const selected = authority?.dayparts[bucket];
        // A daypart card always names a time. Keep incomplete calls in the untimed views.
        const window = selected?.currentConditionsEndStatus === 'unknown' ? null : selected ?? null;
        if (bucketForecasts.length > 0) {
          evaluated += 1;
          if (!window) noWindow += 1;
        }
        if (!window) return [];

        const draft = buildDraftWindow({
          beach: candidate,
          bucket,
          localDate,
          window,
          isBeachDayBest: window === authority?.bestDayWindow,
          forecasts: forecastsByBeach.get(candidate.id) ?? [],
          userSkillLevel,
          boardClasses,
          personalizationContext,
          generatedAt,
          distanceMiles: distanceByBeachId.get(candidate.id),
          deps,
          skillAware,
        });
        if (draft) {
          draftsById.set(draft.response.id, draft);
          draftsBySlot.set(`${localDate}:${bucket}:${candidate.id}`, draft);
        }
        return draft ? [draft] : [];
      });

      bucketCoverage.push({
        bucket,
        eligible: requestedEligibleCount,
        evaluated,
        missing: Math.max(0, requestedEligibleCount - evaluated),
        noWindow,
        held: null,
      });

      for (const draft of drafts) {
        const label = getCanonicalRecommendationLabel({
          ...draft.recommendation, score: draft.response.conditionScore,
        }, ratingSkillLevel);
        draft.response.verdict = label === 'Worth it' ? 'worth_it' : label === 'Maybe' ? 'maybe' : 'skip';
      }
      return rankDrafts(drafts, deps, request.driveRadiusMiles);
    });
    const best = windows
      .filter((candidate) => (
        candidate.isBeachDayBest
        && candidate.safe
        && candidate.rideable
        && candidate.verdict !== 'skip'
      ))
      .reduce<WeekScoutWindowResponse | null>((current, candidate) => (
        !current || compareWeekScoutWindows(
          candidate,
          current,
          distanceByBeachId.get(candidate.beachId),
          distanceByBeachId.get(current.beachId),
        ) < 0 ? candidate : current
      ), null);

    coverageByDate.set(localDate, {
      localDate,
      eligible: requestedEligibleCount,
      evaluated: new Set(bucketCoverage.flatMap((coverage) => {
        const matching = beaches.filter((beach) => (
          (slotsByBeach.get(beach.id)?.get(slotKey(localDate, coverage.bucket)) ?? []).length > 0
        ));
        return matching.map((beach) => beach.id);
      })).size,
      missing: 0,
      excluded: null,
      buckets: bucketCoverage,
    });
    const coverage = coverageByDate.get(localDate)!;
    coverage.missing = Math.max(0, coverage.eligible - coverage.evaluated);

    return {
      localDate,
      ...(isEarlyLookDay(request.startLocalDate, localDate) ? { earlyLook: true as const } : {}),
      windows,
      bestWindowId: best?.id ?? null,
      bestDayWindow: null,
      exclusionReasons: exclusionReasonsForDay(windows, best?.id ?? null),
    };
  }));
  const coverage: WeekScoutCoverage = {
    expiresAt: weekScoutAnswerExpiry(generatedAt, request.startLocalDate, request.localTimezone),
    days: localDates.map((localDate) => coverageByDate.get(localDate)!),
  };

  // The headline must not move with the horizon: days 0-6 go through the hold
  // boundary exactly as a 7-day request does, and that pass alone supplies the
  // response-level recommendationAvailability. Early-look days keep the
  // whole-horizon pass, so their per-day results are unchanged.
  const finalize = (segmentDays: WeekScoutDayResponse[], coverageDays: WeekScoutCoverageDay[]) => finalizeWeekScoutDays({
    userId, generatedAt, beachIds, ratingSkillLevel, distanceByBeachId, draftsById, draftsBySlot,
    compactResponse, deps, skillAware,
  }, segmentDays, coverageDays);
  const isEarlyLook = (localDate: string): boolean => isEarlyLookDay(request.startLocalDate, localDate);
  let heldResponse: MajorEventHoldWeekScoutResponse;
  if (!days.some((day) => isEarlyLook(day.localDate))) {
    heldResponse = await finalize(days, coverage.days);
  } else {
    const [headline, horizon] = await Promise.all([
      // Copied: each pass stamps personal verdicts onto its windows and rankedSpots.
      finalize(days.filter((day) => !isEarlyLook(day.localDate)).map((day) => ({
        ...day,
        windows: day.windows.map((window) => ({
          ...window,
          rankedSpots: window.rankedSpots.map((spot) => ({ ...spot })),
        })),
      })), coverage.days.filter((day) => !isEarlyLook(day.localDate))),
      finalize(days, coverage.days.filter((day) => isEarlyLook(day.localDate))),
    ]);
    heldResponse = {
      ...headline,
      days: [...headline.days, ...horizon.days.filter((day) => isEarlyLook(day.localDate))],
    };
  }

  return {
    heldResponse,
    beaches,
    forecastsByBeach,
    userSkillLevel,
    ratingSkillLevel,
    boardClasses,
    generatedAt,
    now: deps.now,
    coverage,
  };
}

function validateDayCount(dayCount: number): void {
  if (!Number.isInteger(dayCount) || dayCount < 1 || dayCount > 10) {
    throw new Error('Week Scout dayCount must be between 1 and 10');
  }
}

/**
 * Window ids of each beach's highest-ranked window per day whose displayed
 * window overlaps the preferred hours. Raw windows can span most of a day, so
 * the check uses the range people actually see.
 */
function preferredSessionWindowIds(
  response: MajorEventHoldWeekScoutResponse,
  beaches: readonly Beach[],
  sessionTime: SessionTime | null | undefined,
): Set<string> | null {
  if (!sessionTime || sessionTime === 'any') return null;
  const timezoneByBeach = new Map(beaches.map((beach) => [beach.id, resolveBeachTimezone(beach.timezone)]));
  const best = new Map<string, { id: string; score: number }>();
  for (const day of response.days) {
    for (const window of day.windows) {
      const timezone = timezoneByBeach.get(window.beachId);
      if (!timezone || window.rankingScore === null || window.verdict === null) continue;
      if (!overlapsSessionTime(new Date(window.displayWindowStart), new Date(window.displayWindowEnd), timezone, sessionTime)) continue;
      const key = `${day.localDate}:${window.beachId}`;
      const current = best.get(key);
      if (!current || window.rankingScore > current.score) best.set(key, { id: window.id, score: window.rankingScore });
    }
  }
  return best.size > 0 ? new Set([...best.values()].map((entry) => entry.id)) : null;
}

/**
 * Each day's best window drawn from the preferred-time windows, so the day
 * cards agree with the session pick. A day with no preferred window keeps its
 * unfiltered best, and a day with no best (held, all skips) stays empty.
 */
function applyPreferredDayBest(
  response: MajorEventHoldWeekScoutResponse,
  preferredIds: ReadonlySet<string> | null,
  beaches: readonly Beach[],
  userLocation: Coordinates | undefined,
): MajorEventHoldWeekScoutResponse {
  if (!preferredIds) return response;
  const distanceByBeachId = new Map(beaches.map((beach) => {
    if (!userLocation) return [beach.id, undefined] as const;
    const miles = calculateDistanceInMiles(userLocation, { lat: beach.lat, lon: beach.lon });
    return [beach.id, Number.isFinite(miles) ? miles : undefined] as const;
  }));
  return {
    ...response,
    days: response.days.map((day) => {
      if (day.bestWindowId === null) return day;
      const best = day.windows
        .filter((window) => (
          preferredIds.has(window.id)
          && window.safe
          && window.rideable
          && window.verdict !== null
          && window.verdict !== 'skip'
          && window.rankingScore !== null
        ))
        .reduce<(typeof day.windows)[number] | null>((current, candidate) => (
          !current || compareWeekScoutWindows(
            { conditionScore: candidate.conditionScore ?? 0, rankingScore: candidate.rankingScore ?? 0 },
            { conditionScore: current.conditionScore ?? 0, rankingScore: current.rankingScore ?? 0 },
            distanceByBeachId.get(candidate.beachId),
            distanceByBeachId.get(current.beachId),
          ) < 0 ? candidate : current
        ), null);
      if (!best) return day;
      return {
        ...day,
        bestWindowId: best.id,
        exclusionReasons: exclusionReasonsForDay(day.windows, best.id),
      };
    }),
  };
}

function buildCanonicalWeekScoutResponse(
  context: GeneratedWeekScoutContext,
  request: WeekScoutDaysRequest,
): CanonicalWeekScoutResponse {
  // Early-look days rank per day but never feed the week's session pick, so a
  // 10-day request makes the same decision as a 7-day one.
  const headlineResponse = {
    ...context.heldResponse,
    days: context.heldResponse.days.filter((day) => !isEarlyLookDay(request.startLocalDate, day.localDate)),
  };
  const candidateArgs = {
    profileExperience: context.ratingSkillLevel,
    response: headlineResponse,
    beaches: context.beaches,
    forecastsByBeach: context.forecastsByBeach,
  };
  // A preferred session time limits the pick to each beach's best window inside
  // those hours; with none available, fall back to every day-best window.
  const preferredIds = preferredSessionWindowIds(context.heldResponse, context.beaches, request.sessionTime);
  const preferredCandidates = preferredIds
    ? buildWeekScoutCanonicalCandidates({ ...candidateArgs, eligibleWindowIds: preferredIds })
    : [];
  const sessionTimePreference = preferredCandidates.length > 0 ? request.sessionTime ?? null : null;
  const canonicalCandidates = preferredCandidates.length > 0
    ? preferredCandidates
    : buildWeekScoutCanonicalCandidates(candidateArgs);
  const sessionDecision = buildCanonicalSessionDecision({
    anchorTime: context.generatedAt,
    scope: {
      kind: 'plan_next_session',
      windowStart: context.generatedAt,
      windowEnd: new Date(
        context.now.getTime() + Math.min(request.dayCount, HEADLINE_DAY_COUNT) * 24 * 60 * 60 * 1000,
      ).toISOString(),
      timezone: request.localTimezone,
    },
    profileExperience: context.ratingSkillLevel,
    recommendationAvailability: context.heldResponse.recommendationAvailability,
    candidates: canonicalCandidates,
    ttlMs: Math.max(0, Date.parse(context.coverage.expiresAt) - Date.parse(context.generatedAt)),
  });

  const dayBestResponse = sessionTimePreference
    ? applyPreferredDayBest(context.heldResponse, preferredIds, context.beaches, request.userLocation)
    : context.heldResponse;
  const compacted = compactHeldResponse(
    {
      ...applyCanonicalDecisionToWeekScout(recordPreSessionBest(dayBestResponse), sessionDecision),
      coverage: context.coverage,
    },
    sessionDecision.selection?.candidateId,
  );
  return { ...attachBestDayWindows(compacted), sessionTimePreference };
}

export async function generateWeekScoutForecastForDays(
  userId: string,
  request: WeekScoutDaysRequest,
  dependencies?: WeekScoutServiceDependencies,
): Promise<CanonicalWeekScoutResponse> {
  validateDayCount(request.dayCount);
  const context = await generateWeekScoutForecastInternal(userId, request, dependencies);
  return buildCanonicalWeekScoutResponse(context, request);
}

export async function generateWeekScoutRankingForDays(
  userId: string,
  request: WeekScoutDaysRequest,
  dependencies?: WeekScoutServiceDependencies,
): Promise<MajorEventHoldWeekScoutResponse> {
  validateDayCount(request.dayCount);
  const context = await generateWeekScoutForecastInternal(userId, request, dependencies, false);
  return attachBestDayWindows(context.heldResponse);
}

/** Never rejects: null means the load failed or ran past the swells budget. */
function withinSwellsBudget<T>(label: string, consequence: string, load: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      log.warn(`Week Scout ${label} timed out; ${consequence}`);
      resolve(null);
    }, WEEK_SCOUT_SWELLS_SNAPSHOT_TIMEOUT_MS);
    timer.unref?.();
  });
  const startedAt = performance.now();
  const loaded = Promise.resolve()
    .then(load)
    // Recorded on failure too; a read still running when the response is built is not.
    .finally(() => recordStage(`swell-${label.replace(/\s+/g, '-')}`, performance.now() - startedAt))
    .catch((error: unknown) => {
      log.warn(`Week Scout ${label} failed; ${consequence}`, {
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    });
  return Promise.race([loaded, timeout]).finally(() => clearTimeout(timer));
}

interface PendingSwellInputs {
  snapshots: Promise<SwellEventSnapshot[] | null>;
  crossingHistory: Promise<SwellCrossingHistory | null>;
  swellHistory: Promise<Map<string, SwellEventForecastRow[]> | null>;
}

function startSwellInputs(
  deps: WeekScoutServiceDependencies,
  beachIds: string[],
): PendingSwellInputs {
  const { loadSwellSnapshots, loadSwellCrossingHistory, loadSwellHistory } = deps;
  return {
    // Missing snapshots omit `swells`: keys and confidence depend on them.
    snapshots: loadSwellSnapshots
      ? withinSwellsBudget('swell snapshots', 'omitting swells', () => loadSwellSnapshots(
        beachIds,
        new Date(deps.now.getTime() - SWELL_EVENT_KEY_REUSE_DAYS * DAY_MS),
      ))
      : Promise.resolve(null),
    // Missing history only drops the rarity line.
    crossingHistory: loadSwellCrossingHistory
      ? withinSwellsBudget('swell crossing history', 'omitting crossing rarity', () => loadSwellCrossingHistory(
        beachIds,
        new Date(deps.now.getTime() - SWELL_CROSSING_HISTORY_DAYS * DAY_MS),
      ))
      : Promise.resolve(null),
    // Missing past rows only shorten the baseline to the forecast's own rows.
    swellHistory: loadSwellHistory
      ? withinSwellsBudget('past swell rows', 'baseline limited to forecast rows', () => loadSwellHistory(
        beachIds,
        new Date(deps.now.getTime() - SWELL_EVENT_BASELINE_LOOKBACK_HOURS * 60 * 60 * 1000),
        deps.now,
      ))
      : Promise.resolve(null),
  };
}

function buildSwellsSafely(
  context: GeneratedWeekScoutContext,
  response: CanonicalWeekScoutResponse,
  request: WeekScoutRequest,
  snapshots: SwellEventSnapshot[],
  crossingHistory: SwellCrossingHistory | null,
  swellHistory: Map<string, SwellEventForecastRow[]> | null,
): WeekScoutSwell[] | null {
  try {
    return buildWeekScoutSwells({
      days: response.days,
      beaches: context.beaches,
      forecastsByBeach: context.forecastsByBeach,
      ...(swellHistory ? { swellHistoryByBeach: swellHistory } : {}),
      snapshots,
      crossingHistory,
      userSkillLevel: context.userSkillLevel,
      boardClasses: context.boardClasses,
      now: context.now,
      timezone: request.localTimezone,
    });
  } catch (error) {
    log.warn('Week Scout swells failed; omitting swells', {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export async function generateWeekScoutForecast(
  userId: string,
  request: WeekScoutRequest,
  dependencies?: WeekScoutServiceDependencies,
): Promise<CanonicalWeekScoutResponse> {
  const deps = dependencies ?? defaultDependencies(new Date());
  // Started alongside the forecast fetch so the swell reads add no latency.
  const pending = request.includeSwells ? startSwellInputs(deps, request.candidateBeachIds) : null;
  const context = await timeStage('ws-ranking', () => generateWeekScoutForecastInternal(userId, request, deps));
  const response = timeStageSync('ws-canonical', () => buildCanonicalWeekScoutResponse(context, request));
  if (!pending) return response;

  const [snapshots, crossingHistory, swellHistory] = await timeStage('swell-wait', () => Promise.all([
    pending.snapshots,
    pending.crossingHistory,
    pending.swellHistory,
  ]));
  const swells = snapshots
    ? timeStageSync('swells-build', () => buildSwellsSafely(context, response, request, snapshots, crossingHistory, swellHistory))
    : null;
  return swells ? { ...response, swells } : response;
}
