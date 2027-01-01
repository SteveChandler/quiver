import {
  DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS,
  isAwayFromHome,
  resolveLocationAnchor,
  type LocationAnchor,
  type LocationSnapshot,
} from "@/lib/alerts/location-freshness";
import { isChoppyWind } from "@/lib/alerts/choppy-wind";
import { loadWaterAdvisory, WATER_ADVISORY_SENTENCES } from "@/lib/services/water-quality/beach-advisory";
import { driveRadiusMiles } from "@/lib/profile/drive-range";
import { persistableSessionDecision } from "@/lib/recommendations/canonical-decision/contract";
import { buildCanonicalSessionDecision, type CanonicalSessionDecision } from "@/lib/recommendations/canonical-decision";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isDailyCallBestGoWindowEnabled,
  isDailyCallBodyV2Enabled,
  isDailyCallEnabled,
  isDailyCallFairDayEnabled,
  isDailyCallHomeFirstEnabled,
  isDailyCallUserAllowed,
} from "@/lib/flags/daily-call";
import { capNearbyPool, loadUserPool, type PoolBeach } from "@/lib/alerts/user-pool";
import { resolveHeldPushBeaches, type ResolveHeldPushBeaches } from "@/lib/alerts/push-beach-holds";
import { isSharedCallRankingEnabled, isSharedCallRankingUserAllowed } from "@/lib/flags/shared-call-ranking";
import { isSkillAwareGoChecksOn, ratingExperience } from "@/lib/flags/skill-aware-go-checks";
import { fetchSizeClassesByUser } from "@/lib/profile/board-classes";
import { HAZARD_SENTENCES, type FirstSightingHazard } from "@/lib/alerts/swell-outlook/first-sighting";
import { recommendBoard, type PersonalBoard } from "@/lib/scoring/personal-board";
import { NATIVE_SKILL_THRESHOLDS, resolveNativeSkillLevel } from "@/lib/scoring/native-condition-score";
import { getSkillLevelOrDefault, parseSkillLevel } from "@/lib/domains/user-preferences";
import type { RecommendationLabel } from "@/lib/scoring";
import { resolveRecommendationLabel } from "@/lib/services/discovery/recommendation-label";
import { getRecommendationLabel } from "@/lib/services/discovery/response-formatter";
import {
  fairTitleTags,
  writeDailyCallFairBody,
  type DailyCallFairBodyInput,
  type FairScoreFacts,
} from "@/lib/notifications/copy/daily-call-fair-body";
import { swellFitFor } from "@/lib/services/discovery/swell-outlook-fit";
import { fetchUserBoardContext } from "@/lib/services/discovery/surf-discovery-orchestrator";
import {
  isSmallBeside, overHomeReason, writeDailyCallBody, type DailyCallBodyInput,
} from "@/lib/notifications/copy/daily-call-body";
import { loadNwsSwellAdvisories } from "@/lib/recommendations/major-swell-awareness/official-advisory-adapter";
import type { BoardClass, SizeClass } from "@/lib/domains/rideability";
import { isDayCallWindowOpen, selectDayCall } from "@/lib/recommendations/day-call";
import { calculateDistanceInMiles } from "@/lib/utils/distance-utils";
import { parseSessionTime, type SessionTime } from "@/lib/scoring/session-time-preference";
import {
  compareWeekScoutWindows,
  generateWeekScoutForecastForDays,
  weekScoutDependenciesAt,
  type CanonicalWeekScoutResponse,
  type WeekScoutDayResponse,
  type WeekScoutWindowResponse,
} from "@/lib/services/discovery/week-scout";
import {
  evaluateForecastVerdict,
  type ForecastVerdict,
} from "@/lib/alerts/canonical-forecast-verdict";
import {
  capToBestWindow,
  refineWindow,
  type RefinedWindow,
} from "@/lib/alerts/window-refiner";
import {
  isSendHour,
  parseDailyCallTime,
} from "@/lib/alerts/send-time";
import { getDaylightWindow } from "@/lib/alerts/sunrise";
import { enqueueNotification } from "@/lib/notifications/enqueue";
import {
  selectTitle,
  shortWindowTitle,
  type SelectTitleArgs,
  type SelectedTitle,
} from "@/lib/notifications/copy/select-title";
import type { EnqueueArgs, EnqueueResult } from "@/lib/notifications/types";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { scoreWindowConditionDetails, selectBestWindows } from "@/lib/services/discovery/window-selector";
import { forecastRowLiveEnds, type BeachSunTimes } from "@/lib/services/discovery/daylight-eligibility";
import { bridgeBeachForecastRows } from "@/lib/services/discovery/hourly-bridge-rows";
import { TideCache } from "@/lib/services/noaa-coops/tide-cache";
import { loadTideSeriesByBeach, type TideSeriesClient, type TideSeriesSample } from "@/lib/services/tide-series-loader";
import { bridgeForecastsHourly } from "@/lib/services/forecast/hourly-bridge";
import { isHourlyBridgeEnabledFor } from "@/lib/flags/tide-swing";
import type { COOPSForecast } from "@/lib/services/noaa-coops/types";
import { localDateTimeToUTC } from "@/lib/utils/forecast-time-resolver";
import { chunk } from "@/lib/utils/chunk";
import {
  getLocalDateString,
  getLocalHour,
  resolveBeachTimezone,
} from "@/lib/utils/timezone-utils";
import type { Beach, Database } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";
import { DAILY_CALL_SCHEMA_VERSION } from "@/lib/notifications/types/daily-call";
import {
  comparisonLine,
  formatWindowLabel,
  limitSentence,
  notificationBeachName,
  openingSentence,
  swellPhrase,
} from "@/lib/notifications/copy/daily-call-copy";
import { parseFiniteNumberOrNull as numberValue } from "@/lib/utils/number-parsing";

export const WINDOW_CLOSE_BUFFER_MS = 30 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const GRID_MS = 3 * HOUR_MS;
const DAILY_CALL_CONCURRENCY = 5;
// Budgets count from the route start, inside the route's 300-second limit.
// Stop taking profiles at 240 s; stop waiting for active ones at 280 s so the
// wrapper still has 20 s to finish the Sentry check-in and the cron_runs update.
const DAILY_CALL_START_BUDGET_MS = 240_000;
const DAILY_CALL_DRAIN_BUDGET_MS = 280_000;

export interface DailyCallCandidate {
  pool: PoolBeach;
  window: RefinedWindow;
  physicalScore: number;
  personalFit: number;
  verdict: "go";
  decisionId: string;
  sessionDecision: unknown;
}

interface RankingVerdictMismatch {
  userId: string;
  gate: "peak_row" | "decision";
  cronVerdict: string | null;
  cronScore: number | null;
  weekScoutVerdict: string | null;
  weekScoutScore: number;
}

/**
 * The route stores the response body in cron_runs.summary, and a body over
 * 8 KB is replaced with a stub; 20 records stay near 3 KB. The skip count
 * still gives the total.
 */
export const RANKING_VERDICT_MISMATCH_RECORD_CAP = 20;

interface DailyCallRunSummary {
  evaluated: number;
  unreached: number;
  sent: number;
  silent: number;
  skippedCounts: Record<string, number>;
  errors: number;
  durationMs: number;
  /** Present only when a mismatch happened; capped at RANKING_VERDICT_MISMATCH_RECORD_CAP. */
  rankingVerdictMismatches?: RankingVerdictMismatch[];
}

export interface DailyCallProfile {
  id: string;
  homeBeachId: string | null;
  timezone: string | null;
  dailyCallTime: string | null;
  notifPushEnabled: boolean | null;
  notifForecastAlerts: boolean | null;
  experienceLevel: string | null;
  maxDriveMinutes: number | null;
  location: (LocationSnapshot & { timezone: string }) | null;
  anchorSource?: LocationAnchor["source"];
  preferredSessionTime?: SessionTime | null;
  anchor?: { lat: number; lon: number } | null;
  homeBeach: Beach | null;
  /**
   * Present only when the user was on the skill-aware go-check path at load
   * time; `[]` means no boards.
   */
  boardClasses?: readonly SizeClass[];
}

interface CandidateBuildResult {
  candidates: DailyCallCandidate[];
  hadForecasts: boolean;
  noInWindowRowCount: number;
}

interface BuildCandidatesArgs {
  profile: DailyCallProfile;
  pool: PoolBeach[];
  timezone: string;
  alertDate: string;
  now: Date;
}

export interface DailyCallDeps {
  isEnabled: () => boolean;
  isUserAllowed: (userId: string) => boolean;
  loadProfiles: (supabase: SupabaseClient<Database>) => Promise<DailyCallProfile[]>;
  resolveTimezone: (profile: DailyCallProfile) => string;
  getSunrise: (profile: DailyCallProfile, now: Date) => Date | null;
  loadPool: (args: {
    supabase: SupabaseClient<Database>;
    userId: string;
    homeBeachId: string | null;
    location: { lat: number; lon: number } | null;
    maxDriveMinutes: number | null;
  }) => Promise<PoolBeach[]>;
  buildCandidates: (args: BuildCandidatesArgs) => Promise<CandidateBuildResult>;
  resolveHeldBeaches: ResolveHeldPushBeaches;
  alreadySentToday: (userId: string, alertDate: string) => Promise<boolean>;
  loadSwellEventKey: (userId: string, alertDate: string) => Promise<string | null>;
  loadRecentTitleIds: (userId: string, since: Date) => Promise<string[]>;
  /**
   * The surfer's Daily Calls since `since`, newest first. The default shares one read per surfer and run
   * with loadRecentTitleIds; only the fair-day path calls it.
   */
  loadRecentCalls?: (userId: string, since: Date) => Promise<DailyCallHistoryEntry[]>;
  selectTitle: (args: SelectTitleArgs) => SelectedTitle;
  enqueue: (
    args: EnqueueArgs,
    supabase: SupabaseClient<Database>,
  ) => Promise<EnqueueResult>;
  /** DAILY_CALL_BODY_V2_ENABLED; the two loaders below run only when it is on. */
  isBodyV2Enabled?: () => boolean;
  /** The NWS hazard first-sighting names, in effect now and during the window, at the winner beach. */
  loadHazard?: (args: {
    beachId: string;
    timezone: string;
    now: Date;
    span: { startsAt: string; endsAt: string };
  }) => Promise<FirstSightingHazard | null>;
  /** The water advisory in effect at the winner beach; absent or failed, the push has no advisory sentence. */
  loadWaterAdvisory?: (args: { beach: Beach; now: Date }) => Promise<keyof typeof WATER_ADVISORY_SENTENCES | null>;
  /** The surfer's boards, as Beach Detail's scored forecast reads them for its board pick. */
  loadBoardsForPicks?: (userId: string) => Promise<PersonalBoard[]>;
  /**
   * The highs and lows of the beach's NOAA station table, as /api/beaches/[id]/tide-station serves them
   * to the app, read from the database only; null when there is none.
   */
  loadStationTideTurns?: (args: { beachId: string; timezone: string; now: Date }) =>
    Promise<Array<{ at: string; type: "high" | "low" }> | null>;
  /** DAILY_CALL_FAIR_DAY_ENABLED; the fair push also needs isBodyV2Enabled. */
  isFairDayEnabled?: () => boolean;
  /** DAILY_CALL_BEST_GO_WINDOW_ENABLED: a day pick that is not a go gives way to the best open go window. */
  isBestGoWindowEnabled?: () => boolean;
  /** Off (or absent) sends today's pick; on also needs the v2 body. */
  isHomeFirstEnabled?: () => boolean;
  /** The fair row's score facts and labels; injectable so tests can pin them. */
  fairRowFacts?: (args: { profile: DailyCallProfile; pool: PoolBeach; forecast: EnhancedForecastEntity; score: number }) => FairRowFacts;
  writeFairBody?: typeof writeDailyCallFairBody;
}

export interface DailyCallHistoryEntry {
  titleId: string | null;
  createdAt: string;
  /** Events written before the fair push have no call_kind; they were go calls. */
  callKind: "go" | "fair";
  fairParts: string[];
}

export interface FairRowFacts {
  /** The plain score-band label for the score. */
  bandLabel: RecommendationLabel;
  /** The label with the character gate only, as Week Scout prints it. */
  characterLabel: RecommendationLabel;
  /** The label with the learner context too (go-check path); equal to characterLabel without go checks. */
  learnerLabel: RecommendationLabel;
  /** Null when the facts' score does not match the row's verdict score, so no reason is claimed. */
  facts: FairScoreFacts | null;
}

export type RankDay = (args: {
  userId: string;
  poolBeachIds: string[];
  driveRadiusMiles: number;
  timezone: string;
  localDate: string;
  sessionTime: SessionTime | null;
  anchor: { lat: number; lon: number } | null;
  /** Omitted in production, where Week Scout reads the real clock. */
  now?: Date;
  /**
   * Ranks Home's week from this date and returns only `localDate`. A one-day
   * request makes the week's session pick land on `localDate`, and that pick
   * replaces the day's best, so on a near tie it can name a different beach
   * than Home's day card (quiver#1534).
   */
  weekStartLocalDate?: string;
}) => Promise<CanonicalWeekScoutResponse>;

/** Native Home asks Week Scout for this many days. */
const HOME_WEEK_DAY_COUNT = 7;

/** @public Shared entry point for the swell runner and parity script (plan Tasks 7–8). */
export const rankDayWithWeekScout: RankDay = async ({
  userId, poolBeachIds, driveRadiusMiles, timezone, localDate, sessionTime, anchor, now, weekStartLocalDate,
}) => {
  const rank = (startLocalDate: string, dayCount: number): Promise<CanonicalWeekScoutResponse> => {
    const request = {
      candidateBeachIds: poolBeachIds,
      driveRadiusMiles,
      localTimezone: timezone,
      startLocalDate,
      dayCount,
      ...(sessionTime ? { sessionTime } : {}),
      ...(anchor ? { userLocation: anchor } : {}),
    };
    return now
      ? generateWeekScoutForecastForDays(userId, request, weekScoutDependenciesAt(now))
      : generateWeekScoutForecastForDays(userId, request);
  };
  const rankWeek = weekStartLocalDate !== undefined;
  if (!rankWeek) return rank(localDate, 1);
  try {
    const response = await rank(weekStartLocalDate, HOME_WEEK_DAY_COUNT);
    return { ...response, days: response.days.filter((day) => day.localDate === localDate) };
  } catch (error) {
    // A fault in a later day's reads must not cost today's call; the one-day request still decides.
    console.warn("[daily-call] week ranking failed; ranking the day alone", {
      userId, localDate, error: error instanceof Error ? error.message : String(error),
    });
    return rank(localDate, 1);
  }
};

export type LoadBeachDay = (args: {
  beach: Beach;
  timezone: string;
  localDate: string;
}) => Promise<{
  forecasts: EnhancedForecastEntity[];
  tideSamples: Array<{ at: string; heightFt: number }> | null;
}>;

export interface DailyCallRankingDeps {
  rankDay: RankDay;
  loadBeachDay: LoadBeachDay;
  usesSharedRanking: (userId: string) => boolean;
}

export interface EvaluatedCandidate extends DailyCallCandidate {
  sourceForecast: EnhancedForecastEntity;
  timezone: string;
  /** Every row serving the window, for the v2 body's whole-window claims. */
  servingForecasts?: EnhancedForecastEntity[];
  /** The beach day's tide samples the refiner read, for the v2 body's tide sentence. */
  tideSamples?: Array<{ at: string; heightFt: number }> | null;
  /** The beach day's rows and the refiner's sun times, for the v2 body's "all morning/afternoon". */
  dayForecasts?: EnhancedForecastEntity[];
  daylight?: { sunrise: string; sunset: string };
}

function skippedCounts(): Record<string, number> {
  return {
    no_go_window: 0,
    window_closing_within_30m: 0,
    already_sent_today: 0,
    disabled: 0,
    allowlist: 0,
    no_pool: 0,
    no_forecast: 0,
    no_in_window_row: 0,
    ranking_beach_not_in_pool: 0,
    ranking_verdict_mismatch: 0,
    not_send_hour: 0,
    recipient_missing: 0,
    enqueue_failed: 0,
    held_major_event_hold: 0,
    held_water_quality_hold: 0,
    held_hold_state_unavailable: 0,
    no_clear_window: 0,
    away_from_home: 0,
  };
}

function increment(summary: Pick<DailyCallRunSummary, "skippedCounts">, key: string): void {
  summary.skippedCounts[key] = (summary.skippedCounts[key] ?? 0) + 1;
}

function relationRank(candidate: Pick<DailyCallCandidate, "pool">, homeBeachId: string | null): number {
  if (candidate.pool.beach.id === homeBeachId) return 3;
  if (candidate.pool.relation === "favorite" || candidate.pool.relation === "custom") {
    return 2;
  }
  return 1;
}

export function rankCandidates(
  candidates: DailyCallCandidate[],
  homeBeachId: string | null,
): DailyCallCandidate[] {
  return [...candidates].sort((left, right) =>
    right.physicalScore - left.physicalScore
    || right.personalFit - left.personalFit
    || relationRank(right, homeBeachId) - relationRank(left, homeBeachId)
    || Date.parse(left.window.start) - Date.parse(right.window.start)
    || left.pool.beach.id.localeCompare(right.pool.beach.id));
}

/**
 * Why the winner beat the surfer's home beach, from both forecasts. Home is only
 * compared when it produced its own window; otherwise nothing is claimed.
 */
export function buildComparisonLine(
  winner: DailyCallCandidate,
  home: DailyCallCandidate | null,
): string | null {
  if (!home || winner.pool.beach.id === home.pool.beach.id) return null;
  const winnerForecast = candidateDetails(winner)?.sourceForecast;
  const homeForecast = candidateDetails(home)?.sourceForecast;
  if (!winnerForecast || !homeForecast) return null;
  return comparisonLine(
    { forecast: winnerForecast, minutes: winner.window.minutes },
    { forecast: homeForecast, minutes: home.window.minutes, name: notificationBeachName(home.pool.beach) },
  );
}

/** A missing wind is unknown, never "0mph". */
function windLabel(forecast: { wind_speed?: unknown; wind_direction?: string | null } | undefined): string {
  const speed = Number.parseFloat(String(forecast?.wind_speed ?? ""));
  if (!Number.isFinite(speed)) return "Wind unknown";
  return forecast?.wind_direction ? `${speed}mph ${forecast.wind_direction}` : `${speed}mph`;
}

type PayloadCandidate = Pick<DailyCallCandidate, "pool" | "window" | "decisionId" | "sessionDecision">;

function windowLabel(candidate: PayloadCandidate, timezone: string): string {
  const windowTimezone = resolveBeachTimezone(candidate.pool.beach.timezone || timezone);
  const startDriver = candidate.window.drivers.find((driver) => driver.edge === "start");
  const endDriver = candidate.window.drivers.find((driver) => driver.edge === "end");
  return formatWindowLabel(candidate.window.start, candidate.window.end, windowTimezone, {
    forBody: true,
    approximateStart: startDriver?.approximate ?? false,
    approximateEnd: endDriver?.approximate ?? false,
  });
}

function candidateDetails(candidate: PayloadCandidate): EvaluatedCandidate | null {
  const value = candidate as Partial<EvaluatedCandidate>;
  return value.sourceForecast && value.timezone ? value as EvaluatedCandidate : null;
}

function titleTags(
  candidate: DailyCallCandidate,
  homeBeachId: string | null,
  timezone: string,
  now: Date,
  swellEventKey: string | null,
): string[] {
  const tags = new Set<string>(["generic"]);
  const endDriver = candidate.window.drivers.find((driver) => driver.edge === "end");
  if (endDriver?.kind === "tide") tags.add("tide-driven");
  if (endDriver?.kind === "wind") tags.add("wind-driven");
  const startHour = getLocalHour(new Date(candidate.window.start), timezone);
  if (startHour < 7) tags.add("early");
  if (startHour >= 12) tags.add("afternoon");
  // Without a home beach there is no "home" to be at or away from.
  if (homeBeachId) tags.add(candidate.pool.beach.id === homeBeachId ? "home-beach" : "not-home");
  if (Date.parse(candidate.window.start) <= now.getTime()) tags.add("live");
  if (swellEventKey) tags.add("swell-day");
  return [...tags];
}

function titleVars(
  candidate: DailyCallCandidate,
  profile: DailyCallProfile,
  timezone: string,
  comparison: string | null,
): Record<string, string> {
  const forecast = candidateDetails(candidate)?.sourceForecast ?? {};
  const beach = notificationBeachName(candidate.pool.beach);
  return {
    beach,
    home_beach: profile.homeBeach ? notificationBeachName(profile.homeBeach) : beach,
    window: formatWindowLabel(candidate.window.start, candidate.window.end, timezone),
    // The go path reads swell to skip a call it cannot describe; the body reads only opening and limit.
    swell: swellPhrase(forecast),
    opening: openingSentence(comparison, forecast),
    limit: limitSentence(candidate.window.drivers, candidate.window.end, timezone),
  };
}

/** The same sentence the title pool renders, for a call that fell back to no template. */
function fallbackReason(vars: Record<string, string>): string {
  return `${vars.opening}${vars.limit}`;
}

function buildPayload(args: {
  candidate: PayloadCandidate;
  options: DailyCallCandidate[];
  profile: DailyCallProfile;
  timezone: string;
  alertDate: string;
  title: SelectedTitle;
  vars: Record<string, string>;
  comparison: string | null;
  swellEventKey: string | null;
  /** The v2 writer's body; null sends the template body. */
  bodyV2?: string | null;
  /** Set only while the fair-day push is on, so payloads are unchanged with it off. */
  callKind?: "go" | "fair";
  fairParts?: string[];
  /** Set only when the home-first rule shaped the push; `optionReason` belongs to the first option. */
  homeFirst?: { kind: "home_led" | "home_small"; optionReason: string | null } | null;
}): Record<string, unknown> {
  const details = candidateDetails(args.candidate);
  const forecast = details?.sourceForecast;
  return {
    schema_version: DAILY_CALL_SCHEMA_VERSION,
    anchor_source: args.profile.anchorSource,
    beach_id: args.candidate.pool.beach.id,
    beach_slug: args.candidate.pool.beach.slug,
    beach_name: args.candidate.pool.beach.short_name ?? args.candidate.pool.beach.name,
    alert_date: args.alertDate,
    window_start: args.candidate.window.start,
    window_end: args.candidate.window.end,
    window_local: windowLabel(args.candidate, args.timezone),
    ...(args.options.length > 0 ? {
      options: args.options.map((option, index) => {
        const height = Number.parseFloat(String(candidateDetails(option)?.sourceForecast.wave_height ?? ""));
        return {
          beach_id: option.pool.beach.id,
          beach_slug: option.pool.beach.slug,
          beach_name: option.pool.beach.short_name ?? option.pool.beach.name,
          window_start: option.window.start,
          window_end: option.window.end,
          window_local: windowLabel(option, args.timezone),
          wave_height_ft: Number.isFinite(height) ? height : null,
          relation: option.pool.beach.id === args.profile.homeBeachId ? "home" : option.pool.relation,
          ...(index === 0 && args.homeFirst?.optionReason ? { reason: args.homeFirst.optionReason } : {}),
        };
      }),
    } : {}),
    drivers: args.candidate.window.drivers,
    wave_height_ft: numberValue(forecast?.wave_height),
    wave_period_s: numberValue(forecast?.wave_period),
    swell_dir: forecast?.wave_direction ?? forecast?.swell_1_direction ?? null,
    wind_label: windLabel(forecast),
    tide_label: forecast?.tide_status ?? null,
    reason: args.bodyV2 || args.title.body || fallbackReason(args.vars),
    ...(args.bodyV2 ? { body_version: "v2" } : {}),
    ...(args.callKind ? { call_kind: args.callKind } : {}),
    ...(args.homeFirst ? { home_first: args.homeFirst.kind } : {}),
    ...(args.fairParts ? { fair_parts: args.fairParts } : {}),
    title: args.title.title,
    title_id: args.title.id,
    comparison: args.comparison,
    swell_event_key: args.swellEventKey,
    decision_id: args.candidate.decisionId,
    session_decision: persistableSessionDecision(args.candidate.sessionDecision),
  };
}

/**
 * Runs of go rows. Consecutive go rows join across one 3-hourly grid step (an
 * hourly step too); a non-go row or a missing row ends the run.
 */
export function groupGoForecasts(evaluations: ForecastVerdict[]): ForecastVerdict[][] {
  const groups: ForecastVerdict[][] = [];
  let previous: ForecastVerdict | null = null;
  for (const evaluation of evaluations) {
    const joins = previous?.verdict === "go"
      && evaluation.verdict === "go"
      && Date.parse(evaluation.forecast.forecast_at) - Date.parse(previous.forecast.forecast_at) <= GRID_MS;
    if (joins) groups[groups.length - 1].push(evaluation);
    else if (evaluation.verdict === "go") groups.push([evaluation]);
    previous = evaluation;
  }
  return groups;
}

function evaluateForecast(
  profile: DailyCallProfile,
  pool: PoolBeach,
  forecast: EnhancedForecastEntity,
  timezone: string,
  now: Date,
): ForecastVerdict {
  const evaluation = evaluateForecastVerdict({
    forecast,
    beach: pool.beach,
    experienceLevel: profile.experienceLevel,
    timezone: resolveBeachTimezone(pool.beach.timezone || timezone),
    now,
    candidateIdPrefix: "daily-call",
    ...(profile.boardClasses ? { goChecks: { boardClasses: profile.boardClasses } } : {}),
  });
  // A choppy hour backs no push, go or fair, whatever its score.
  return isChoppyRow(forecast, pool.beach) ? { ...evaluation, verdict: "no" } : evaluation;
}

function isChoppyRow(row: EnhancedForecastEntity, beach: Beach): boolean {
  return isChoppyWind({ speed: row.wind_speed, directionDeg: row.wind_direction_deg, direction: row.wind_direction }, beach);
}

/** Week Scout's window, judged by the wind at the hour it rated. */
function isChoppyWindow(window: WeekScoutWindowResponse, pool: PoolBeach[]): boolean {
  const beach = pool.find((entry) => entry.beach.id === window.beachId)?.beach;
  return beach !== undefined
    && isChoppyWind({ speed: window.forecast?.windSpeed, direction: window.forecast?.windDirection }, beach);
}

/**
 * When each of one beach's rows stops being the forecast in effect: the next
 * row, at most one grid step (a missing row leaves a gap rather than extending
 * the previous forecast); the last row lives the beach's median row gap. On the
 * 3-hourly grid every row ends at `at + GRID_MS`, as before; hourly rows live an hour.
 */
export function forecastRowEnds(rows: readonly EnhancedForecastEntity[]): Map<number, number> {
  const times = [...new Set(rows.map((row) => Date.parse(row.forecast_at)).filter(Number.isFinite))];
  // One row has no cadence to read; keep the grid step.
  if (times.length < 2) return new Map(times.map((at) => [at, at + GRID_MS]));
  return forecastRowLiveEnds(times);
}

export function forecastsServingWindow(
  forecasts: EnhancedForecastEntity[],
  window: RefinedWindow,
  now: Date,
): EnhancedForecastEntity[] {
  const windowEnd = Date.parse(window.end);
  if (windowEnd <= now.getTime()) return [];
  const liveStart = Math.max(now.getTime(), Date.parse(window.start));
  const rowEnds = forecastRowEnds(forecasts);
  return [...forecasts]
    .sort((left, right) => Date.parse(left.forecast_at) - Date.parse(right.forecast_at))
    .filter((forecast) => {
      const at = Date.parse(forecast.forecast_at);
      const coverageEnd = rowEnds.get(at) ?? at + GRID_MS;
      return coverageEnd > liveStart && at < windowEnd;
    });
}

function decisionForWindow(
  profile: DailyCallProfile,
  pool: PoolBeach,
  evaluation: ForecastVerdict,
  window: RefinedWindow,
  timezone: string,
  now: Date,
): CanonicalSessionDecision {
  const selection = evaluation.decision.selection;
  const beachTimezone = resolveBeachTimezone(pool.beach.timezone || timezone);
  const decision = buildCanonicalSessionDecision({
    anchorTime: now.toISOString(),
    scope: { kind: "plan_next_session", windowStart: window.start, windowEnd: window.end, timezone: beachTimezone },
    profileExperience: ratingExperience(profile.experienceLevel, profile.boardClasses !== undefined),
    recommendationAvailability: {
      state: "available",
      holdEpoch: evaluation.decision.holdEpoch,
      resolutionAsOf: now.toISOString(),
    },
    candidates: [{
      candidateId: selection?.candidateId ?? `daily-call:${pool.beach.id}:${evaluation.forecast.forecast_at}`,
      beachId: pool.beach.id,
      beachName: pool.beach.name,
      beachSkillLevel: pool.beach.skill_level,
      windowStart: window.start,
      windowEnd: window.end,
      timezone: beachTimezone,
      forecastId: evaluation.forecast.id,
      forecastAt: evaluation.forecast.forecast_at,
      waveHeight: evaluation.forecast.wave_height,
      utilityScore: evaluation.score,
      recommendationLabel: selection?.evidence.recommendationLabel ?? undefined,
      personalMatch: selection?.evidence.personalMatch,
      effects: selection?.evidence.effects,
    }],
  });
  // Daily Call persists a session-window decision, rather than a 15-minute row snapshot.
  return { ...decision, expiresAt: window.end };
}

function cachedTideSamples(
  cache: TideCache,
  beachId: string,
): Array<{ at: string; heightFt: number }> | null {
  const cached = cache.get(beachId);
  if (!cached) return null;
  return cached.tides.map((tide) => ({
    at: new Date(tide.time * 1000).toISOString(),
    heightFt: tide.height,
  }));
}

export async function loadTideSamples(
  supabase: SupabaseClient<Database>,
  cache: TideCache,
  beachId: string,
  start: string,
  end: string,
): Promise<Array<{ at: string; heightFt: number }> | null> {
  const cached = cachedTideSamples(cache, beachId);
  if (cached) return cached;
  let series: Map<string, TideSeriesSample[]>;
  try {
    series = await loadTideSeriesByBeach(supabase as unknown as TideSeriesClient, [beachId], start, end);
  } catch (error) {
    throw new Error(`Failed to load tide forecasts for ${beachId}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const samples = (series.get(beachId) ?? []).map((sample) => ({ at: sample.ts, heightFt: sample.heightFt }));
  if (samples.length === 0) return null;
  const value: COOPSForecast = {
    station_id: `cached_${beachId}`,
    station_name: "Cached Tide Data",
    water_level: null,
    tides: samples.map((sample) => ({
      time: Date.parse(sample.at) / 1000,
      height: sample.heightFt,
      name: "Tide sample",
      type: "high",
    })),
  };
  cache.set(beachId, value);
  return samples;
}

function beachDayRange(
  beach: Beach,
  localDate: string,
  userTimezone: string,
): { start: string; end: string; forecastStart: string } {
  const timezone = resolveBeachTimezone(beach.timezone || userTimezone);
  const start = localDateTimeToUTC(localDate, "05:00:00", timezone);
  return {
    start: start.toISOString(),
    end: localDateTimeToUTC(localDate, "20:00:00", timezone).toISOString(),
    // The grid is UTC-aligned, so in Pacific standard time the row in effect at
    // 05:00 is stamped 04:00. Load it; forecastsServingWindow and the daylight
    // clip decide whether it serves a window.
    forecastStart: new Date(start.getTime() - GRID_MS).toISOString(),
  };
}

/**
 * A row belongs to the day when the time it is in effect overlaps [start, end).
 * Without `liveEndMs` (from forecastRowEnds) a row is in effect for one 3-hour grid step.
 */
export function rowServesDay(
  row: EnhancedForecastEntity,
  startMs: number,
  endMs: number,
  liveEndMs?: number,
): boolean {
  const at = Date.parse(row.forecast_at);
  return at < endMs && (liveEndMs ?? at + GRID_MS) > startMs;
}

/**
 * With the daily-call hourly bridge on, one beach's day rows plus synthetic rows for the hours
 * between them, tide from the series already loaded for that day. Hours are bridged by the same
 * usable-light rule as discovery and Week Scout (an hour overlapping sunrise-30 min to sunset+20
 * min). Without coordinates there is no sun to read, so every hour of [startMs, endMs) is bridged.
 */
export function bridgeDailyCallRows(
  rows: EnhancedForecastEntity[],
  beach: Pick<Beach, "lat" | "lon">,
  timezone: string,
  tideSamples: ReadonlyArray<{ at: string; heightFt: number }> | null,
  day: { startMs: number; endMs: number },
): EnhancedForecastEntity[] {
  if (!isHourlyBridgeEnabledFor("daily-call") || rows.length < 2) return rows;
  const { startMs, endMs } = day;
  const tide = tideSamples?.map((sample) => ({ ts: sample.at, heightFt: sample.heightFt })) ?? null;
  const sunTimes = dailyCallSunTimes(beach, startMs, endMs);
  if (!sunTimes) return bridgeForecastsHourly(rows, tide, { timezone, startMs, endMs });
  return bridgeBeachForecastRows(rows, { timezone, tide, sunTimes, startMs, endMs });
}

/** The day's sunrise and sunset, or null without coordinates or a finite sun. */
function dailyCallSunTimes(
  beach: Pick<Beach, "lat" | "lon">,
  startMs: number,
  endMs: number,
): BeachSunTimes | null {
  if (!Number.isFinite(beach.lat) || !Number.isFinite(beach.lon)) return null;
  const { sunrise, sunset } = getDaylightWindow(beach.lat, beach.lon, new Date((startMs + endMs) / 2));
  const sunrises = Number.isFinite(sunrise.getTime()) ? [sunrise] : [];
  const sunsets = Number.isFinite(sunset.getTime()) ? [sunset] : [];
  return sunrises.length === 0 && sunsets.length === 0 ? null : { sunrises, sunsets };
}

export async function buildCandidates(
  supabase: SupabaseClient<Database>,
  tideCache: TideCache,
  args: BuildCandidatesArgs,
): Promise<CandidateBuildResult> {
  if (args.pool.length === 0) return { candidates: [], hadForecasts: false, noInWindowRowCount: 0 };
  const beachIds = args.pool.map((value) => value.beach.id);
  const beachDays = args.pool.map((pool) => ({
    pool,
    ...beachDayRange(pool.beach, args.alertDate, args.timezone),
  }));
  const start = new Date(Math.min(...beachDays.map((day) => Date.parse(day.forecastStart)))).toISOString();
  const end = new Date(Math.max(...beachDays.map((day) => Date.parse(day.end)))).toISOString();
  const { data, error } = await supabase
    .from("enhanced_forecasts")
    .select("*")
    .in("beach_id", beachIds)
    .gte("forecast_at", start)
    .lt("forecast_at", end)
    .order("forecast_at", { ascending: true });
  if (error) throw new Error(`Failed to load daily-call forecasts: ${error.message}`);
  const forecasts = (data ?? []) as EnhancedForecastEntity[];
  const candidates: EvaluatedCandidate[] = [];
  let noInWindowRowCount = 0;
  let hadForecasts = false;

  for (const { pool, start, end } of beachDays) {
    const startMs = Date.parse(start);
    const endMs = Date.parse(end);
    const beachRows = forecasts.filter((row) => row.beach_id === pool.beach.id);
    const rowEnds = forecastRowEnds(beachRows);
    const servedRows = beachRows.filter((row) =>
      rowServesDay(row, startMs, endMs, rowEnds.get(Date.parse(row.forecast_at))));
    if (servedRows.length === 0) continue;
    hadForecasts = true;
    const tideSamples = await loadTideSamples(
      supabase,
      tideCache,
      pool.beach.id,
      start,
      end,
    );
    const beachForecasts = bridgeDailyCallRows(
      servedRows,
      pool.beach,
      resolveBeachTimezone(pool.beach.timezone || args.timezone),
      tideSamples,
      { startMs, endMs },
    );
    const evaluations = beachForecasts.map((forecast) =>
      evaluateForecast(args.profile, pool, forecast, args.timezone, args.now));
    const verdictById = new Map(evaluations.map((value) => [value.forecast.id, value.verdict]));

    for (const group of groupGoForecasts(evaluations)) {
      const first = group[0];
      const last = group[group.length - 1];
      const coarse = {
        start: new Date(first.forecast.forecast_at).toISOString(),
        end: new Date(Date.parse(last.forecast.forecast_at) + HOUR_MS).toISOString(),
      };
      const daylight = getDaylightWindow(pool.beach.lat, pool.beach.lon, new Date(coarse.start));
      const refined = refineWindow({
        coarse,
        forecasts: beachForecasts,
        beach: pool.beach,
        tideSamples,
        daylight: {
          sunrise: daylight.sunrise.toISOString(),
          sunset: daylight.sunset.toISOString(),
        },
        verdictAt: (forecast) => verdictById.get(forecast.id) ?? "no",
      });
      if (!refined) continue;
      const selected = selectBestWindows({
        forecasts: group.map((value) => value.forecast),
        beach: pool.beach,
        userPrefs: null,
        now: args.now,
        maxWindows: 1,
        userSkillLevel: ratingExperience(args.profile.experienceLevel, args.profile.boardClasses !== undefined),
        ...(args.profile.boardClasses ? { boardClasses: args.profile.boardClasses } : {}),
      })[0];
      const window = capToBestWindow(refined, selected);
      const serving = forecastsServingWindow(beachForecasts, window, args.now);
      const goServing = evaluations.filter((value) => value.verdict === "go" && serving.includes(value.forecast));
      const preferred = goServing.find((value) => value.forecast.id === selected?.sourceForecast?.id);
      const best = preferred ?? goServing.sort((left, right) => right.score - left.score)[0];
      if (!best) {
        noInWindowRowCount += 1;
        continue;
      }
      const decision = decisionForWindow(args.profile, pool, best, window, args.timezone, args.now);
      if (decision.verdict !== "go") continue;
      candidates.push({
        pool,
        window,
        physicalScore: preferred && selected ? selected.score ?? best.score : best.score,
        personalFit: 0,
        verdict: "go",
        decisionId: decision.decisionId,
        sessionDecision: decision,
        sourceForecast: best.forecast,
        timezone: resolveBeachTimezone(pool.beach.timezone || args.timezone),
        servingForecasts: serving,
        tideSamples,
        dayForecasts: beachForecasts,
        daylight: { sunrise: daylight.sunrise.toISOString(), sunset: daylight.sunset.toISOString() },
      });
    }
  }

  return { candidates, hadForecasts, noInWindowRowCount };
}

function candidateFromRankedWindow(
  pool: PoolBeach,
  window: WeekScoutWindowResponse,
  forecasts: EnhancedForecastEntity[],
  timezone: string,
  now: Date,
): DailyCallCandidate & {
  sourceForecast: EnhancedForecastEntity | undefined;
  timezone: string;
  servingForecasts?: EnhancedForecastEntity[];
  tideSamples?: Array<{ at: string; heightFt: number }> | null;
  dayForecasts?: EnhancedForecastEntity[];
  daylight?: { sunrise: string; sunset: string };
} {
  const peakMs = Date.parse(window.peakTime);
  const displayWindow: RefinedWindow = {
    start: window.displayWindowStart,
    end: window.displayWindowEnd,
    minutes: (Date.parse(window.displayWindowEnd) - Date.parse(window.displayWindowStart)) / 60_000,
    drivers: [],
  };
  const serving = forecastsServingWindow(forecasts, displayWindow, now);
  const sourceForecast = [...(serving.length > 0 ? serving : forecasts)]
    .sort((left, right) =>
      Math.abs(Date.parse(left.forecast_at) - peakMs) - Math.abs(Date.parse(right.forecast_at) - peakMs))[0];
  return {
    pool,
    window: displayWindow,
    physicalScore: window.conditionScore,
    personalFit: 0,
    verdict: "go",
    decisionId: "",
    sessionDecision: null,
    sourceForecast,
    timezone,
  };
}

/**
 * The best go window of the day still open at a pool beach, by Week Scout's window order
 * (ranking score; within the distance band, the nearer beach), then the earlier start and the id.
 */
export function selectBestOpenGoWindow(
  day: WeekScoutDayResponse,
  pool: PoolBeach[],
  anchor: { lat: number; lon: number } | null,
  now: Date,
): WeekScoutWindowResponse | null {
  // The distance Week Scout ranks with: from the same anchor rankDay sends as userLocation.
  const distance = (beachId: string): number | undefined => {
    const entry = pool.find((value) => value.beach.id === beachId);
    if (!anchor || !entry) return undefined;
    const miles = calculateDistanceInMiles(anchor, { lat: entry.beach.lat, lon: entry.beach.lon });
    return Number.isFinite(miles) ? miles : undefined;
  };
  // A window with no finite ranking score has no place in Week Scout's order.
  return day.windows.filter((window) => window.personalVerdict === "go" && window.safe && window.rideable
    && Number.isFinite(window.rankingScore)
    && isDayCallWindowOpen(window, now, WINDOW_CLOSE_BUFFER_MS)
    && pool.some((entry) => entry.beach.id === window.beachId))
    .sort((left, right) =>
      compareWeekScoutWindows(left, right, distance(left.beachId), distance(right.beachId))
      || Date.parse(canonicalWindowStart(left)) - Date.parse(canonicalWindowStart(right))
      || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))[0] ?? null;
}

function canonicalWindowStart(window: WeekScoutWindowResponse): string {
  const startMs = Date.parse(window.displayWindowStart);
  const endMs = Date.parse(window.displayWindowEnd);
  return Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs ? window.displayWindowStart : window.start;
}

interface GoCall {
  winner: DailyCallCandidate;
  options: DailyCallCandidate[];
  home: DailyCallCandidate | null;
  heldReasons: string[];
  /** The day pick was not a go; the call names the best open go window instead. */
  bestGoWindow: boolean;
}

interface GoCallSkip {
  skip: string;
  heldReasons?: string[];
  mismatch?: RankingVerdictMismatch;
  /** A day with windows but no go pick, and no major-event hold: the fair-day push may use it. */
  fairDay?: WeekScoutDayResponse;
  /** The day's nominated window (selectDayCall), which the fair push tries first. */
  fairPick?: WeekScoutWindowResponse | null;
}

/** Home took the lead from a higher-rated beach (`optionReason` says what that beach has), or home is small. */
type HomeFirst =
  | { kind: "home_led"; optionReason: string | null }
  | { kind: "home_small"; optionReason: null; heightFt: number };

interface HomeFirstCall extends GoCall {
  homeFirst?: HomeFirst;
  homeFirstSkip?: string;
  /** Home leads because it could, but the read of the higher-rated beach failed. */
  rankedReadFailed?: boolean;
}

async function buildSharedCall(
  args: BuildCandidatesArgs,
  deps: DailyCallRankingDeps & Pick<DailyCallDeps, "resolveHeldBeaches">,
  mode: { bestGoWindow: boolean; homeFirst: boolean } = { bestGoWindow: false, homeFirst: false },
): Promise<HomeFirstCall | GoCallSkip> {
  const { profile, pool, timezone, alertDate, now } = args;
  const response = await deps.rankDay({
    userId: profile.id,
    poolBeachIds: pool.map((entry) => entry.beach.id),
    driveRadiusMiles: driveRadiusMiles(profile.maxDriveMinutes),
    timezone,
    localDate: alertDate,
    sessionTime: profile.preferredSessionTime ?? null,
    anchor: profile.anchor ?? null,
    // Home's week starts today too, so both read the same day best.
    weekStartLocalDate: alertDate,
  });
  // The hold adapter widens scores; the personal and canonical go gates below still apply.
  const rankedDay = response.days.find((value) => value.localDate === alertDate) as WeekScoutDayResponse | undefined;
  if (!rankedDay) return { skip: "no_forecast" };
  if (rankedDay.windows.length === 0) {
    return { skip: rankedDay.exclusionReasons.includes("major_event_hold") ? "no_clear_window"
      : rankedDay.exclusionReasons.includes("no_forecasts") ? "no_forecast" : "no_go_window" };
  }
  // Choppy beaches leave the day before anything is picked, so no part of the push can name one.
  const choppy = rankedDay.windows.filter((window) => isChoppyWindow(window, pool));
  const day = choppy.length === 0 ? rankedDay
    : { ...rankedDay, windows: rankedDay.windows.filter((window) => !choppy.includes(window)) };
  const choppyGo = choppy.some((window) => window.personalVerdict === "go");
  const dayPick = selectDayCall(day, now, { closeBufferMs: WINDOW_CLOSE_BUFFER_MS });
  const dayPickIsGo = dayPick?.personalVerdict === "go";
  if (!dayPickIsGo && day.exclusionReasons.includes("major_event_hold")) return { skip: "no_clear_window" };
  // The holds, the cron-row checks and the source row below apply to the best go window as to any go pick.
  // When wind took a go window away, a cleaner go beach may still lead whatever the flag says.
  const bestGo = !dayPickIsGo && (mode.bestGoWindow || choppyGo) ? selectBestOpenGoWindow(day, pool, profile.anchor ?? null, now) : null;
  const pick = dayPickIsGo ? dayPick : bestGo;
  if (!pick) return { skip: choppyGo ? "choppy_wind" : "no_go_window", fairDay: day, fairPick: dayPick ?? null };
  const goPick = { day, dayPick: dayPick ?? null, pick, bestGoWindow: pick === bestGo, openCompanionsOnly: pick === bestGo };
  if (!mode.homeFirst || !profile.homeBeachId || pick.beachId === profile.homeBeachId) {
    return evaluateGoPick(args, deps, goPick);
  }
  return applyHomeFirst(args, deps, goPick);
}

interface GoPick {
  day: WeekScoutDayResponse;
  dayPick: WeekScoutWindowResponse | null;
  pick: WeekScoutWindowResponse;
  bestGoWindow: boolean;
  /** List a companion beach only when its own window is still open. */
  openCompanionsOnly: boolean;
}

/** The home break's go window still open: the one the app calls that beach's best of the day, else its best-ranked. */
function homeGoWindow(
  day: WeekScoutDayResponse,
  home: PoolBeach,
  now: Date,
): WeekScoutWindowResponse | null {
  const best = day.windows.filter((window) => window.isBeachDayBest);
  return selectBestOpenGoWindow({ ...day, windows: best }, [home], null, now)
    ?? selectBestOpenGoWindow(day, [home], null, now);
}

/**
 * The home-first rule for a day whose go pick is another beach. Home's go window passes every check the
 * pick passes, then leads; a home that fails one, or a fault here, leaves the push as it is today.
 */
async function applyHomeFirst(
  args: BuildCandidatesArgs,
  deps: DailyCallRankingDeps & Pick<DailyCallDeps, "resolveHeldBeaches">,
  goPick: GoPick,
): Promise<HomeFirstCall | GoCallSkip> {
  const { profile, pool, now } = args;
  const { day, pick } = goPick;
  const home = pool.find((entry) => entry.beach.id === profile.homeBeachId);
  const homePick = home ? homeGoWindow(day, home, now) : null;
  const guarded = <T>(read: Promise<T>): Promise<T | "failed"> => read.catch((error: unknown) => {
    console.warn(`[daily-call] Home-first read failed for ${profile.id}:`, error);
    return "failed" as const;
  });
  // The pick's own fault still ends this profile, as it does with the rule off, unless home can lead.
  const [ranked, homeCall] = await Promise.all([
    evaluateGoPick(args, deps, goPick).then((value) => ({ value }), (error: unknown) => ({ error })),
    homePick ? guarded(evaluateGoPick(args, deps, { ...goPick, pick: homePick, openCompanionsOnly: true })) : null,
  ]);
  const homeRow = homeCall && homeCall !== "failed" && "winner" in homeCall
    ? candidateDetails(homeCall.winner)?.sourceForecast : undefined;
  if (homeCall && homeCall !== "failed" && "winner" in homeCall
    && numberValue(homeRow?.wave_height) !== null && numberValue(homeRow?.wind_speed) !== null) {
    if ("error" in ranked) {
      console.warn(`[daily-call] Higher-rated beach read failed for ${profile.id}; home leads:`, ranked.error);
    }
    // The higher-rated beach is named only when it passed its own checks.
    const other = "value" in ranked && "winner" in ranked.value ? ranked.value.winner : null;
    const otherRow = other ? candidateDetails(other)?.sourceForecast : undefined;
    const rest = homeCall.options.filter((option) => option.pool.beach.id !== pick.beachId);
    return {
      ...homeCall,
      options: [...(other ? [other] : []), ...rest].slice(0, 2),
      bestGoWindow: goPick.bestGoWindow,
      rankedReadFailed: "error" in ranked,
      homeFirst: {
        kind: "home_led",
        optionReason: other && otherRow && homeRow
          ? overHomeReason({ row: otherRow, beach: other.pool.beach }, { row: homeRow, beach: homeCall.winner.pool.beach })
          : null,
      },
    };
  }
  if ("error" in ranked) throw ranked.error;
  if ("skip" in ranked.value) return ranked.value;
  if (homePick) {
    const homeFirstSkip = homeCall === "failed" ? "failed"
      : homeCall && "skip" in homeCall ? homeCall.skip : "no_conditions";
    return { ...ranked.value, homeFirstSkip };
  }
  const homeGoesToday = day.windows.some((window) =>
    window.beachId === profile.homeBeachId && window.personalVerdict === "go");
  if (!home || homeGoesToday) return ranked.value;
  const heightFt = await guarded(readSmallHomeHeight(args, deps, home, ranked.value.winner));
  if (heightFt === "failed") return { ...ranked.value, homeFirstSkip: "failed" };
  return heightFt === null ? ranked.value
    : { ...ranked.value, homeFirst: { kind: "home_small", optionReason: null, heightFt } };
}

/**
 * Home's biggest daylight size today when that is small beside the winner; null when it is not small,
 * when a daylight row has no size, or when the app withholds the beach.
 */
async function readSmallHomeHeight(
  args: BuildCandidatesArgs,
  deps: DailyCallRankingDeps & Pick<DailyCallDeps, "resolveHeldBeaches">,
  home: PoolBeach,
  winner: DailyCallCandidate,
): Promise<number | null> {
  const { profile, timezone, alertDate, now } = args;
  const winnerFt = numberValue(candidateDetails(winner)?.sourceForecast.wave_height);
  if (winnerFt === null) return null;
  const { sunrise, sunset } = getDaylightWindow(home.beach.lat, home.beach.lon, new Date(winner.window.start));
  const [{ forecasts }, held] = await Promise.all([
    deps.loadBeachDay({ beach: home.beach, timezone, localDate: alertDate }),
    deps.resolveHeldBeaches({
      candidates: [{
        candidateId: "daily-call:home", beachId: home.beach.id,
        startsAt: sunrise.toISOString(), endsAt: sunset.toISOString(),
      }],
      profileExperience: ratingExperience(profile.experienceLevel, profile.boardClasses !== undefined),
      asOf: now,
    }),
  ]);
  if (held.size > 0) return null;
  const heights = forecasts
    .filter((row) => Date.parse(row.forecast_at) >= sunrise.getTime() && Date.parse(row.forecast_at) <= sunset.getTime())
    .map((row) => numberValue(row.wave_height));
  if (heights.length === 0 || heights.some((height) => height === null)) return null;
  const biggest = Math.max(...heights as number[]);
  return isSmallBeside(biggest, winnerFt) ? biggest : null;
}

async function evaluateGoPick(
  args: BuildCandidatesArgs,
  deps: DailyCallRankingDeps & Pick<DailyCallDeps, "resolveHeldBeaches">,
  goPick: GoPick,
): Promise<GoCall | GoCallSkip> {
  const { profile, pool, timezone, alertDate, now } = args;
  const { day, dayPick, pick, bestGoWindow, openCompanionsOnly } = goPick;
  // A best go window that fails a later check leaves the day to the fair path, as a day with no go pick.
  const skipped = <T extends { skip: string }>(value: T): T =>
    bestGoWindow ? { ...value, fairDay: day, fairPick: dayPick } : value;
  // The day pick's companions are open by its own bucket; the best go window's may have closed.
  const companionOpen = (window: WeekScoutWindowResponse): boolean =>
    !openCompanionsOnly || isDayCallWindowOpen(window, now, WINDOW_CLOSE_BUFFER_MS);
  const entry = pool.find((value) => value.beach.id === pick.beachId);
  if (!entry) return skipped({ skip: "ranking_beach_not_in_pool" });

  const alternatives = pick.rankedSpots.flatMap((spot) => {
    if (spot.beachId === pick.beachId || spot.personalVerdict !== "go") return [];
    const optionPool = pool.find((value) => value.beach.id === spot.beachId);
    const window = day.windows.find((value) => value.beachId === spot.beachId && value.isBeachDayBest);
    return optionPool && window && companionOpen(window) ? [{ pool: optionPool, window }] : [];
  }).sort((left, right) =>
    relationRank(right, profile.homeBeachId) - relationRank(left, profile.homeBeachId));
  const homePool = pool.find((value) => value.beach.id === profile.homeBeachId);
  const homeDayBest = homePool && profile.homeBeachId !== pick.beachId
    ? day.windows.find((value) => value.beachId === profile.homeBeachId && value.isBeachDayBest)
    : undefined;
  const homeWindow = homeDayBest && companionOpen(homeDayBest) ? homeDayBest : undefined;
  const windows = [...new Set([pick, ...alternatives.map((option) => option.window), ...(homeWindow ? [homeWindow] : [])])];
  const held = await deps.resolveHeldBeaches({
    candidates: windows.map((window, index) => ({
      candidateId: `daily-call:${index}`,
      beachId: window.beachId,
      startsAt: window.displayWindowStart,
      endsAt: window.displayWindowEnd,
    })),
    profileExperience: ratingExperience(profile.experienceLevel, profile.boardClasses !== undefined),
    asOf: now,
  });
  const heldReason = (window: WeekScoutWindowResponse): string | undefined =>
    held.get(`daily-call:${windows.indexOf(window)}`);
  const heldReasons = [...held.values()];
  if (heldReason(pick)) return skipped({ skip: "no_clear_window", heldReasons });

  const { forecasts, tideSamples } = await deps.loadBeachDay({
    beach: entry.beach, timezone, localDate: alertDate,
  });
  if (forecasts.length === 0) return skipped({ skip: "no_forecast", heldReasons });
  const winner = candidateFromRankedWindow(entry, pick, forecasts, timezone, now);
  const evaluations = forecasts.map((forecast) => evaluateForecast(profile, entry, forecast, timezone, now));
  const verdictById = new Map(evaluations.map((value) => [value.forecast.id, value.verdict]));
  const daylight = getDaylightWindow(entry.beach.lat, entry.beach.lon, new Date(winner.window.start));
  const refined = refineWindow({
    coarse: { start: winner.window.start, end: winner.window.end },
    forecasts,
    beach: entry.beach,
    tideSamples,
    daylight: { sunrise: daylight.sunrise.toISOString(), sunset: daylight.sunset.toISOString() },
    verdictAt: (forecast) => verdictById.get(forecast.id) ?? "no",
  });
  winner.window.drivers = refined?.drivers.filter((driver) =>
    Math.abs(Date.parse(driver.at) - Date.parse(winner.window[driver.edge])) <= 15 * 60_000) ?? [];
  const serving = forecastsServingWindow(forecasts, winner.window, now);
  const evaluation = evaluations.filter((value) => value.verdict === "go" && serving.includes(value.forecast))
    .sort((left, right) => right.score - left.score)[0];
  if (!evaluation) return skipped({ skip: "no_in_window_row", heldReasons });
  const peakMs = Date.parse(pick.peakTime);
  const peak = [...forecasts].sort((left, right) =>
    Math.abs(Date.parse(left.forecast_at) - peakMs) - Math.abs(Date.parse(right.forecast_at) - peakMs))[0];
  // The skip count alone cannot say whose call disagreed or with what (quiver#1536).
  const mismatch = (
    gate: RankingVerdictMismatch["gate"],
    cron: { verdict: string | null; score: number | null; forecastAt: string; reasonCode?: string },
  ): { skip: string; heldReasons: string[]; mismatch: RankingVerdictMismatch } => {
    const record: RankingVerdictMismatch = {
      userId: profile.id,
      gate,
      cronVerdict: cron.verdict,
      cronScore: cron.score,
      weekScoutVerdict: pick.personalVerdict ?? null,
      weekScoutScore: pick.conditionScore,
    };
    // One line, so the Vercel log keeps the record on one row.
    console.info("[daily-call] ranking_verdict_mismatch", JSON.stringify({
      ...record,
      beachId: pick.beachId,
      windowId: pick.id,
      peakTime: pick.peakTime,
      cronForecastAt: cron.forecastAt,
      ...(cron.reasonCode ? { cronReasonCode: cron.reasonCode } : {}),
    }));
    return skipped({ skip: "ranking_verdict_mismatch", heldReasons, mismatch: record });
  };
  const peakVerdict = verdictById.get(peak.id);
  if (peakVerdict !== "go") {
    const peakEvaluation = evaluations.find((value) => value.forecast.id === peak.id);
    return mismatch("peak_row", {
      verdict: peakVerdict ?? null, score: peakEvaluation?.score ?? null, forecastAt: peak.forecast_at,
    });
  }
  const decision = decisionForWindow(profile, entry, evaluation, winner.window, timezone, now);
  if (decision.verdict !== "go") {
    return mismatch("decision", {
      verdict: decision.verdict,
      score: evaluation.score,
      forecastAt: evaluation.forecast.forecast_at,
      reasonCode: decision.reasonCode,
    });
  }
  winner.sourceForecast = evaluation.forecast;
  winner.servingForecasts = serving;
  winner.tideSamples = tideSamples;
  winner.dayForecasts = forecasts;
  winner.daylight = { sunrise: daylight.sunrise.toISOString(), sunset: daylight.sunset.toISOString() };
  winner.physicalScore = evaluation.score;
  winner.decisionId = decision.decisionId;
  winner.sessionDecision = decision;

  const clearOptions = alternatives.filter((option) => !heldReason(option.window)).slice(0, 2);
  const homeComparison = homePool && homeWindow && !heldReason(homeWindow)
    && !clearOptions.some((option) => option.pool.beach.id === profile.homeBeachId)
    ? [{ pool: homePool, window: homeWindow }]
    : [];
  const candidates = await Promise.all([...clearOptions, ...homeComparison].map(async ({ pool, window }) => {
    const { forecasts } = await deps.loadBeachDay({ beach: pool.beach, timezone, localDate: alertDate });
    return candidateFromRankedWindow(pool, window, forecasts, timezone, now);
  }));
  const options = candidates.slice(0, clearOptions.length);
  const home = candidates.find((candidate) => candidate.pool.beach.id === profile.homeBeachId) ?? null;
  return { winner, options, home, heldReasons, bestGoWindow };
}

/** The cron row behind a fair push scores at least this (the FAIR floor); there is no upper bound. */
const FAIR_SCORE_MIN = 55;
const FAIR_WEEKLY_LIMIT = 3;
const FAIR_WEEKLY_WINDOW_MS = 7 * 24 * HOUR_MS;
const HISTORY_WINDOW_MS = 30 * 24 * HOUR_MS;
/** Refined drivers further than this from a window edge are not that edge's cause. */
const DRIVER_EDGE_MS = 15 * 60_000;

/** Fair is the label the app prints: Week Scout's maybe with a FAIR label. RIDEABLE stays silent. */
function isFairWindow(window: WeekScoutWindowResponse): boolean {
  return window.personalVerdict === "maybe" && window.personalLabel === "FAIR";
}

/** A cron row that may stand behind a fair push: not a no, and at the FAIR floor or above. */
function isFairOrBetterRow(evaluation: ForecastVerdict): boolean {
  return evaluation.verdict !== "no" && evaluation.score >= FAIR_SCORE_MIN;
}

/** The window is still open past the close buffer. */
function isWindowOpen(window: WeekScoutWindowResponse, now: Date): boolean {
  return isDayCallWindowOpen(window, now, WINDOW_CLOSE_BUFFER_MS);
}

/**
 * The row's score parts, and the labels its verdict came from, by the same scoring path evaluateForecast
 * uses (boards and the learner gate only on the go-check path).
 */
function readFairRowFacts(args: {
  profile: DailyCallProfile;
  pool: PoolBeach;
  forecast: EnhancedForecastEntity;
  score: number;
}): FairRowFacts {
  const { profile, pool, forecast, score } = args;
  const beach = pool.beach;
  const goChecks = profile.boardClasses !== undefined;
  const skill = goChecks
    ? getSkillLevelOrDefault(parseSkillLevel(profile.experienceLevel))
    : resolveNativeSkillLevel(profile.experienceLevel, "intermediate");
  const details = goChecks
    ? scoreWindowConditionDetails(forecast, beach, skill, null, profile.boardClasses)
    : scoreWindowConditionDetails(forecast, beach, profile.experienceLevel);
  const bandLabel = getRecommendationLabel(score);
  // The character gate alone (Week Scout's label), then with the learner context on the go-check path.
  const characterLabel = resolveRecommendationLabel({ beach, forecast, score }).label;
  const learnerLabel = goChecks
    ? resolveRecommendationLabel({ beach, forecast, score, learner: { skill, boardClass: details.boardClass } }).label
    : characterLabel;
  const ideal = details.rideabilityBand?.ideal
    ?? { min: NATIVE_SKILL_THRESHOLDS[skill].idealMinFt, max: NATIVE_SKILL_THRESHOLDS[skill].idealMaxFt };
  return {
    bandLabel,
    characterLabel,
    learnerLabel,
    facts: details.score === score
      ? {
        components: details.components,
        appliedEffects: details.appliedEffects,
        idealMinFt: ideal.min,
        idealMaxFt: ideal.max,
        characterGated: bandLabel === "Worth it" && characterLabel === "Maybe",
      }
      : null,
  };
}

/**
 * The day's fair windows the push may name, at the home break or a beach the surfer saved, still open:
 * the day pick first, then home's best window, then the saved beaches' best windows by score, start and id.
 */
function fairCandidates(
  day: WeekScoutDayResponse,
  dayPick: WeekScoutWindowResponse | null,
  pool: PoolBeach[],
  homeBeachId: string | null,
  now: Date,
): Array<{ pool: PoolBeach; window: WeekScoutWindowResponse }> {
  const usable = (window: WeekScoutWindowResponse): { pool: PoolBeach; window: WeekScoutWindowResponse } | null => {
    if (!isFairWindow(window) || !isWindowOpen(window, now)) return null;
    const entry = pool.find((value) => value.beach.id === window.beachId);
    // No drive for a fair day: home or a beach the surfer saved.
    if (!entry || relationRank({ pool: entry }, homeBeachId) < 2) return null;
    return { pool: entry, window };
  };
  const first = dayPick ? usable(dayPick) : null;
  const best = day.windows.flatMap((window) => {
    if (!window.isBeachDayBest || window.id === dayPick?.id) return [];
    const candidate = usable(window);
    return candidate ? [candidate] : [];
  }).sort((left, right) =>
    Number(right.pool.beach.id === homeBeachId) - Number(left.pool.beach.id === homeBeachId)
    || right.window.conditionScore - left.window.conditionScore
    || Date.parse(left.window.displayWindowStart) - Date.parse(right.window.displayWindowStart)
    || (left.window.id < right.window.id ? -1 : left.window.id > right.window.id ? 1 : 0));
  return first ? [first, ...best] : best;
}

/** A go window still open at any pool beach: then the day is not a fair day, and it stays silent. */
function hasOpenGoWindow(day: WeekScoutDayResponse, pool: PoolBeach[], now: Date): boolean {
  return day.windows.some((window) => window.personalVerdict === "go" && isWindowOpen(window, now)
    && pool.some((entry) => entry.beach.id === window.beachId));
}

interface FairCall {
  candidate: EvaluatedCandidate;
  facts: FairScoreFacts | null;
}

/** Why the cron rows did not back one fair window; each is its own run counter. */
type FairRowSkip = "fair_no_rows" | "fair_below_floor" | "fair_peak_no" | "fair_learner_gate" | "fair_decision_no";

/** The cron rows' check of one fair window (rule: the row behind the push must be fair too). */
async function evaluateFairCandidate(
  args: BuildCandidatesArgs & { entry: PoolBeach; window: WeekScoutWindowResponse },
  deps: Pick<DailyCallRankingDeps, "loadBeachDay"> & Pick<DailyCallDeps, "fairRowFacts">,
): Promise<FairCall | { skip: FairRowSkip }> {
  const { profile, timezone, alertDate, now, entry, window } = args;
  const { forecasts, tideSamples } = await deps.loadBeachDay({ beach: entry.beach, timezone, localDate: alertDate });
  if (forecasts.length === 0) return { skip: "fair_no_rows" };
  const evaluations = forecasts.map((forecast) => evaluateForecast(profile, entry, forecast, timezone, now));
  const evaluationById = new Map(evaluations.map((value) => [value.forecast.id, value]));
  const display: RefinedWindow = {
    start: window.displayWindowStart,
    end: window.displayWindowEnd,
    minutes: (Date.parse(window.displayWindowEnd) - Date.parse(window.displayWindowStart)) / 60_000,
    drivers: [],
  };
  const serving = forecastsServingWindow(forecasts, display, now);
  if (serving.length === 0) return { skip: "fair_no_rows" };
  // The cron label has no character gate without go checks, so a fair window's row may read go here.
  const best = evaluations.filter((value) => serving.includes(value.forecast) && value.verdict !== "no")
    .sort((left, right) => right.score - left.score)[0];
  if (!best || !isFairOrBetterRow(best)) return { skip: "fair_below_floor" };
  const peakMs = Date.parse(window.peakTime);
  const peak = [...forecasts].sort((left, right) =>
    Math.abs(Date.parse(left.forecast_at) - peakMs) - Math.abs(Date.parse(right.forecast_at) - peakMs))[0];
  const peakEvaluation = evaluationById.get(peak.id);
  if (!peakEvaluation || peakEvaluation.verdict === "no") return { skip: "fair_peak_no" };
  // The row the app rated (nearest the peak) is the source, so the reason describes that row.
  const source = isFairOrBetterRow(peakEvaluation) ? peakEvaluation : best;
  const rowFacts = (deps.fairRowFacts ?? readFairRowFacts)({ profile, pool: entry, forecast: source.forecast, score: source.score });
  // A Maybe that only the learner gate gives is not fair; a character-gate or ceiling Maybe is.
  if (rowFacts.characterLabel === "Worth it" && rowFacts.learnerLabel === "Maybe") return { skip: "fair_learner_gate" };
  // Fair-or-better rows count as inside the window, so the refiner finds the tide and wind that end it.
  const daylight = getDaylightWindow(entry.beach.lat, entry.beach.lon, new Date(display.start));
  const refined = refineWindow({
    coarse: { start: display.start, end: display.end },
    forecasts,
    beach: entry.beach,
    tideSamples,
    daylight: { sunrise: daylight.sunrise.toISOString(), sunset: daylight.sunset.toISOString() },
    verdictAt: (forecast) => {
      const evaluation = evaluationById.get(forecast.id);
      if (!evaluation) return "no";
      return isFairOrBetterRow(evaluation) ? "go" : "no";
    },
  });
  display.drivers = refined?.drivers.filter((driver) =>
    Math.abs(Date.parse(driver.at) - Date.parse(display[driver.edge])) <= DRIVER_EDGE_MS) ?? [];
  const decision = decisionForWindow(profile, entry, source, display, timezone, now);
  if (decision.verdict === "no") return { skip: "fair_decision_no" };
  return {
    candidate: {
      pool: entry,
      window: display,
      physicalScore: source.score,
      personalFit: 0,
      // The candidate type names its verdict "go"; the push is still a fair push (call_kind "fair").
      verdict: "go",
      decisionId: decision.decisionId,
      sessionDecision: decision,
      sourceForecast: source.forecast,
      timezone: resolveBeachTimezone(entry.beach.timezone || timezone),
      servingForecasts: serving,
      tideSamples,
      dayForecasts: forecasts,
      daylight: { sunrise: daylight.sunrise.toISOString(), sunset: daylight.sunset.toISOString() },
    },
    facts: rowFacts.facts,
  };
}

const DAILY_FAIR_TITLE_ID = /^f\d{2}$/;

/**
 * The fair-day push for a day with no go pick, or null to stay silent. Each failed check is counted;
 * a window that fails the cron rows or is held gives way to the next one.
 */
async function buildFairCall(args: {
  profile: DailyCallProfile;
  pool: PoolBeach[];
  timezone: string;
  alertDate: string;
  now: Date;
  day: WeekScoutDayResponse;
  dayPick: WeekScoutWindowResponse | null;
  summary: DailyCallRunSummary;
  deps: DailyCallDeps & DailyCallRankingDeps;
}): Promise<Record<string, unknown> | null> {
  const { profile, pool, timezone, alertDate, now, day, dayPick, summary, deps } = args;
  // A fair day is a day with no go window: an open go window anywhere in the pool keeps the day silent.
  if (hasOpenGoWindow(day, pool, now)) {
    increment(summary, "fair_go_window_open");
    return null;
  }
  const candidates = fairCandidates(day, dayPick, pool, profile.homeBeachId, now);
  if (candidates.length === 0 || !deps.loadRecentCalls) return null;
  // A failed read costs the fair push only: the day stays silent, as it was before the fair push.
  const failed = (step: string, error: unknown): void => {
    console.warn(`[daily-call] Fair ${step} failed for ${profile.id}:`, error instanceof Error ? error.message : error);
    increment(summary, "fair_failed");
  };
  let history: DailyCallHistoryEntry[];
  try {
    // The history read is cheap next to the forecast reads, so the weekly limit goes first.
    history = await deps.loadRecentCalls(profile.id, new Date(now.getTime() - HISTORY_WINDOW_MS));
  } catch (error) {
    failed("history read", error);
    return null;
  }
  const weekStartMs = now.getTime() - FAIR_WEEKLY_WINDOW_MS;
  const fairThisWeek = history.filter((entry) => entry.callKind === "fair" && Date.parse(entry.createdAt) >= weekStartMs);
  if (fairThisWeek.length >= FAIR_WEEKLY_LIMIT) {
    increment(summary, "fair_weekly_limit");
    return null;
  }
  let held: Awaited<ReturnType<DailyCallDeps["resolveHeldBeaches"]>>;
  try {
    held = await deps.resolveHeldBeaches({
      candidates: candidates.map(({ window }, index) => ({
        candidateId: `daily-call-fair:${index}`,
        beachId: window.beachId,
        startsAt: window.displayWindowStart,
        endsAt: window.displayWindowEnd,
      })),
      profileExperience: ratingExperience(profile.experienceLevel, profile.boardClasses !== undefined),
      asOf: now,
    });
  } catch (error) {
    failed("hold read", error);
    return null;
  }
  for (const [index, { pool: entry, window }] of candidates.entries()) {
    if (held.get(`daily-call-fair:${index}`)) {
      increment(summary, "fair_held");
      continue;
    }
    let fair: Awaited<ReturnType<typeof evaluateFairCandidate>>;
    try {
      fair = await evaluateFairCandidate({ profile, pool, timezone, alertDate, now, entry, window }, deps);
    } catch (error) {
      failed("forecast check", error);
      continue;
    }
    if ("skip" in fair) {
      increment(summary, fair.skip);
      continue;
    }
    // A window with no fair body gives way to the next one (counted fair_no_body in the writer).
    const payload = await writeFairPayload({ ...args, fair, history });
    if (payload) return payload;
  }
  return null;
}

async function writeFairPayload(args: {
  profile: DailyCallProfile;
  timezone: string;
  alertDate: string;
  now: Date;
  summary: DailyCallRunSummary;
  deps: DailyCallDeps & DailyCallRankingDeps;
  fair: FairCall;
  history: DailyCallHistoryEntry[];
}): Promise<Record<string, unknown> | null> {
  const { profile, timezone, alertDate, now, summary, deps, fair, history } = args;
  const { candidate } = fair;
  const beach = candidate.pool.beach;
  const windowTimezone = candidate.timezone;
  const vars = {
    beach: notificationBeachName(beach),
    window: formatWindowLabel(candidate.window.start, candidate.window.end, windowTimezone),
  };
  const title = deps.selectTitle({
    pool: "daily_fair",
    tags: fairTitleTags({
      sourceForecast: candidate.sourceForecast,
      window: candidate.window,
      timezone: windowTimezone,
      isHomeBeach: beach.id === profile.homeBeachId,
      facts: fair.facts,
    }),
    userId: profile.id,
    eventKey: alertDate,
    recentTitleIds: history.flatMap((entry) => entry.titleId && entry.titleId !== "fallback" ? [entry.titleId] : []),
    recentFilmCount: 0,
    vars,
  });
  // A go title says go; a fair push sends a fair title or the short {beach} {window} form, never one of those.
  if (!DAILY_FAIR_TITLE_ID.test(title.id) && title.id !== "fallback") {
    increment(summary, "fair_no_body");
    return null;
  }
  const [alertSentences, stationTideTurns] = await Promise.all([
    readAlertSentences(candidate, windowTimezone, now, deps, summary),
    readStationTurns(candidate, windowTimezone, now, deps, summary),
  ]);
  const bodyInput: DailyCallFairBodyInput = {
    sourceForecast: candidate.sourceForecast,
    servingForecasts: candidate.servingForecasts ?? null,
    dayForecasts: candidate.dayForecasts ?? null,
    daylight: candidate.daylight ?? null,
    tideSamples: candidate.tideSamples ?? null,
    stationTideTurns,
    beach,
    window: candidate.window,
    timezone: windowTimezone,
    comparison: null,
    boardClass: null,
    hazardSentence: alertSentences,
    titleId: title.id,
    facts: fair.facts,
    recentFairParts: history.flatMap((entry) => entry.fairParts),
    seed: `${profile.id}:${alertDate}`,
  };
  let written: ReturnType<typeof writeDailyCallFairBody>;
  try {
    written = (deps.writeFairBody ?? writeDailyCallFairBody)(bodyInput);
  } catch (error) {
    // The writer is pure; a fault in it costs this push, never a go body in its place.
    console.warn(`[daily-call] Fair body writer failed for ${beach.id}:`, error);
    written = null;
  }
  if (!written) {
    increment(summary, "fair_no_body");
    return null;
  }
  return buildPayload({
    candidate,
    options: [],
    profile,
    timezone,
    alertDate,
    title,
    vars,
    comparison: null,
    swellEventKey: null,
    bodyV2: written.body,
    callKind: "fair",
    fairParts: written.parts,
  });
}

const IN_FILTER_CHUNK = 100;
const PROFILE_PAGE_SIZE = 1000;

async function selectInChunks<Row>(
  ids: readonly string[],
  query: (ids: string[]) => PromiseLike<{ data: Row[] | null; error: { message: string } | null }>,
): Promise<{ data: Row[]; error: { message: string } | null }> {
  const results = await Promise.all(chunk(ids, IN_FILTER_CHUNK).map((ids) => query(ids)));
  const failed = results.find((result) => result.error);
  if (failed) return { data: [], error: failed.error };
  return { data: results.flatMap((result) => result.data ?? []), error: null };
}

async function loadProfiles(
  supabase: SupabaseClient<Database>,
  userIds?: readonly string[],
): Promise<DailyCallProfile[]> {
  // PostgREST returns at most 1,000 rows, so read every page or later signups never get a call.
  // Keyset pages by id: an offset page shifts when a profile is added or deleted mid-read,
  // which repeats or skips a user.
  type ProfileRow = Pick<Database["public"]["Tables"]["profiles"]["Row"],
    "id" | "home_beach_id" | "timezone" | "daily_call_time" | "notif_push_enabled" | "notif_forecast_alerts"
    | "experience_level" | "max_drive_minutes" | "preferred_session_time">;
  const rows: ProfileRow[] = [];
  for (let lastId: string | null = null; ;) {
    const base = supabase
      .from("profiles")
      .select("id, home_beach_id, timezone, daily_call_time, notif_push_enabled, notif_forecast_alerts, experience_level, max_drive_minutes, preferred_session_time")
      .is("deleted_at", null);
    const filtered = userIds ? base.in("id", userIds) : base;
    const { data, error } = await (lastId === null ? filtered : filtered.gt("id", lastId))
      .order("id")
      .limit(PROFILE_PAGE_SIZE);
    if (error) throw new Error(`Failed to load daily-call profiles: ${error.message}`);
    const page: ProfileRow[] = data ?? [];
    rows.push(...page);
    if (page.length < PROFILE_PAGE_SIZE) break;
    lastId = page[page.length - 1].id;
  }
  const loadedUserIds = rows.map((row) => row.id);
  const homeBeachIds = [...new Set(rows.flatMap((row) => row.home_beach_id ? [row.home_beach_id] : []))];
  // One `.in()` over every profile id made a ~25 KB request that the Supabase edge rejected (400 Bad Request) once
  // profiles passed ~635 on 2026-11-18; chunk so the run scales with signups.
  const [locationsResult, beachesResult] = await Promise.all([
    selectInChunks(loadedUserIds, (ids) => supabase
      .from("user_location_snapshots")
      .select("user_id, lat, lon, timezone, captured_at")
      .in("user_id", ids)),
    selectInChunks(homeBeachIds, (ids) => supabase.from("beaches").select("*").in("id", ids)),
  ]);
  if (locationsResult.error) {
    throw new Error(`Failed to load daily-call locations: ${locationsResult.error.message}`);
  }
  if (beachesResult.error) {
    throw new Error(`Failed to load daily-call home beaches: ${beachesResult.error.message}`);
  }
  const locations = new Map((locationsResult.data ?? []).map((row) => [row.user_id, row]));
  const beaches = new Map(((beachesResult.data ?? []) as Beach[]).map((beach) => [beach.id, beach]));
  const goCheckIds = new Set(loadedUserIds.filter(isSkillAwareGoChecksOn));
  const boards = goCheckIds.size > 0 ? await fetchSizeClassesByUser(supabase, [...goCheckIds]) : null;
  return rows.map((row) => ({
    id: row.id,
    homeBeachId: row.home_beach_id,
    timezone: row.timezone,
    dailyCallTime: row.daily_call_time,
    notifPushEnabled: row.notif_push_enabled,
    notifForecastAlerts: row.notif_forecast_alerts,
    experienceLevel: row.experience_level,
    maxDriveMinutes: row.max_drive_minutes,
    preferredSessionTime: parseSessionTime(row.preferred_session_time),
    location: locations.get(row.id) ?? null,
    homeBeach: row.home_beach_id ? beaches.get(row.home_beach_id) ?? null : null,
    ...(boards && goCheckIds.has(row.id) ? { boardClasses: boards.get(row.id) ?? [] } : {}),
  }));
}

export { loadProfiles as loadDailyCallProfiles };

/**
 * The board Beach Detail picks for this row (recommendBoard, as the scored forecast route), named only
 * when the row's size sits in that board's ideal band, the rule first-sighting's board line uses.
 */
function goodSizeBoardClass(
  boards: readonly PersonalBoard[],
  forecast: EnhancedForecastEntity,
  beach: Beach,
  experienceLevel: string | null,
): BoardClass | null {
  const pick = recommendBoard(boards, forecast, beach, experienceLevel);
  if (!pick) return null;
  const fit = swellFitFor({
    faceHeightFt: numberValue(forecast.wave_height),
    skillLevel: resolveNativeSkillLevel(experienceLevel, "intermediate"),
    boardClasses: [pick.boardClass],
  });
  return fit.status === "in_range" ? pick.boardClass : null;
}

/**
 * The board sentence's class, only when the source row and the row serving the window's start both
 * pick the same class in its ideal band; Beach Detail opens on the window's start, so the two must agree.
 */
function windowBoardClass(
  boards: readonly PersonalBoard[],
  details: EvaluatedCandidate,
  beach: Beach,
  experienceLevel: string | null,
): BoardClass | null {
  // The serving rows start at the send time once the window is open, so read the day's rows.
  const startMs = Date.parse(details.window.start);
  const startRow = [...(details.dayForecasts ?? [])]
    .sort((left, right) => Date.parse(left.forecast_at) - Date.parse(right.forecast_at))
    .filter((row) => Date.parse(row.forecast_at) <= startMs)
    .pop();
  if (!startRow) return null;
  const sourceClass = goodSizeBoardClass(boards, details.sourceForecast, beach, experienceLevel);
  if (!sourceClass) return null;
  return goodSizeBoardClass(boards, startRow, beach, experienceLevel) === sourceClass ? sourceClass : null;
}

/** The Daily Call hazard read's own budget: a push does not wait longer than this for NWS. */
export const DAILY_CALL_HAZARD_BUDGET_MS = 3_000;

/** Five read budgets: concurrent workers still share a read, but rows stay close to the ranking read (4-5 s per user). */
export const BEACH_DAY_ROWS_MAX_AGE_MS = 15_000;

/**
 * The station turns the tide-station route serves, from the database only: the same station pick
 * (getTideMetaData) and the same stored or harmonic table getStationSeries serves first. A NOAA read
 * is never made; without a covering stored table the push has no turn time.
 */
async function readStationTideTurns(
  beachId: string,
  timezone: string,
  nowMs: number,
  byStation: Map<string, Promise<Array<{ at: string; type: "high" | "low" }> | null>>,
): Promise<Array<{ at: string; type: "high" | "low" }> | null> {
  // Loaded at call time, as loadHazard is, so the runner does not load the page tide stack at import.
  const [{ getTideMetaData }, { getNoaaTideStationBySourceId }, { getStoredStationExtremes }] = await Promise.all([
    import("@/lib/seo/tide-meta-data"),
    import("@/lib/tide-stations/queries"),
    import("@/lib/tide-stations/predictions"),
  ]);
  const stationId = (await getTideMetaData(beachId, timezone)).stationId;
  // The route's rule: model tides ("cached_…") have no station table.
  if (!stationId || stationId.startsWith("cached_")) return null;
  let turns = byStation.get(stationId);
  if (!turns) {
    turns = cacheRead(byStation, stationId, withinReadBudget((async () => {
      const station = await getNoaaTideStationBySourceId(stationId);
      if (!station) return null;
      const extremes = await getStoredStationExtremes(station, nowMs);
      return extremes?.map((extreme) => ({ at: extreme.ts, type: extreme.type })) ?? null;
    })()));
  }
  return turns;
}

/**
 * Caches the budgeted read, so a read over budget fails later callers at once instead of costing each
 * a new budget. Each caller still sees the rejection; the side branch only keeps it from going unhandled.
 */
function cacheRead<T>(cache: Map<string, Promise<T>>, key: string, read: Promise<T>): Promise<T> {
  read.catch(() => undefined);
  cache.set(key, read);
  return read;
}

/** One station-table read per beach and per station for the run, each within the read budget. */
export function createDailyCallStationTideLoader(): NonNullable<DailyCallDeps["loadStationTideTurns"]> {
  const byBeach = new Map<string, Promise<Array<{ at: string; type: "high" | "low" }> | null>>();
  const byStation = new Map<string, Promise<Array<{ at: string; type: "high" | "low" }> | null>>();
  return ({ beachId, timezone, now }) => byBeach.get(beachId)
    ?? cacheRead(byBeach, beachId, withinReadBudget(readStationTideTurns(beachId, timezone, now.getTime(), byStation)));
}

class ReadBudgetError extends Error {}

/** Rejects when the hazard budget runs out first; the abandoned read is left to settle on its own. */
export function withinReadBudget<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new ReadBudgetError(`read over ${DAILY_CALL_HAZARD_BUDGET_MS} ms`)),
      DAILY_CALL_HAZARD_BUDGET_MS,
    );
  });
  return Promise.race([read, budget]).finally(() => clearTimeout(timer));
}

type NwsZoneRead = { state: "pending" | "ok" | "failed"; error?: unknown; overBudget: boolean };

/**
 * The Daily Call's NWS reader for one run: no retry and the hazard budget per read. A hard error fails the
 * zone for the run; a timeout fails later reads at once only while the first read is still pending.
 * The swell runner keeps its own retrying reader.
 */
export function createDailyCallNwsLoader(
  load: typeof loadNwsSwellAdvisories = loadNwsSwellAdvisories,
): typeof loadNwsSwellAdvisories {
  const zones = new Map<string, NwsZoneRead>();
  return async (input) => {
    const zone = input.zone?.trim().toUpperCase() ?? "";
    const known = zones.get(zone);
    if (known?.state === "failed") throw known.error;
    if (known?.state === "pending" && known.overBudget) {
      throw new ReadBudgetError(`read over ${DAILY_CALL_HAZARD_BUDGET_MS} ms`);
    }
    const entry: NwsZoneRead = known ?? { state: "pending", overBudget: false };
    const markFailed = (error: unknown): void => {
      entry.state = "failed";
      entry.error = error;
    };
    // The real loader joins the in-flight read and answers later reads from its cache.
    const read = load(input);
    if (!known) {
      zones.set(zone, entry);
      read.then(() => { entry.state = "ok"; }, markFailed);
    } else if (known.state === "ok") {
      read.catch(markFailed);
    }
    try {
      return await withinReadBudget(read);
    } catch (error) {
      if (error instanceof ReadBudgetError) entry.overBudget = true;
      throw error;
    }
  };
}

/** Reads a surfer's Daily Call payloads: the title history (go path) and the fair-day history (fair path). */
export function createDailyCallHistoryLoader(
  supabase: SupabaseClient<Database>,
): (userId: string, since: Date) => Promise<DailyCallHistoryEntry[]> {
  // No cache: one profile makes one history read (the fair path or the go path, never both), so a
  // run-wide cache would only hold every surfer's 30 days of payloads until the run ends.
  return async (userId, since) => {
    const { data, error } = await supabase
      .from("notification_events")
      .select("payload, created_at")
      .eq("recipient_user_id", userId)
      .eq("type", "daily_call")
      .gte("created_at", since.toISOString());
    if (error) throw new Error(`Failed to load daily-call title history: ${error.message}`);
    return (data ?? []).flatMap(({ payload, created_at: createdAt }): DailyCallHistoryEntry[] => {
      if (!payload || Array.isArray(payload) || typeof payload !== "object") return [];
      const value = payload as Record<string, unknown>;
      const fairParts = Array.isArray(value.fair_parts)
        ? value.fair_parts.filter((part): part is string => typeof part === "string")
        : [];
      return [{
        titleId: typeof value.title_id === "string" ? value.title_id : null,
        createdAt,
        callKind: value.call_kind === "fair" ? "fair" : "go",
        fairParts,
      }];
    }).sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
  };
}

interface SlotTimezoneProfile {
  location: (LocationSnapshot & { timezone?: string | null }) | null;
  timezone: string | null;
  homeBeach: { lat: number | null; lon: number | null; timezone?: string | null } | null;
}

/**
 * The Daily Call's clock zone. A trusted fix sets the clock too: a surfer in Philadelphia gets a 6 AM
 * call at 6 AM Eastern, not 6 AM at their Pacific home. Then the profile's zone, then the home beach's.
 */
function resolveDailyCallTimezone(profile: SlotTimezoneProfile): string {
  return resolveBeachTimezone(profile.location?.timezone ?? profile.timezone ?? profile.homeBeach?.timezone);
}

/**
 * The one-surf-push-a-day slot date for a send at `now`, as the Daily Call dates it: the fix counts
 * only when the Daily Call would trust it (DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS).
 */
export function dailyCallSlotDate(now: Date, profile: SlotTimezoneProfile): string {
  const { source } = resolveLocationAnchor(profile.location, now, profile.homeBeach, DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS);
  return getLocalDateString(now, resolveDailyCallTimezone({ ...profile, location: source === "location" ? profile.location : null }));
}

/** The reads behind a v2 body, one set per run; the Daily Call and the weekend push share them. */
export type DailyCallBodyV2Deps =
  Pick<DailyCallDeps, "loadHazard" | "loadBoardsForPicks" | "loadStationTideTurns"> & Pick<DailyCallRankingDeps, "loadBeachDay">;

export function createDailyCallBodyV2Deps(
  supabase: SupabaseClient<Database>,
  tideCache: TideCache = new TideCache(),
): Required<DailyCallBodyV2Deps> {
  // One NWS reader per run, so a zone outage costs one push its hazard sentence, not every push.
  const runNwsLoader = createDailyCallNwsLoader();
  // Users who share a beach share its forecast read for a short time. The age limit counts from the
  // start of the read, so it also drops a stalled read. A failed read leaves the map at once.
  const beachDayRows = new Map<string, { startedAt: number; rows: Promise<EnhancedForecastEntity[]> }>();
  const readBeachDayRows = (beachId: string, key: string, forecastStart: string, end: string): Promise<EnhancedForecastEntity[]> => {
    const cached = beachDayRows.get(key);
    if (cached && Date.now() - cached.startedAt <= BEACH_DAY_ROWS_MAX_AGE_MS) return cached.rows;
    const startedAt = Date.now();
    const rows = (async (): Promise<EnhancedForecastEntity[]> => {
      const { data, error } = await supabase
        .from("enhanced_forecasts")
        .select("*")
        .eq("beach_id", beachId)
        .gte("forecast_at", forecastStart)
        .lt("forecast_at", end)
        .order("forecast_at", { ascending: true });
      if (error) throw new Error(`Failed to load daily-call forecasts: ${error.message}`);
      return (data ?? []) as EnhancedForecastEntity[];
    })();
    beachDayRows.set(key, { startedAt, rows });
    rows.catch(() => {
      if (beachDayRows.get(key)?.rows === rows) beachDayRows.delete(key);
    });
    return rows;
  };
  return {
    loadBeachDay: async ({ beach, timezone, localDate }) => {
      const { start, end, forecastStart } = beachDayRange(beach, localDate, timezone);
      // Each caller gets its own copy, as it did with its own read, so no caller sees another's edits.
      const rows = structuredClone(
        await readBeachDayRows(beach.id, `${beach.id}|${localDate}|${timezone}`, forecastStart, end),
      );
      const startMs = Date.parse(start);
      const endMs = Date.parse(end);
      const tideSamples = await loadTideSamples(supabase, tideCache, beach.id, start, end);
      const served = rows
        .filter((row) => rowServesDay(row, startMs, endMs));
      return {
        forecasts: bridgeDailyCallRows(
          served, beach, resolveBeachTimezone(beach.timezone || timezone), tideSamples, { startMs, endMs },
        ),
        tideSamples,
      };
    },
    loadHazard: async ({ beachId, timezone, now, span }) => {
      // Loaded at call time: the swell runner imports this module, so a static import would be a cycle.
      const swellRunner = await import("@/lib/cron/swell-alert-runner");
      return swellRunner.loadFirstSightingHazard(supabase, beachId, timezone, now, span, runNwsLoader);
    },
    loadBoardsForPicks: async (userId) => (await fetchUserBoardContext(supabase, userId)).boardsForPicks,
    loadStationTideTurns: createDailyCallStationTideLoader(),
  };
}

function defaultDeps(
  supabase: SupabaseClient<Database>,
): DailyCallDeps & DailyCallRankingDeps {
  const tideCache = new TideCache();
  const bodyV2Deps = createDailyCallBodyV2Deps(supabase, tideCache);
  const loadRecentCalls = createDailyCallHistoryLoader(supabase);
  return {
    isEnabled: isDailyCallEnabled,
    isUserAllowed: isDailyCallUserAllowed,
    loadProfiles,
    resolveTimezone: resolveDailyCallTimezone,
    getSunrise: (profile, now) => {
      const lat = profile.location?.lat ?? profile.homeBeach?.lat;
      const lon = profile.location?.lon ?? profile.homeBeach?.lon;
      return lat == null || lon == null ? null : getDaylightWindow(lat, lon, now).sunrise;
    },
    loadPool: loadUserPool,
    rankDay: rankDayWithWeekScout,
    usesSharedRanking: (userId) => isSharedCallRankingEnabled() && isSharedCallRankingUserAllowed(userId),
    loadBeachDay: bodyV2Deps.loadBeachDay,
    buildCandidates: (args) => buildCandidates(supabase, tideCache, args),
    resolveHeldBeaches: resolveHeldPushBeaches,
    alreadySentToday: async (userId, alertDate) => {
      const { data, error } = await supabase
        .from("notification_events")
        .select("id")
        .eq("recipient_user_id", userId)
        .eq("type", "daily_call")
        .eq("dedupe_key", `daily_call:${userId}:${alertDate}`)
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(`Failed to check daily-call dedupe: ${error.message}`);
      return data !== null;
    },
    loadSwellEventKey: async (userId, alertDate) => {
      const { data, error } = await supabase
        .from("swell_event_alerts")
        .select("event_key")
        .eq("user_id", userId)
        .eq("peak_date", alertDate)
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(`Failed to load daily-call swell event: ${error.message}`);
      return data?.event_key ?? null;
    },
    loadRecentTitleIds: async (userId, since) =>
      (await loadRecentCalls(userId, since)).flatMap(({ titleId }) => titleId === null ? [] : [titleId]),
    loadRecentCalls,
    selectTitle,
    enqueue: enqueueNotification,
    isBodyV2Enabled: isDailyCallBodyV2Enabled,
    isFairDayEnabled: isDailyCallFairDayEnabled,
    isBestGoWindowEnabled: isDailyCallBestGoWindowEnabled,
    isHomeFirstEnabled: isDailyCallHomeFirstEnabled,
    loadHazard: bodyV2Deps.loadHazard,
    loadWaterAdvisory: ({ beach, now }) => loadWaterAdvisory(supabase, beach, now),
    loadBoardsForPicks: bodyV2Deps.loadBoardsForPicks,
    loadStationTideTurns: bodyV2Deps.loadStationTideTurns,
  };
}

/** The NWS hazard for the window within the read budget; a failed read costs only the hazard sentence. */
function readHazard(
  candidate: PayloadCandidate,
  windowTimezone: string,
  now: Date,
  deps: Pick<DailyCallDeps, "loadHazard">,
  summary: Pick<DailyCallRunSummary, "skippedCounts">,
): Promise<FirstSightingHazard | null> {
  return withinReadBudget(Promise.resolve(deps.loadHazard?.({
    beachId: candidate.pool.beach.id,
    timezone: windowTimezone,
    now,
    span: { startsAt: candidate.window.start, endsAt: candidate.window.end },
  }) ?? null)).catch((error: unknown): FirstSightingHazard | null => {
    increment(summary, "hazard_load_failed");
    console.warn(`[daily-call] Hazard read failed for ${candidate.pool.beach.id}:`, error);
    return null;
  });
}

/** The winner's hazard and water advisory sentences, or null when neither is in effect. */
async function readAlertSentences(
  candidate: PayloadCandidate,
  windowTimezone: string,
  now: Date,
  deps: Pick<DailyCallDeps, "loadHazard" | "loadWaterAdvisory">,
  summary: Pick<DailyCallRunSummary, "skippedCounts">,
): Promise<string | null> {
  const beach = candidate.pool.beach;
  const [hazard, advisory] = await Promise.all([
    readHazard(candidate, windowTimezone, now, deps, summary),
    withinReadBudget(Promise.resolve(deps.loadWaterAdvisory?.({ beach, now }) ?? null)).catch((error: unknown): null => {
      increment(summary, "water_advisory_load_failed");
      console.warn(`[daily-call] Water advisory read failed for ${beach.id}:`, error);
      return null;
    }),
  ]);
  return [hazard && HAZARD_SENTENCES[hazard], advisory && WATER_ADVISORY_SENTENCES[advisory]].filter(Boolean).join(" ") || null;
}

/** The station table's turns within the read budget; a failed read costs only the turn time. */
function readStationTurns(
  candidate: PayloadCandidate,
  windowTimezone: string,
  now: Date,
  deps: Pick<DailyCallDeps, "loadStationTideTurns">,
  summary: Pick<DailyCallRunSummary, "skippedCounts">,
): Promise<Array<{ at: string; type: "high" | "low" }> | null> {
  return withinReadBudget(Promise.resolve(deps.loadStationTideTurns?.({
    beachId: candidate.pool.beach.id, timezone: windowTimezone, now,
  }) ?? null)).catch((error: unknown): null => {
    increment(summary, "tide_turns_load_failed");
    console.warn(`[daily-call] Station tide read failed for ${candidate.pool.beach.id}:`, error);
    return null;
  });
}

/**
 * The v2 body for the winner, or null for the template. A failed hazard or board read only
 * costs its sentence, and a tide sentence with no tide data is left out; each is counted in the run summary.
 */
export async function writeBodyV2(args: {
  winner: DailyCallCandidate;
  profile: Pick<DailyCallProfile, "id" | "experienceLevel">;
  windowTimezone: string;
  comparison: string | null;
  smallHome?: DailyCallBodyInput["smallHome"];
  now: Date;
  deps: Pick<DailyCallDeps, "loadHazard" | "loadWaterAdvisory" | "loadBoardsForPicks" | "loadStationTideTurns">;
  summary: Pick<DailyCallRunSummary, "skippedCounts">;
}): Promise<{ body: string; namesSmallHome: boolean } | null> {
  const { winner, profile, windowTimezone, deps, summary } = args;
  const details = candidateDetails(winner);
  if (!details) return null;
  const bodyInput: DailyCallBodyInput = {
    sourceForecast: details.sourceForecast,
    servingForecasts: details.servingForecasts ?? null,
    dayForecasts: details.dayForecasts ?? null,
    daylight: details.daylight ?? null,
    tideSamples: details.tideSamples ?? null,
    stationTideTurns: null,
    beach: winner.pool.beach,
    window: winner.window,
    timezone: windowTimezone,
    comparison: args.comparison,
    smallHome: args.smallHome ?? null,
    boardClass: null,
    hazardSentence: null,
  };
  // A source row the body cannot describe sends the template, so no read is spent on it.
  if (!writeDailyCallBody(bodyInput)) return null;
  // The reads run at once; each failure costs only its own sentence or turn time.
  const [alertSentences, boards, stationTideTurns] = await Promise.all([
    readAlertSentences(winner, windowTimezone, args.now, deps, summary),
    withinReadBudget(Promise.resolve(deps.loadBoardsForPicks?.(profile.id) ?? [])).catch((error: unknown): PersonalBoard[] => {
      increment(summary, "board_load_failed");
      console.warn(`[daily-call] Board read failed for ${profile.id}:`, error);
      return [];
    }),
    readStationTurns(winner, windowTimezone, args.now, deps, summary),
  ]);
  const written = writeDailyCallBody({
    ...bodyInput,
    stationTideTurns,
    boardClass: windowBoardClass(boards, details, winner.pool.beach, profile.experienceLevel),
    hazardSentence: alertSentences,
  });
  if (!written) return null;
  if (written.tideMissing) increment(summary, "tide_copy_missing");
  return { body: written.body, namesSmallHome: written.namesSmallHome };
}

export async function runDailyCallCron(args: {
  now: Date;
  supabase?: SupabaseClient<Database>;
  deps?: Partial<DailyCallDeps & DailyCallRankingDeps>;
  /** Epoch ms when the route started; the wrapper spends time before the runner. */
  startedAt?: number;
}): Promise<DailyCallRunSummary> {
  const startedAt = args.startedAt ?? Date.now();
  const takeDeadline = startedAt + DAILY_CALL_START_BUDGET_MS;
  const drainDeadline = startedAt + DAILY_CALL_DRAIN_BUDGET_MS;
  const supabase = args.supabase ?? createSupabaseServiceRoleClient();
  const deps = { ...defaultDeps(supabase), ...args.deps };
  const summary: DailyCallRunSummary = {
    evaluated: 0,
    unreached: 0,
    sent: 0,
    silent: 0,
    skippedCounts: skippedCounts(),
    errors: 0,
    durationMs: 0,
  };

  if (!deps.isEnabled()) {
    increment(summary, "disabled");
    summary.durationMs = Date.now() - startedAt;
    return summary;
  }

  const profiles = await deps.loadProfiles(supabase);
  // Both flags, read once: with either off the run sends exactly what it sent before the fair push.
  const fairDayOn = deps.isFairDayEnabled?.() === true && deps.isBodyV2Enabled?.() === true;
  const bestGoWindowOn = deps.isBestGoWindowEnabled?.() === true;
  const homeFirstOn = deps.isHomeFirstEnabled?.() === true && deps.isBodyV2Enabled?.() === true;
  function countEnqueue(result: EnqueueResult, userId: string, sentKey?: string): void {
    if (result.enqueued) {
      summary.sent += 1;
      if (sentKey) increment(summary, sentKey);
    } else if (result.reason === "duplicate") {
      increment(summary, "already_sent_today");
    } else if (result.reason === "recipient_missing") {
      increment(summary, "recipient_missing");
    } else {
      increment(summary, "enqueue_failed");
      summary.errors += 1;
      console.error("[daily-call] enqueue failed", { userId, reason: result.reason, message: result.message });
    }
  }
  // Set when the run returns; an abandoned worker must not send a late call if the instance resumes later.
  let stopped = false;
  async function processProfile(loadedProfile: DailyCallProfile): Promise<void> {
    try {
      const { anchor, source } = resolveLocationAnchor(
        loadedProfile.location,
        args.now,
        loadedProfile.homeBeach,
        DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS,
      );
      const profile = { ...loadedProfile, location: source === "location" ? loadedProfile.location : null, anchorSource: source, anchor };
      if (profile.notifPushEnabled !== true || profile.notifForecastAlerts !== true) {
        increment(summary, "disabled");
        return;
      }
      if (!deps.isUserAllowed(profile.id)) {
        increment(summary, "allowlist");
        return;
      }

      const timezone = deps.resolveTimezone(profile);
      if (!isSendHour({
        now: args.now,
        pref: parseDailyCallTime(profile.dailyCallTime),
        timezone,
        sunrise: deps.getSunrise(profile, args.now),
      })) {
        increment(summary, "not_send_hour");
        return;
      }
      const alertDate = getLocalDateString(args.now, timezone);
      // Home-beach picks are for a place the surfer is not; say nothing rather than send them.
      if (source === "home" && isAwayFromHome(loadedProfile.location, args.now, profile.homeBeach)) {
        increment(summary, "away_from_home");
        summary.silent += 1;
        return;
      }
      if (await deps.alreadySentToday(profile.id, alertDate)) {
        increment(summary, "already_sent_today");
        return;
      }
      // The same skill-first cap as Home's Week Scout, so the two choose from one list.
      const { pool } = capNearbyPool(await deps.loadPool({
        supabase,
        userId: profile.id,
        homeBeachId: profile.homeBeachId,
        location: anchor,
        maxDriveMinutes: profile.maxDriveMinutes,
      }), { experienceLevel: profile.experienceLevel });
      if (pool.length === 0) {
        increment(summary, "no_pool");
        summary.silent += 1;
        return;
      }
      let winner: DailyCallCandidate;
      let options: DailyCallCandidate[];
      let home: DailyCallCandidate | null;
      let bestGoWindowSent = false;
      let homeFirst: HomeFirst | null = null;
      const sharedRanking = deps.usesSharedRanking(profile.id);
      if (sharedRanking) {
        const shared = await buildSharedCall({ profile, pool, timezone, alertDate, now: args.now }, deps, {
          bestGoWindow: bestGoWindowOn,
          homeFirst: homeFirstOn && !isAwayFromHome(loadedProfile.location, args.now, profile.homeBeach),
        });
        for (const reason of shared.heldReasons ?? []) increment(summary, `held_${reason}`);
        if ("skip" in shared && shared.fairDay && fairDayOn) {
          const fairPayload = await buildFairCall({ profile, pool, timezone, alertDate, now: args.now, day: shared.fairDay, dayPick: shared.fairPick ?? null, summary, deps });
          if (fairPayload) {
            if (stopped) return;
            const result = await deps.enqueue({
              type: "daily_call",
              recipientUserId: profile.id,
              dedupeKey: `daily_call:${profile.id}:${alertDate}`,
              payload: fairPayload,
            }, supabase);
            countEnqueue(result, profile.id, "fair_sent");
            return;
          }
        }
        if ("skip" in shared) {
          increment(summary, shared.skip);
          summary.silent += 1;
          if (shared.mismatch) {
            const records = summary.rankingVerdictMismatches ?? [];
            if (records.length < RANKING_VERDICT_MISMATCH_RECORD_CAP) records.push(shared.mismatch);
            summary.rankingVerdictMismatches = records;
          }
          return;
        }
        ({ winner, options, home } = shared);
        bestGoWindowSent = shared.bestGoWindow;
        homeFirst = shared.homeFirst ?? null;
        if (shared.homeFirstSkip) increment(summary, `home_first_skipped_${shared.homeFirstSkip}`);
        if (shared.rankedReadFailed) increment(summary, "home_first_ranked_read_failed");
      } else {
        const built = await deps.buildCandidates({
          profile,
          pool,
          timezone,
          alertDate,
          now: args.now,
        });
        if (!built.hadForecasts) {
          increment(summary, "no_forecast");
          summary.silent += 1;
          return;
        }
        // The push never names a beach the app withholds; that includes home in the comparison line.
        const held = await deps.resolveHeldBeaches({
          candidates: built.candidates.map((candidate, index) => ({
            candidateId: `daily-call:${index}`,
            beachId: candidate.pool.beach.id,
            startsAt: candidate.window.start,
            endsAt: candidate.window.end,
          })),
          profileExperience: ratingExperience(profile.experienceLevel, profile.boardClasses !== undefined),
          asOf: args.now,
        });
        const heldReason = (candidate: DailyCallCandidate): string | undefined =>
          held.get(`daily-call:${built.candidates.indexOf(candidate)}`);
        const ranked = rankCandidates(built.candidates, profile.homeBeachId);
        const eligible = ranked.filter((candidate) => {
          const closing = Date.parse(candidate.window.end) - args.now.getTime() < WINDOW_CLOSE_BUFFER_MS;
          if (closing) {
            increment(summary, "window_closing_within_30m");
            return false;
          }
          const reason = heldReason(candidate);
          if (reason) increment(summary, `held_${reason}`);
          return !reason;
        });
        winner = eligible[0];
        if (!winner) {
          // Distinguishes surf the app withholds from a day with nothing surfable.
          if (built.candidates.some((candidate) => heldReason(candidate))) {
            increment(summary, "no_clear_window");
          } else {
            increment(summary, built.candidates.length === 0 && built.noInWindowRowCount > 0
              ? "no_in_window_row" : "no_go_window");
          }
          summary.silent += 1;
          return;
        }
        const seenBeachIds = new Set([winner.pool.beach.id]);
        options = [...eligible].sort((left, right) =>
          relationRank(right, profile.homeBeachId) - relationRank(left, profile.homeBeachId)
          || right.physicalScore - left.physicalScore
          || right.personalFit - left.personalFit
          || Date.parse(left.window.start) - Date.parse(right.window.start)
          || left.pool.beach.id.localeCompare(right.pool.beach.id))
          .filter((candidate) => {
            if (seenBeachIds.has(candidate.pool.beach.id)) return false;
            seenBeachIds.add(candidate.pool.beach.id);
            return true;
          }).slice(0, 2);
        home = built.candidates.find((candidate) =>
          candidate.pool.beach.id === profile.homeBeachId && !heldReason(candidate)) ?? null;
      }
      const swellEventKey = await deps.loadSwellEventKey(profile.id, alertDate);
      const recentTitleIds = await deps.loadRecentTitleIds(
        profile.id,
        new Date(args.now.getTime() - 30 * 24 * HOUR_MS),
      );
      const comparison = buildComparisonLine(winner, home);
      const windowTimezone = resolveBeachTimezone(winner.pool.beach.timezone || timezone);
      const vars = titleVars(winner, profile, windowTimezone, comparison);
      // Every Daily Call body opens with the swell size; without it the body would start on an empty slot.
      if (!vars.swell) {
        increment(summary, "no_swell_copy");
        summary.silent += 1;
        return;
      }
      // A kicker before the home break's name cuts the time off a collapsed push.
      const title = homeFirst?.kind === "home_led" ? {
        id: "home_first", title: shortWindowTitle({ beach: vars.beach, window: vars.window }), body: "", fallback: false,
      } : deps.selectTitle({
        pool: "daily",
        tags: titleTags(winner, profile.homeBeachId, windowTimezone, args.now, swellEventKey),
        userId: profile.id,
        eventKey: alertDate,
        recentTitleIds,
        recentFilmCount: 0,
        vars,
      });
      const written = deps.isBodyV2Enabled?.() === true
        ? await writeBodyV2({
          winner, profile, windowTimezone, comparison, now: args.now, deps, summary,
          smallHome: homeFirst?.kind === "home_small" && profile.homeBeach ? {
            homeName: notificationBeachName(profile.homeBeach),
            heightFt: homeFirst.heightFt,
            beachName: vars.beach,
          } : null,
        })
        : null;
      if (stopped) return;
      // Marked and counted by what the sent text says: a body without the small-home sentence is an ordinary push.
      const sentHomeFirst = homeFirst?.kind === "home_small" && !written?.namesSmallHome ? null : homeFirst;
      const enqueueResult = await deps.enqueue({
        type: "daily_call",
        recipientUserId: profile.id,
        dedupeKey: `daily_call:${profile.id}:${alertDate}`,
        payload: buildPayload({
          candidate: winner,
          options,
          profile,
          timezone,
          alertDate,
          title,
          vars,
          comparison,
          swellEventKey,
          bodyV2: written?.body ?? null,
          homeFirst: sentHomeFirst,
          // Only while the fair push is on, so a later fair push can tell the kinds apart.
          ...(fairDayOn && sharedRanking ? { callKind: "go" as const } : {}),
        }),
      }, supabase);
      countEnqueue(enqueueResult, profile.id, bestGoWindowSent ? "best_go_window_sent" : undefined);
      if (enqueueResult.enqueued && sentHomeFirst) increment(summary, `${sentHomeFirst.kind}_sent`);
    } catch (error) {
      console.error(`[daily-call] Error processing ${loadedProfile.id}:`, error);
      summary.errors += 1;
    }
  }

  let nextIndex = 0;
  let active = 0;
  async function worker(): Promise<void> {
    while (nextIndex < profiles.length && Date.now() < takeDeadline) {
      const index = nextIndex;
      nextIndex += 1;
      active += 1;
      await processProfile(profiles[index]);
      active -= 1;
      summary.evaluated += 1;
    }
  }

  let drainTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all(Array.from({ length: Math.min(DAILY_CALL_CONCURRENCY, profiles.length) }, worker)),
      new Promise<void>((resolve) => {
        drainTimer = setTimeout(resolve, Math.max(0, drainDeadline - Date.now()));
      }),
    ]);
  } finally {
    stopped = true;
    clearTimeout(drainTimer);
  }
  // Profiles still active at the drain deadline count as unreached. They may finish in the background;
  // the next tick's alreadySentToday check and the active-event dedupe index stop a second send.
  // Copy the summary so that late workers cannot change the counts after the run returns.
  const result: DailyCallRunSummary = {
    ...summary,
    skippedCounts: { ...summary.skippedCounts },
    ...(summary.rankingVerdictMismatches ? { rankingVerdictMismatches: [...summary.rankingVerdictMismatches] } : {}),
    // Count only users who would have been ranked; disabled and non-allowlisted profiles miss nothing.
    unreached: profiles.slice(nextIndex).filter((profile) =>
      profile.notifPushEnabled === true && profile.notifForecastAlerts === true && deps.isUserAllowed(profile.id)).length + active,
    durationMs: Date.now() - startedAt,
  };
  if (result.unreached > 0) {
    console.warn("[daily-call] Stopped at the run deadline", { unreached: result.unreached, abandoned: active });
  }
  return result;
}
