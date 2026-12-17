import { parseSkillLevel, SKILL_WAVE_RANGES } from "@/lib/domains/user-preferences/skill-level";
import type { OutlookDay } from "@/lib/utils/ecmwf-outlook-days";
import type { ScoreLabel } from "@/lib/utils/score-color-utils";

/** Size alone never sees wind, period or swell direction, so it stops short of FAIR and EPIC. */
export type OutlookSizeLabel = Extract<ScoreLabel, "GOOD" | "RIDEABLE" | "MEH">;

export interface RatedOutlookDay {
  localDate: string;
  lowFt: number;
  highFt: number;
  sizeLabel: OutlookSizeLabel | null;
}

/**
 * A rating for an outlook day from its size range and the surfer's rating
 * skill, the same skill the slot scores use. No level gives no rating: a
 * general forecast never assumes one.
 */
export function outlookSizeRating(
  lowFt: number,
  highFt: number,
  level: string | null | undefined,
): OutlookSizeLabel | null {
  const skill = parseSkillLevel(level);
  if (!skill) return null;
  const { acceptable, ideal } = SKILL_WAVE_RANGES[skill];
  if (highFt > acceptable.max) return "MEH";
  const mid = (lowFt + highFt) / 2;
  if (mid >= ideal.min && mid <= ideal.max) return "GOOD";
  if (mid >= acceptable.min) return "RIDEABLE";
  return "MEH";
}

export function rateOutlookDays(
  days: readonly OutlookDay[],
  level: string | null | undefined,
): RatedOutlookDay[] {
  return days.map(({ localDate, lowFt, highFt }) => ({
    localDate,
    lowFt,
    highFt,
    sizeLabel: outlookSizeRating(lowFt, highFt, level),
  }));
}
