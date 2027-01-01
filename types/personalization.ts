import type { DiscoveryStageTimer } from "@/lib/services/discovery/discovery-stage-timer";
import type { RecommendedBoard } from "@/lib/scoring/personal-board";
/**
 * Personalization Types
 * 
 * Type definitions for personalized forecast recommendations.
 * These types wrap forecast data with user-specific scoring, summaries, and reasoning.
 * 
 * @module types/personalization
 */

import type { Beach } from "@/types/database";
import type { ReasonCode } from "@/lib/domains/scoring/reason-sentences";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type { PersonalizedScore } from "@/lib/services/personalized-scoring-service";
import type { SpotProfile } from "@/lib/domains/spot-profile/types";
import type { RecommendationsV2Response } from "@/lib/services/discovery/recommendations-v2";
import type { RecommendationAvailability } from "@/lib/recommendations/major-event-hold/types";
import type { CanonicalSessionDecision } from "@/lib/recommendations/canonical-decision/types";
import type { ScoringDecisionEffect } from "@/lib/domains/scoring/types";
import type { SwellPartition } from "@/lib/domains/conditions/map-forecast";

// ============================================================================
// Time Slot Filter Types
// ============================================================================

/**
 * Time slot filter for constraining discovery recommendations
 *
 * Users can filter surf windows to specific times of day:
 * - 'any': Full daylight hours (6am-9pm)
 * - 'dawn-patrol': Early morning (6am-11am)
 * - 'lunch-session': Lunch session (11am-2pm)
 * - 'afternoon': Afternoon session (2pm-6pm)
 */
export type TimeSlot = 'any' | 'lunch-session' | 'afternoon' | 'dawn-patrol' | 'late-morning';

/**
 * Hour ranges for each time slot
 *
 * startHour and endHour are in 24-hour format (0-23).
 * Used to filter forecast windows to the specified time range.
 */
export const TIME_SLOT_RANGES: Record<TimeSlot, { startHour: number; endHour: number }> = {
  'any': { startHour: 6, endHour: 21 },
  'dawn-patrol': { startHour: 6, endHour: 11 },
  'late-morning': { startHour: 9, endHour: 12 },
  'lunch-session': { startHour: 11, endHour: 14 },
  'afternoon': { startHour: 14, endHour: 18 },
};

export type SurfDiscoveryMode = 'best-window' | 'now';

export interface CandidateRejection {
  gate:
    | 'candidate_pool'
    | 'forecast_rows'
    | 'forecast_alignment'
    | 'past_forecast'
    | 'time_slot'
    | 'score_floor'
    | 'horizon'
    | 'daylight'
    | 'session_duration'
    | 'window_selection'
    | 'water_quality_hold'
    | 'saved_spot_eligibility'
    | 'skill_gate'
    | 'ranking';
  observed?: {
    count?: number;
    score?: number;
    hoursAhead?: number;
    durationHours?: number;
    waveHeightFt?: number;
    status?: string;
    skill?: string;
    forecastAt?: string;
  };
  allowed?: {
    minimumScore?: number;
    maximumHoursAhead?: number;
    maximumDeltaMinutes?: number;
    minimumDurationHours?: number;
    minimumWaveHeightFt?: number;
    maximumWaveHeightFt?: number;
    status?: string;
    skill?: string;
  };
  detail?: string;
}

/**
 * Optimal surf window within a forecast period
 * 
 * Represents a specific time window with the best conditions
 * for surfing based on wave, wind, and tide forecasts.
 */
export interface PersonalizedForecastWindow {
  /** Window start time */
  start: Date;
  /** Window end time (typically 3 hours after start) */
  end: Date;
  /** Tide status during window (e.g., "Rising", "High Slack") */
  tide: string;
  /** Wind conditions (e.g., "10 mph SW") */
  wind: string;
  /** Wave height (e.g., "3-4 ft") */
  waveHeight: string;
  /** Wave period (e.g., "12s") */
  wavePeriod: string;
  /** Source used for the underlying forecast row (e.g., "CDIP", "NOAA_NWS", "NOAA_BUOY", "FALLBACK") */
  dataSource: string;
  /** Confidence score for this window (0-100) */
  confidence: number;
  /** Beach's IANA timezone for consistent time display (e.g., "America/Los_Angeles") */
  timezone: string;
  /** Whether tide-driven boundaries were used for this window (vs hourly fallback) */
  usedTideBoundaries?: boolean;
  /** Composite quality score for this window (0-100) */
  score?: number;
  /** Peak time within the window (highest score moment) */
  peakTime?: Date;
  /**
   * Additive user-facing display band: at most 150 minutes, on 15-minute marks,
   * over before last light. Serialized as ISO strings in API responses.
   */
  displayWindowStart?: Date;
  displayWindowEnd?: Date;
  displayEndReason?: 'tide' | 'wind' | 'light' | 'forecast';
  /**
   * Additive, NOW only: the end of today's best display band, while the request
   * instant is inside it. A best window never carries it. ISO string in API responses.
   */
  currentConditionsEnd?: Date;
  /** Unrounded predicted tide exit for refreshing the current rating, never a display window. */
  tideExitAt?: Date;
  /** Hide the public time if the end is uncertain or NOW is outside the best band. */
  currentConditionsEndStatus?: 'unknown';
  /** Original forecast entity this window was derived from (used for scoring, not serialized) */
  sourceForecast?: EnhancedForecastEntity;
}

/** Condition badge shown on recommendations */
export interface ConditionBadge {
  /** Badge label (e.g., "Glass", "Clean Swell") */
  label: string;
  /** Score contribution (for ranking top badges) */
  contribution: number;
}

/**
 * Complete personalized forecast recommendation
 *
 * Combines beach details, forecast data, personalized scoring,
 * and human-readable explanations for the recommendation.
 *
 * Used by home screen to show users their best surf opportunity.
 */
export interface PersonalizedForecastRecommendation {
  /** Beach with location coordinates (lat/lon from database) */
  beach: Beach;
  /** Optimal time window for surfing */
  window: PersonalizedForecastWindow;
  /** Full forecast data for the window */
  forecast: EnhancedForecastEntity;
  /** Final personalized score (0-100) */
  score: number;
  /** Whether personalization was applied */
  personalized: boolean;
  /** Score breakdown by component */
  breakdown: PersonalizedScore['breakdown'];
  /** Human-readable summary (e.g., "Best conditions at Ocean Beach tomorrow morning") */
  summary: string;
  /** Reasons for recommendation (2-4 personalization factors) */
  reasons: string[];
  /** ISO timestamp when recommendation was generated */
  generated_at: string;
  /** Total number of candidate beaches considered */
  total_beaches_count: number;
  /** Number of beaches with successful forecast retrieval */
  available_beaches_count: number;
  /** Whether some beaches failed to fetch (partial success) */
  partial_success: boolean;
  /** Whether recommendation used stale forecast data (NEW) */
  stale_data_used?: boolean;
  /** Optional warning about data staleness (NEW) */
  data_freshness_warning?: string;
}

/**
 * Options for personalized forecast generation
 */
export interface PersonalizedForecastOptions {
  /** Override home beach ID (optional) */
  homeBeachId?: string;
  /** Maximum beaches to fetch in parallel (default: 3) */
  maxConcurrent?: number;
  /** Timeout per beach forecast fetch in ms (default: 5000) */
  timeout?: number;
  /** Overall batch timeout in ms (default: 8000) */
  overallTimeout?: number;
}

/**
 * Internal type for beach with forecast data
 * Used during scoring phase
 */
export interface BeachForecastCandidate {
  beach: Beach;
  forecasts: EnhancedForecastEntity[];
  bestWindow: PersonalizedForecastWindow | null;
  baseScore: number;
}

export type StrategyTagType = 'biggest_waves' | 'cleanest' | 'sleep_in' | 'low_crowd' | 'skip';

export interface StrategyTag {
  type: StrategyTagType;
  label: string;
  reason: string;
}

export interface EveningTransition {
  active: boolean;
  restOfToday: {
    summary: string;
    conditions: string;
    waveHeight: string;
  };
  tomorrowRegionalCall: string;
}

/**
 * Detailed scoring breakdown for discovery recommendations
 *
 * Provides granular sub-scores for each condition factor,
 * allowing users to understand exactly why a beach was recommended.
 */
export interface DetailedScore {
  /** Total score (0-100) */
  total: number;
  /** Individual sub-score components */
  subscores: {
    /** Wave height fit to user's comfort range (0-25 points) */
    waveHeightFit: number;
    /** Swell period/energy score vs user skill (0-20 points) */
    periodEnergyScore: number;
    /** Wind alignment with beach's optimal direction (0-20 points) */
    windAlignment: number;
    /** True when the wind couldn't be judged: windAlignment is a placeholder, not evidence. */
    windUnknown?: boolean;
    /** Tide fit to beach's preferred range (0-15 points) */
    tideFit: number;
    /** Bonus for familiar beaches (0-15 points) */
    affinityBonus: number;
    /** Bonus from personalization engine (break type, learned/implicit prefs) */
    personalizationBonus: number;
    /** Aggregate break behavior boost from completed/repeat session history */
    behaviorBonus?: number;
    /** Distance penalty for far beaches (0 to -20 points) */
    distancePenalty: number;
  };
  /** Overall match quality category */
  matchQuality: 'perfect' | 'excellent' | 'good' | 'fair' | 'minimal';
  /** Human-readable reasons (3-5 specific factors) */
  reasons: string[];
  /** `reasonCodes[i]` is the scorer code of `reasons[i]` (`lib/domains/scoring/reason-sentences.ts`), null for other text. */
  reasonCodes?: ReasonCode[];
  /** Warnings about conditions, skill level, or crowding */
  warnings: string[];
  /** `warningCodes[i]` is the code of `warnings[i]` (cautions lead), null for other text. */
  warningCodes?: ReasonCode[];
  /** Structured scoring effects; decisions must not be inferred from warning strings. */
  effects?: ScoringDecisionEffect[];
  /** Top condition badges explaining why conditions are good */
  conditionBadges?: ConditionBadge[];
  /** Wave height display badge (e.g., "2-3ft") */
  waveHeightBadge?: string;
}

/**
 * Per-recommendation similarity readout. Always present on
 * SurfDiscoveryRecommendation as `similarity` (never optional).
 *
 * - null: free user (no Pro/trial entitlement) OR similarity not applicable
 *   (e.g. similarity feature disabled for the request).
 * - state="onboarding": Pro/trial user but fewer than the qualifying-session
 *   threshold met. UI shows a "Log a few sessions to unlock" affordance.
 * - state="ready": learned evidence used to select the window and determine
 *   the canonical verdict. Physical `score` remains unchanged.
 */
export type SimilarityRecommendation =
  | null
  | {
      state: "onboarding";
      sessionCount: number;
      sessionsNeeded: number;
    }
  | {
      state: "ready";
      score: number;          // raw similarity score 0-10ish from compute_user_match_score
      label: string;          // EPIC | GOOD | FAIR | RIDEABLE | MEH
      /** @deprecated Similarity no longer mutates the physical condition score. */
      bonusApplied: number;
      confidence: "low" | "medium" | "high";
      reason: string;         // 1-2 sentence user-facing copy derived from reason_bullets[0]
      reasons: string[];
      sessionCount: number;
      similarSessionCount?: number;
      /** Biggest face height (ft) among the user's eligible logged sessions. */
      maxLoggedWaveFt?: number;
    };

export interface SurfDiscoveryEntitlement {
  /** Real subscription tier. */
  tier: 'free' | 'premium';
  /** Pro feature access: real Pro or founding access. */
  hasPaidAccess: boolean;
  canSeeBestSpot: boolean;
  /** Founding access switch is on and this signed-in user is not Pro. */
  foundingAccess: boolean;
}

export interface LockedBestSpotTeaser {
  title: string;
  subtitle: string;
  approximateTime: string;
  approximateArea: string;
  confidence: number;
  scoreBand: string;
  conditionSummary: string;
}

export interface SurfDiscoveryBoardPick {
  boardId?: string;
  boardName?: string;
  boardType?: string;
  reason?: string | null;
}

/**
 * Single surf discovery recommendation
 *
 * Extends personalized forecast with detailed scoring breakdown,
 * match quality indicators, and distance information for GPS phase.
 */
export interface SurfDiscoveryRecommendation {
  physicalRecommendationLabel?: "Worth it" | "Maybe" | "Skip";
  recommendedBoard?: RecommendedBoard | null;
  verdict?: "go" | "maybe" | "no";
  conditionLabel?: "EPIC" | "GOOD" | "FAIR" | "MEH";
  firstLight?: string;
  lastLight?: string;
  isDark?: boolean;
  nextWindowStart?: string;
  /** Deterministic recommendation id shared by web attribution and Recommendations V2. */
  recommendationId?: string;
  /** Recommendation source discriminator. Missing values should be treated as "beach" by older clients. */
  kind?: 'beach' | 'custom_spot';
  /** Custom spot id when kind="custom_spot"; null/undefined for curated beach recommendations. */
  customSpotId?: string | null;
  /** Custom spot visibility when kind="custom_spot"; null/undefined for curated beach recommendations. */
  visibility?: string | null;
  /** True when the custom spot belongs to the requesting user. */
  isOwn?: boolean;
  /** Beach with location coordinates and optional photo */
  beach: Beach & { photo_url?: string | null };
  /** True if this beach is in user's favorites */
  isFavorite?: boolean;
  /** Optimal time window for surfing */
  window: PersonalizedForecastWindow;
  /** Full forecast data for the window */
  forecast: EnhancedForecastEntity;
  /**
   * Surf-condition score for this window (0-100). This is the number surfaces
   * display, and it shares its semantics with `recommendationLabel` — a high
   * score and a hedged verdict can no longer disagree.
   *
   * Personalization, affinity, distance and break-behavior adjustments are NOT
   * folded in here. They previously were, and because the sum was clamped at
   * 100 every decent-conditions spot pinned to exactly 100: the displayed score
   * stopped discriminating and the ranked list showed ties it did not have.
   * Those inputs now live in the internal `rankingScore` instead.
   */
  score: number;
  /**
   * Internal, non-saturating ranking value: condition score plus personalization,
   * affinity, distance and behavior adjustments. Ordering only — never displayed,
   * and stripped before the API response so it cannot be mistaken for `score`.
   * Deliberately unclamped so bonuses keep separating spots above 100.
   */
  rankingScore?: number;
  /** Match quality category */
  matchQuality: 'perfect' | 'excellent' | 'good' | 'fair' | 'minimal';
  /**
   * Qualitative character of the conditions from the scoring engine.
   * Qualitative character for condition descriptions on beach cards.
   */
  character?: {
    label: string;
    category: string;
  };
  /** Morning Intel style recommendation label */
  recommendationLabel?: 'Worth it' | 'Maybe' | 'Skip';
  /** Detailed scoring breakdown */
  subscores: DetailedScore['subscores'];
  /** Human-readable summary of conditions */
  summary: string;
  /** Natural language message (e.g., "Worth it — Good wave size, Offshore wind") */
  message?: string;
  /** Specific reasons for this ranking (3-5 factors) */
  reasons: string[];
  /** Optional and additive: `reasonCodes[i]` is the scorer code of `reasons[i]`, null for other text. */
  reasonCodes?: ReasonCode[];
  /** Warnings or cautions about the spot */
  warnings: string[];
  /** Optional and additive: `warningCodes[i]` is the code of `warnings[i]`, null for other text. */
  warningCodes?: ReasonCode[];
  /** Structured condition effects carried into canonical decisions and presentation. */
  effects?: ScoringDecisionEffect[];
  /** Internal canonical-decision safety markers; not a recommendation endorsement. */
  safetyOverrideReasons?: Array<'water_quality_closure'>;
  /** Top condition badges explaining why conditions are good */
  conditionBadges?: ConditionBadge[];
  /** Strategy tag for this recommendation */
  strategyTag?: StrategyTag;
  /** Wave height display badge (e.g., "2-3ft") */
  waveHeightBadge?: string;
  /**
   * Per-slot wave heights for Today's Windows display.
   * Keyed by hour (5, 8, 11, 14, 17). Only populated on the top recommendation.
   */
  slotForecasts?: Record<number, {
    waveHeight: string;
    waveHeightBadge: string | null;
    windSpeed?: string | null;
    windDirection?: string | null;
    tideHeight?: string | null;
    tideStatus?: string | null;
    swellPeriod?: string | null;
    swellDirection?: string | null;
    /** Primary, secondary and wind from the same row, as /map reads them. Drives the home hero's swell field. */
    swellPartition?: SwellPartition | null;
  }>;
  /** Distance in miles (GPS phase) */
  distanceMiles?: number;
  /** Estimated driving time in minutes (GPS phase) */
  drivingTimeMinutes?: number;
  /**
   * SpotProfile derived from the beach row.
   * Required by the hero-ranking re-rank (setupSuitability).
   */
  spotProfile?: SpotProfile;
  /**
   * Per-slot raw scorer outputs across the candidate's selected window.
   * Populated for top-N candidates pre-rerank; used by hero-window-score persistence.
   */
  windowSlotScores?: number[];
  /**
   * Per-recommendation similarity readout (REQUIRED — always present).
   * `null` = free user or feature disabled. Otherwise a state="onboarding"
   * or state="ready" object. Learned ready-state matches are kept separate
   * from the physical condition score and are consumed by the canonical
   * decision engine as the window-selection and verdict authority.
   */
  similarity: SimilarityRecommendation;
  /** Paid/trial explanation derived from already-present preference signals */
  personalExplanation?: string;
  /** Optional board fit language when recommendation builders attach it */
  boardPick?: SurfDiscoveryBoardPick | null;
  /** ISO timestamp when generated */
  generated_at: string;
}

/**
 * Surf discovery response with multiple ranked recommendations
 */
export interface SurfDiscoveryResponse {
  /** Why an explicitly included beach produced no recommendation. */
  candidateRejections?: Record<string, CandidateRejection>;
  emptyReason?: "no_recommendable_saved_window_72h";
  firstLight?: string;
  lastLight?: string;
  isDark?: boolean;
  nextWindowStart?: string;
  /** One server-owned product decision for this request scope. */
  sessionDecision?: CanonicalSessionDecision;
  /** Present when a scoped/current request has no usable light yet. */
  daylightAvailability?: {
    reasonCode: 'after_dark';
    nextWindowStart: string | null;
    timezone: string;
    beachId: string;
  };
  /** Ranked list of surf spot recommendations (best first) */
  recommendations: SurfDiscoveryRecommendation[];
  /** Shared V2 recommendation contract for native recommendation surfaces */
  recommendationsV2?: RecommendationsV2Response;
  /**
   * Scored recommendations explicitly requested by ID that did not already
   * make the normal top-N `recommendations` list. Existing clients can ignore
   * this; native Home merges it to keep saved/home beaches visible without
   * broadening the main discovery result cap.
   */
  includedRecommendations?: SurfDiscoveryRecommendation[];
  /** Requesting user's entitlement gate for the discovery contract */
  entitlement?: SurfDiscoveryEntitlement;
  /** Non-identifying teaser for free users when the best spot is locked */
  lockedBestSpotTeaser?: LockedBestSpotTeaser | null;
  /** Search criteria used to generate recommendations */
  searchCriteria: {
    /** User's GPS location (GPS phase) */
    userLocation?: { lat: number; lon: number };
    /** Search radius in miles (GPS phase) */
    radiusMiles?: number;
    /** Maximum number of results requested */
    maxResults: number;
  };
  /** Generation metadata */
  metadata: {
    /** Successful request outcome; empty candidate sets are not operational failures. */
    outcome?: 'success' | 'no_candidates';
    /** Total beaches considered for ranking */
    totalBeachesConsidered: number;
    /** In-radius eligible candidates before scoring; null when local lookup is unknown. Excludes remote saved includes. */
    localCandidatesConsidered?: number | null;
    /** Beaches with successful forecast fetches */
    successfulForecasts: number;
    /** Whether some forecasts failed (partial success) */
    partialSuccess: boolean;
    /** Number of beaches with failed forecast fetches (NEW) */
    failedBeaches: number;
    /** Number of beaches with stale forecast data (NEW) */
    staleBeaches: number;
    /** Whether stale forecast data was used as fallback (no fresh data available) */
    usingStaleData?: boolean;
    /** ISO timestamp when generated */
    generated_at: string;
  };
  regionalCall: string;
  eveningTransition?: EveningTransition;
  /** Major-event safety boundary applied to recommendation semantics. */
  recommendationAvailability?: RecommendationAvailability;
  /** Set only for `widenEmpty` requests whose drive range held no beach. */
  scope?: SurfDiscoveryScope;
}

export interface SurfDiscoveryScope {
  /** The surfer's drive radius; results come from the 100-mile maximum around the same origin. */
  widenedFromMiles?: number;
  /** Closest recommendable beach at any distance, when nothing was within 100 miles. */
  nearestBeach?: {
    id: string;
    name: string;
    slug: string;
    lat: number;
    lon: number;
    distanceMiles: number;
  };
}

/**
 * Options for surf discovery queries
 */
export interface SurfDiscoveryOptions {
  savedSpotsOnly?: boolean;
  /** User's GPS location (required for GPS-based discovery) */
  userLocation?: { lat: number; lon: number };
  /** Search radius in miles; omitted lets discovery expand from 25 to 100 as needed */
  radiusMiles?: number;
  /** The surfer's saved drive range in miles; beaches inside it carry no distance friction. */
  driveRadiusMiles?: number;
  /**
   * Hard cap for how far in the future a "best window" may start (in hours).
   * If provided, discovery will ignore forecast slots beyond this horizon when
   * selecting each beach's best window. Intended for "next 24 hours" UX.
   */
  horizonHours?: number;
  /**
   * Score only the forecast row exact/nearest to this timestamp. Used when
   * opening an alert or selected forecast window so the verdict cannot drift
   * to another candidate window.
   */
  forecastAt?: string;
  /** Filter windows to specific time of day (default: 'any') */
  timeSlot?: TimeSlot;
  /** Discovery ranking mode: future best window or immediate current conditions */
  discoveryMode?: SurfDiscoveryMode;
  /** Maximum recommendations to return (default: 5, max: 10) */
  maxResults?: number;
  /** Maximum distance-ordered candidates to evaluate before ranking. */
  candidatePoolLimit?: number;
  /**
   * Curated beach IDs that should be scored in the same batch as nearby
   * discovery candidates, even when outside the GPS radius. Outside-radius
   * includes are auxiliary visibility targets: they can appear in
   * includedRecommendations, but primary recommendations stay GPS-local.
   */
  includeBeachIds?: string[];
  /** Allow a direct spot lookup to score a beach withheld from positive recommendation surfaces. */
  allowRecommendationIneligibleIncludes?: boolean;
  /**
   * Receives each discovery stage's wall-clock duration as it completes, for
   * Server-Timing and profiling. Never affects results.
   */
  onStageTiming?: (stage: string, durationMs: number) => void;
  /** Request-local dependency timing, including work pending at the deadline. */
  stageTimer?: DiscoveryStageTimer;
  /** Maximum concurrent forecast fetches (default: 5) */
  maxConcurrent?: number;
  /** Timeout per beach forecast in ms (default: 5000) */
  timeout?: number;
  /** Overall batch timeout in ms (default: 12000) */
  overallTimeout?: number;
  /** Propagate retryable operational failures instead of returning a legacy empty response. */
  throwOnFailure?: boolean;
  /**
   * Whether the requesting user has Pro feature access: Pro/trial
   * entitlement or founding access (`resolveFeatureAccess().hasFeatureAccess`).
   * Default false: free user, similarity layer is skipped and every
   * recommendation gets `similarity: null`. When true, the similarity
   * layer bulk-scores eligible candidates via compute_user_match_score_batch
   * and lets the canonical decision engine select the authoritative window.
   */
  isPro?: boolean;
}

// ============================================================================
// Personalized Insights Types
// ============================================================================

/**
 * Board snapshot captured at session time
 *
 * Preserves board details even if the board is later modified or deleted.
 * Stored in sessions.board_snapshot JSONB column.
 */
export interface BoardSnapshot {
  /** Board name (e.g., "Fish") */
  name: string;
  /** Board type (e.g., "shortboard", "longboard", "fish") */
  board_type: string;
  /** Size category */
  size: string | null;
  /** Board volume in liters */
  volume: number | null;
  /** Board dimensions (e.g., "5'8\" x 19\" x 2.5\"") */
  dimensions: string;
}

/**
 * Similar session from user's history for insights comparison
 *
 * Represents a past session with conditions similar to the current forecast.
 */
export interface SimilarSessionInsight {
  /** Session ID */
  id: string;
  /** Beach name where session occurred */
  beachName: string;
  /** Beach ID for comparison with recommended spot */
  beachId: string;
  /** ISO timestamp of session */
  sessionDate: string;
  /** User's rating (1-5) */
  rating: number;
  /** Wave height in feet during session */
  waveHeight: number | null;
  /** Wave period in seconds during session */
  wavePeriod: number | null;
  /** Wind speed in mph during session */
  windSpeed: number | null;
  /** Board name used (from board_snapshot) */
  boardName: string | null;
  /** Board type used (from board_snapshot) */
  boardType: string | null;
  /** Similarity score to current forecast (0-100) */
  similarityScore: number;
}

/**
 * Personalized insights computed from user's session history
 *
 * Shows how current recommended conditions compare to the user's
 * historically high-rated sessions, including board recommendations.
 */
export interface PersonalizedInsights {
  /** Overall match percentage (0-100) */
  matchPercent: number;
  /** Match quality label */
  label: 'Perfect' | 'Great' | 'Good' | 'Low' | 'Insufficient Data';
  /** Explanation bullets (2-4 reasons) */
  reasonBullets: string[];
  /** Top similar sessions from user's history */
  similarSessions: SimilarSessionInsight[];
  /** Board recommendation based on similar sessions (if clear pattern) */
  boardTip: string | null;
  /** Total number of rated sessions found */
  sessionCount: number;
  /** Current state of insights computation */
  state: 'ready' | 'onboarding' | 'degraded';
}

/**
 * Input parameters for similarity computation
 */
export interface SimilarityInsightsInput {
  /** Beach ID for the recommended spot */
  beachId: string;
  /** Beach name for the recommended spot */
  beachName: string;
  /** Forecast wave height in feet */
  waveHeight: number;
  /** Forecast wave period in seconds */
  wavePeriod: number;
  /** Forecast wind speed in mph */
  windSpeed: number;
  /** Forecast wind direction in degrees (optional) */
  windDirection?: number;
  /** Forecast tide height in feet (optional) */
  tideHeight?: number;
  /** Forecast tide status (optional) */
  tideStatus?: string;
  /** Window start time (optional) */
  windowStart?: string;
}
