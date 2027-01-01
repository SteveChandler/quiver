import { isTideOutsideBand, TIDE_OUTSIDE_BAND_EFFECT_CODE } from "@/lib/domains/scoring/tide-swing";
import type { BoardClass, RideabilityBand } from "@/lib/domains/rideability";
import type { SkillLevel } from "@/lib/domains/user-preferences/skill-level";
import { resolveNativeSkillLevel } from "@/lib/scoring/native-condition-score";
import type { BeachWithThresholds } from "@/lib/scoring/types";
import { DAYLIGHT_END_HOUR, DAYLIGHT_START_HOUR } from "@/lib/services/magic-hour/constants";
import { isFallbackForecastRow } from "@/lib/utils/forecast-row-source";
import { parseFiniteNumberOrNull } from "@/lib/utils/number-parsing";
import { getLocalHour } from "@/lib/utils/timezone-utils";
import type { EnhancedForecastEntity } from "@/types/forecast";
import { beachTideBand } from "./condition-limit";
import { scoreWindowConditionDetails, type WindowConditionScoreDetails } from "./window-scorer";

/** Top of MEH, so the label reads "Skip it". */
export const TIDE_SKIP_SCORE_CEILING = 39;

/**
 * The rating of one forecast hour, as every list of hours shows it. It is the shared condition
 * score, and a tide outside the range the beach needs makes the hour a skip, as it does for the
 * current hour (Steven, 2026-12-31).
 *
 * A surf window is not rated here: its times already stop where the tide leaves the range, so its
 * forecast row may stand for a pass that starts after the row, when the tide is right
 * (`scoreWindowConditionDetails`).
 */
export function rateForecastHourDetails(
  forecast: EnhancedForecastEntity,
  beach: BeachWithThresholds,
  skillLevel?: SkillLevel | string | null,
  rideabilityBand?: RideabilityBand | null,
  boardClasses?: readonly BoardClass[] | null,
): WindowConditionScoreDetails {
  const details = scoreWindowConditionDetails(
    forecast, beach, skillLevel, rideabilityBand, boardClasses,
  );
  const band = beachTideBand(beach);
  const heightFt = parseFiniteNumberOrNull(forecast.tide_height);
  if (!band || heightFt === null || !isTideOutsideBand(heightFt, band)) return details;
  return {
    ...details,
    score: Math.min(details.score, TIDE_SKIP_SCORE_CEILING),
    decisionCeiling: Math.min(details.decisionCeiling, TIDE_SKIP_SCORE_CEILING),
    appliedEffects: details.score > TIDE_SKIP_SCORE_CEILING
      ? Array.from(new Set([...details.appliedEffects, TIDE_OUTSIDE_BAND_EFFECT_CODE]))
      : details.appliedEffects,
  };
}

export function rateForecastHour(...args: Parameters<typeof rateForecastHourDetails>): number {
  return rateForecastHourDetails(...args).score;
}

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
    const score = rateForecastHour(forecast, beach, skill);
    if (!best || score > best.score) best = { forecast, score };
  }
  return best;
}
