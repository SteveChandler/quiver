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
import { SCORE_THRESHOLDS } from "@/lib/utils/score-color-utils";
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
import { getDirectionDegrees } from "./direction-utils";
import { resolveWindOrientation } from "@/lib/domains/shared/wind-orientation";
import { getDiscoveryScoringEngine } from "@/lib/domains/scoring";
import { memoizedComposite } from "@/lib/domains/scoring/scoring-memo";
import { isDirectionScoringEnabledForBeach } from "@/lib/flags/direction-scoring";
import { windChopCeiling } from "@/lib/domains/scoring/wind-chop-ceiling";
import { CLOSEOUT_SIZE_VERDICT_CEILING, closeoutSizeEffect } from "@/lib/domains/scoring/closeout-size";
import type { NativeDirectionScoreInput } from "@/lib/scoring/native-condition-score";

const SELECTOR_IDEAL_RIDEABILITY_BONUS = 4;
const SELECTOR_ACCEPTABLE_RIDEABILITY_BONUS = 1;
const SELECTOR_OUT_OF_BAND_PENALTY_PER_FOOT = 5;
const SELECTOR_OUT_OF_BAND_PENALTY_CAP = 12;
const COMPOSITE_SKIP_CEILING = 39; // top of MEH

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
 * Scores the best saved board, but never below the no-board baseline. A null
 * boardClass means no saved board improved the displayed score.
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
  const { ceiling } = effectDetails;
  const applyCeiling = (score: number): number => Math.min(score, ceiling);
  const appliedEffects = (score: number): string[] =>
    score > ceiling ? effectDetails.effects : [];
  const direction = directionInput(forecast, beach);
  // A prediction from the hourly series uses the same explicit range as the tide cutoff.
  const inputs = nativeScoreInputsFromForecast(forecast, confirmedTideBand ?? displayTideBand(beach));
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

  let best: WindowConditionScoreDetails = {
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
    const score = applyCeiling(rawScore);
    if (score > best.score) {
      best = {
        score,
        boardClass,
        rideabilityBand: boardBand,
        decisionCeiling: ceiling,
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

  return best;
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
