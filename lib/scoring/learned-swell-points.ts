import {
  beachDisplaySwellWindow,
  resolveDisplaySwell,
  type DisplaySwellRow,
} from "@/lib/domains/conditions/display-swell";
import { normalizeAngle } from "@/lib/domains/shared/angle-utils";
import {
  finiteLearned,
  readLearnedConditions,
  type LearnedConditionsSource,
} from "@/lib/domains/shared/learned-conditions";

export interface LearnedSwellSource extends LearnedConditionsSource {
  swell_window_center_deg?: number | null;
  swell_window_halfwidth_deg?: number | null;
}

/** About what being well outside the tide range costs, so one lesson cannot swing a rating. */
export const LEARNED_SWELL_POINTS = 4;

/**
 * Points the displayed score gains or loses from what surfers said about this beach's swell.
 * Direction counts only in the few degrees an edge moved, because that is all they judged.
 * Zero for a beach with nothing learned.
 */
export function learnedSwellPoints(
  swellDirectionDeg: number | null,
  swellPeriodS: number | null,
  beach: LearnedSwellSource | null | undefined,
): number {
  const learned = readLearnedConditions(beach);
  if (!learned) return 0;
  let points = 0;

  const { swell_window_center_deg: centerDeg, swell_window_halfwidth_deg: halfwidthDeg } = beach!;
  if (swellDirectionDeg != null && centerDeg != null && halfwidthDeg != null) {
    const signed = normalizeAngle(swellDirectionDeg - centerDeg + 180) - 180;
    const shift = signed < 0 ? learned.swell_min_edge_shift_deg : learned.swell_max_edge_shift_deg;
    const beyondEdge = Math.abs(signed) - halfwidthDeg;
    if (finiteLearned(shift)) {
      if (beyondEdge > 0 && beyondEdge <= shift) points += LEARNED_SWELL_POINTS;
      else if (beyondEdge <= 0 && beyondEdge > shift) points -= LEARNED_SWELL_POINTS;
    }
  }

  if (swellPeriodS != null && swellPeriodS > 0) {
    const { swell_period_min_s: minS, swell_period_max_s: maxS } = learned;
    if ((finiteLearned(minS) && swellPeriodS < minS) || (finiteLearned(maxS) && swellPeriodS >= maxS)) {
      points -= LEARNED_SWELL_POINTS;
    }
  }
  return Math.max(-LEARNED_SWELL_POINTS, points);
}

/** The same, for the swell the app shows for a forecast row: the one surfers were asked about. */
export function learnedSwellPointsForRow(
  row: DisplaySwellRow,
  beach: LearnedSwellSource | null | undefined,
): number {
  if (!beach || !readLearnedConditions(beach)) return 0;
  const swell = resolveDisplaySwell(row, beachDisplaySwellWindow(beach));
  return learnedSwellPoints(swell.directionDeg, swell.periodSeconds, beach);
}
