/**
 * Window Scorer
 *
 * Functions for scoring forecast windows based on conditions and user preferences.
 *
 * @module lib/services/discovery/window-selector/window-scorer
 */

import type { Beach } from "@/types/database";
import type { BeachWithThresholds } from "@/lib/scoring/types";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type { CompositeScore } from "@/lib/domains/scoring";
import type { TideBand } from "@/lib/domains/scoring/tide-swing";
import { DAYLIGHT_END_HOUR, DAYLIGHT_START_HOUR } from "@/lib/services/magic-hour/constants";
import { isFallbackForecastRow } from "@/lib/utils/forecast-row-source";
import { SCORE_THRESHOLDS } from "@/lib/utils/score-color-utils";
import { getLocalHour } from "@/lib/utils/timezone-utils";
import type { BoardClass, RideabilityBand } from "@/lib/domains/rideability";
import type { SkillLevel } from "@/lib/domains/user-preferences/skill-level";
import { beachToSpotProfile, forecastToSnapshot } from "@/lib/domains/scoring";
import {
  resolveNativeSkillLevel,
  scoreNativeConditionBreakdown,
  scoreNativeConditionInputs,
  nativeScoreInputsFromForecast,
  displayTideBand,
  type NativeConditionScoreBreakdown,
} from "@/lib/scoring/native-condition-score";
import { getRideabilityBand } from "@/lib/domains/rideability";
import { savedBoardFit } from "@/lib/scoring/conditions-board-fit";
import { getDirectionDegrees } from "./direction-utils";
import { resolveWindOrientation } from "@/lib/domains/shared/wind-orientation";
import { getDiscoveryScoringEngine } from "@/lib/domains/scoring";
import { memoizedComposite } from "@/lib/domains/scoring/scoring-memo";
import { isDirectionScoringEnabledForBeach } from "@/lib/flags/direction-scoring";
import { classifyDirection, isChoppyOnshoreWind } from "@/lib/domains/scoring/scorers/wind-quality-scorer";
import { windChopCeiling } from "@/lib/domains/scoring/wind-chop-ceiling";
import { STRONG_WIND_EFFECT_CODE, STRONG_WIND_SCORE_CEILING } from "@/lib/domains/scoring/strong-wind";
import { CLOSEOUT_SIZE_VERDICT_CEILING, closeoutSizeEffect } from "@/lib/domains/scoring/closeout-size";
import type { NativeDirectionScoreInput } from "@/lib/scoring/native-condition-score";

const SELECTOR_IDEAL_RIDEABILITY_BONUS = 4;
const SELECTOR_ACCEPTABLE_RIDEABILITY_BONUS = 1;
const SELECTOR_OUT_OF_BAND_PENALTY_PER_FOOT = 5;
const SELECTOR_OUT_OF_BAND_PENALTY_CAP = 12;
const COMPOSITE_SKIP_CEILING = 39; // top of MEH
const OVERPOWERED_BOARD_CEILING = 69; // top of FAIR

/** A hidden EPIC label must not extend a band over weaker conditions. */
export function conditionScoreTier(score: number): number {
  return [
    SCORE_THRESHOLDS.EPIC,
    SCORE_THRESHOLDS.GOOD,
    SCORE_THRESHOLDS.FAIR,
    SCORE_THRESHOLDS.RIDEABLE,
  ].find((floor) => score >= floor) ?? 0;
}

/**
 * Score a forecast window using the native-compatible condition score.
 *
 * Uses the same scoring system as display, ensuring consistency between
 * window selection and UI.
 *
 * @param forecast - Forecast entity to score
 * @param beach - Beach metadata
 * @returns Score from 0-100
 */
export interface WindowConditionScoreDetails {
  score: number;
  /** The board the score is for; null when the no-board baseline set it. */
  boardClass: BoardClass | null;
  rideabilityBand: RideabilityBand | null;
  decisionCeiling: number;
  components: NativeConditionScoreBreakdown["components"];
  appliedEffects: string[];
}

/** Resolve the same domain decision ceiling for every native-compatible score path. */
function decisionEffectDetails(
  forecast: EnhancedForecastEntity,
  beach: Beach,
): { ceiling: number; effects: string[] } {
  const composite = scoreWindowWithComposite(forecast, beach);
  const effects = composite.effects ?? [];
  const ceiling = effects.reduce(
    (current, effect) => Math.min(current, effect.verdictCeiling ?? 100),
    100,
  );
  // The condition character reads a composite skip as "blown out"; the score beside it must not read FAIR.
  if (composite.skipReason && COMPOSITE_SKIP_CEILING < ceiling) {
    return {
      ceiling: COMPOSITE_SKIP_CEILING,
      effects: [...effects.map((effect) => effect.code), 'composite_skip'],
    };
  }
  if (isDirectionScoringEnabledForBeach(beach)) {
    const chop = windChopCeiling(
      {
        profile: beachToSpotProfile(beach),
        snapshot: forecastToSnapshot(forecast),
        window: null,
        preferences: null,
      },
      composite.subscores,
      { ignoreWindQuality: true },
    );
    if (chop && chop.ceiling < ceiling) {
      return { ceiling: chop.ceiling, effects: [...effects.map((effect) => effect.code), 'wind_chop'] };
    }
  }

  return { ceiling, effects: effects.map((effect) => effect.code) };
}

export function directionInput(
  forecast: EnhancedForecastEntity,
  beach: BeachWithThresholds,
  directionScoringEnabledOverride?: boolean,
): NativeDirectionScoreInput | undefined {
  if (!(directionScoringEnabledOverride ?? isDirectionScoringEnabledForBeach(beach))) return undefined;
  const orientation = resolveWindOrientation(beach);
  return {
    windDirectionDeg: getDirectionDegrees(
      forecast.wind_direction_deg,
      forecast.wind_direction,
    ),
    swellDirectionDeg: getDirectionDegrees(
      forecast.swell_1_direction ?? forecast.wave_direction,
      null,
    ),
    offshoreDeg: orientation.offshoreDeg,
    offshoreToleranceDeg: orientation.toleranceDeg,
    windowCenterDeg: beach.swell_window_center_deg ?? null,
    windowHalfwidthDeg: beach.swell_window_halfwidth_deg ?? null,
  };
}

function isFullBeach(beach: BeachWithThresholds): beach is Beach {
  return (
    Object.prototype.hasOwnProperty.call(beach, "break_type") &&
    Object.prototype.hasOwnProperty.call(beach, "aspect_deg")
  );
}

/**
 * A partial beach row (the bulk route's RPC columns) cannot run the composite, so its hourly
 * score had no ceiling. The size cap needs only the id and the height, so it still applies;
 * without it the bulk score reads FAIR beside a "no" verdict.
 */
function partialBeachEffectDetails(
  forecast: EnhancedForecastEntity,
  beach: BeachWithThresholds,
): { ceiling: number; effects: string[] } {
  const closeout = closeoutSizeEffect(beach.id, parseFloat(forecast.wave_height || "0"));
  return closeout
    ? { ceiling: CLOSEOUT_SIZE_VERDICT_CEILING, effects: [closeout.code] }
    : { ceiling: 100, effects: [] };
}

/**
 * Scores the best saved board. While any saved board suits the waves the score never
 * falls below the no-board baseline, and a null boardClass means no board improved it.
 * When none suits them, the best board's own score stands instead and boardClass names that
 * board; waves far too big for every board are also held below GOOD (Steven, 2026-12-23).
 */
export function scoreWindowConditionDetails(
  forecast: EnhancedForecastEntity,
  beach: BeachWithThresholds,
  skillLevel?: SkillLevel | string | null,
  rideabilityBand?: RideabilityBand | null,
  boardClasses?: readonly BoardClass[] | null,
  confirmedTideBand?: TideBand | null,
): WindowConditionScoreDetails {
  const resolvedSkillLevel = resolveNativeSkillLevel(
    skillLevel,
    "intermediate",
  );
  const uniqueBoardClasses = Array.from(new Set(boardClasses ?? []));
  const effectDetails = isFullBeach(beach)
    ? decisionEffectDetails(forecast, beach)
    : partialBeachEffectDetails(forecast, beach);
  const direction = directionInput(forecast, beach);
  // A prediction from the hourly series uses the same explicit range as the tide cutoff.
  const inputs = nativeScoreInputsFromForecast(forecast, confirmedTideBand ?? displayTideBand(beach), beach);
  // The condition score already holds strong wind in MEH, on partial beach rows too, so a score
  // at that ceiling was held there.
  const ceiling = inputs.strongWind
    ? Math.min(effectDetails.ceiling, STRONG_WIND_SCORE_CEILING)
    : effectDetails.ceiling;
  const effects = inputs.strongWind && !effectDetails.effects.includes(STRONG_WIND_EFFECT_CODE)
    ? [...effectDetails.effects, STRONG_WIND_EFFECT_CODE]
    : effectDetails.effects;
  const applyCeiling = (score: number): number => Math.min(score, ceiling);
  const appliedEffects = (score: number): string[] =>
    score > ceiling || (inputs.strongWind && score === STRONG_WIND_SCORE_CEILING) ? effects : [];
  const baselineScore = scoreNativeConditionInputs(inputs, resolvedSkillLevel, null, direction);

  if (uniqueBoardClasses.length === 0) {
    const score = rideabilityBand
      ? Math.max(
          baselineScore,
          scoreNativeConditionInputs(
            inputs,
            resolvedSkillLevel,
            rideabilityBand,
            direction,
          ),
        )
      : baselineScore;
    return {
      score: applyCeiling(score),
      boardClass: null,
      rideabilityBand: rideabilityBand ?? null,
      decisionCeiling: ceiling,
      components: scoreNativeConditionBreakdown(inputs, resolvedSkillLevel, null, direction).components,
      appliedEffects: appliedEffects(score),
    };
  }

  const boardFit = savedBoardFit(forecast, beach, resolvedSkillLevel, uniqueBoardClasses);
  const boardCeiling = boardFit === "overpowered" ? Math.min(ceiling, OVERPOWERED_BOARD_CEILING) : ceiling;
  let best: WindowConditionScoreDetails | null = boardFit !== "fits" ? null : {
    score: applyCeiling(baselineScore),
    boardClass: null,
    rideabilityBand: null,
    decisionCeiling: ceiling,
    components: scoreNativeConditionBreakdown(inputs, resolvedSkillLevel, null, direction).components,
    appliedEffects: appliedEffects(baselineScore),
  };
  for (const boardClass of uniqueBoardClasses) {
    const boardBand = getRideabilityBand(resolvedSkillLevel, boardClass);
    const rawScore = scoreNativeConditionInputs(inputs, resolvedSkillLevel, boardBand, direction);
    const score = Math.min(rawScore, boardCeiling);
    if (!best || score > best.score) {
      best = {
        score,
        boardClass,
        rideabilityBand: boardBand,
        decisionCeiling: boardCeiling,
        components: scoreNativeConditionBreakdown(
          inputs,
          resolvedSkillLevel,
          boardClass,
          direction,
        ).components,
        appliedEffects: appliedEffects(rawScore),
      };
    }
  }

  return best!;
}

export function scoreWindowConditionScore(
  forecast: EnhancedForecastEntity,
  beach: BeachWithThresholds,
  skillLevel?: SkillLevel | string | null,
  rideabilityBand?: RideabilityBand | null,
  boardClasses?: readonly BoardClass[] | null,
  confirmedTideBand?: TideBand | null,
): number {
  return scoreWindowConditionDetails(
    forecast,
    beach,
    skillLevel,
    rideabilityBand,
    boardClasses,
    confirmedTideBand,
  ).score;
}

/** The beach columns the shared rating reads. Select all of them wherever a query feeds it. */
export const RATING_BEACH_COLUMNS =
  "id, name, slug, lat, lon, timezone, break_type, skill_level, aspect_deg, mop_shore_normal_deg, shoaling_factors, swell_window_min_deg, swell_window_max_deg, swell_window_center_deg, swell_window_halfwidth_deg, wind_offshore_deg, wind_offshore_tol_deg, wind_onshore_bad_kt, wind_cross_shore_ok_kt, preferred_tide_ft_min, preferred_tide_ft_max, preferred_tide_direction, tide_direction_sensitivity, max_wind_onshore_mph, max_wind_any_mph, learned_conditions";

/**
 * The best-rated hour of a day, in daylight when a timezone is given and the day has daylight rows.
 * Rates each hour as every other surface does, so a day never reads better than its own hours.
 * No skill level means a beginner, as it does for the public hourly scores.
 */
export function pickBestRatedHour<Forecast extends EnhancedForecastEntity>(
  forecasts: readonly Forecast[],
  beach: BeachWithThresholds,
  skillLevel?: SkillLevel | string | null,
  beachTz?: string,
): { forecast: Forecast; score: number } | null {
  // A FALLBACK row's null wave height parses as 0 ft and would score as a real flat slot.
  const rows = forecasts.filter((forecast) => !isFallbackForecastRow(forecast));
  const daylight = beachTz
    ? rows.filter(({ forecast_at }) => {
        const hour = getLocalHour(new Date(forecast_at), beachTz);
        return hour >= DAYLIGHT_START_HOUR && hour < DAYLIGHT_END_HOUR;
      })
    : rows;
  const skill = resolveNativeSkillLevel(skillLevel);
  let best: { forecast: Forecast; score: number } | null = null;
  for (const forecast of daylight.length > 0 ? daylight : rows) {
    const score = scoreWindowConditionScore(forecast, beach, skill);
    if (!best || score > best.score) best = { forecast, score };
  }
  return best;
}

/**
 * Score a forecast window for selector ranking, with a small board-aware
 * rideability nudge.
 */
export function scoreWindowForSelection(
  forecast: EnhancedForecastEntity,
  beach: Beach,
  rideabilityBand: RideabilityBand | null = null,
  skillLevel?: SkillLevel | string | null,
  boardClasses?: readonly BoardClass[] | null,
  confirmedTideBand?: TideBand | null,
): number {
  const details = scoreWindowConditionDetails(
    forecast,
    beach,
    skillLevel,
    rideabilityBand,
    boardClasses,
    confirmedTideBand,
  );
  const baseScore = details.score;
  const adjustmentBand = details.rideabilityBand;
  if (!adjustmentBand) {
    return baseScore;
  }

  return clampSelectionScore(
    Math.min(
      baseScore + getRideabilitySelectionAdjustment(forecast, adjustmentBand),
      details.decisionCeiling,
    ),
  );
}

/**
 * Score a forecast window with the domain engine and return the composite
 * result for downstream explanation/confidence builders.
 */
export function scoreWindowWithComposite(
  forecast: EnhancedForecastEntity,
  beach: Beach,
): CompositeScore {
  return memoizedComposite(forecast, beach, () => getDiscoveryScoringEngine().score({
    profile: beachToSpotProfile(beach),
    snapshot: forecastToSnapshot(forecast),
    window: null,
    preferences: null,
  }));
}

/**
 * True when onshore or side-shore wind has chopped up the surf: the wind rule that caps the
 * domain score, or any wind in the choppy tier. The displayed score can stay high in this
 * wind, so a window needs this to know where the clean surf stops.
 */
export function isWindRuined(forecast: EnhancedForecastEntity, beach: Beach): boolean {
  const profile = beachToSpotProfile(beach);
  const snapshot = forecastToSnapshot(forecast);
  const { speedMph, directionDeg } = snapshot.wind;
  const { offshoreDeg, offshoreToleranceDeg } = profile.windThresholds;
  if (speedMph == null || directionDeg == null || offshoreDeg == null) return false;
  if (isChoppyOnshoreWind(speedMph, classifyDirection(directionDeg, offshoreDeg, offshoreToleranceDeg))) return true;
  const { subscores } = scoreWindowWithComposite(forecast, beach);
  return windChopCeiling({ profile, snapshot, window: null, preferences: null }, subscores) !== null;
}

function getRideabilitySelectionAdjustment(
  forecast: EnhancedForecastEntity,
  rideabilityBand: RideabilityBand,
): number {
  const waveHeight = parseFloat(forecast.wave_height || "0");
  if (!Number.isFinite(waveHeight) || waveHeight <= 0) {
    return 0;
  }

  if (
    waveHeight >= rideabilityBand.ideal.min &&
    waveHeight <= rideabilityBand.ideal.max
  ) {
    return SELECTOR_IDEAL_RIDEABILITY_BONUS;
  }

  if (waveHeight < rideabilityBand.acceptable.min) {
    const under = rideabilityBand.acceptable.min - waveHeight;
    return -Math.min(
      SELECTOR_OUT_OF_BAND_PENALTY_CAP,
      Math.round(under * SELECTOR_OUT_OF_BAND_PENALTY_PER_FOOT),
    );
  }

  if (waveHeight > rideabilityBand.acceptable.max) {
    const over = waveHeight - rideabilityBand.acceptable.max;
    return -Math.min(
      SELECTOR_OUT_OF_BAND_PENALTY_CAP,
      Math.round(over * SELECTOR_OUT_OF_BAND_PENALTY_PER_FOOT),
    );
  }

  return SELECTOR_ACCEPTABLE_RIDEABILITY_BONUS;
}

function clampSelectionScore(score: number): number {
  return Math.max(0, Math.min(100, score));
}
