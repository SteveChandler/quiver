/**
 * What surfers taught Quiver about a beach (`beaches.learned_conditions`), written daily by
 * lib/services/beach-learning. The beach's own columns never change: ratings and windows read
 * them through the resolvers here, so clearing the column restores the beach's own settings.
 */

/** Every field is optional: a beach holds only what it has learned. */
export interface LearnedConditions {
  tide_min_ft?: number;
  tide_max_ft?: number;
  /**
   * True when the range comes from a tide stage ("mid to high") or from surfers alone. That is
   * not a measured local limit, so it moves the rating's tide points but never ends a window.
   */
  tide_rating_only?: boolean;
  wind_tolerance_deg?: number;
  /** How far each edge of the swell window moved: positive lets in more swell, negative less. */
  swell_min_edge_shift_deg?: number;
  swell_max_edge_shift_deg?: number;
  /** The swell period that works best; a missing end is open. */
  swell_period_min_s?: number;
  swell_period_max_s?: number;
}

export interface LearnedConditionsSource {
  learned_conditions?: unknown;
}

interface TideRangeSource extends LearnedConditionsSource {
  preferred_tide_ft_min?: number | null;
  preferred_tide_ft_max?: number | null;
}

interface TideRange {
  minFt: number | null;
  maxFt: number | null;
}

export function readLearnedConditions(
  beach: LearnedConditionsSource | null | undefined,
): LearnedConditions | null {
  const value = beach?.learned_conditions;
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as LearnedConditions)
    : null;
}

export function finiteLearned(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function tideRange(beach: TideRangeSource | null | undefined, includeRatingOnly: boolean): TideRange {
  const learned = readLearnedConditions(beach);
  if (
    learned && finiteLearned(learned.tide_min_ft) && finiteLearned(learned.tide_max_ft) &&
    (includeRatingOnly || !learned.tide_rating_only)
  ) {
    return { minFt: learned.tide_min_ft, maxFt: learned.tide_max_ft };
  }
  return { minFt: beach?.preferred_tide_ft_min ?? null, maxFt: beach?.preferred_tide_ft_max ?? null };
}

/** The tide range that opens and closes windows and caps verdicts. */
export function preferredTideRangeFt(beach: TideRangeSource | null | undefined): TideRange {
  return tideRange(beach, false);
}

/** The tide range the rating's tide points use. */
export function ratingTideRangeFt(beach: TideRangeSource | null | undefined): TideRange {
  return tideRange(beach, true);
}
