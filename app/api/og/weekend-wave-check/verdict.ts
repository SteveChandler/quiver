import { scoreLabel } from "@/lib/utils/score-color-utils";

export type WeekendVerdict = "Go" | "Maybe" | "Skip";

// Go only where both apps call the day GOOD; FAIR and RIDEABLE days read Maybe.
export function weekendVerdictForScore(score: number): WeekendVerdict {
  const label = scoreLabel(score);
  if (label === "EPIC" || label === "GOOD") return "Go";
  if (label === "FAIR" || label === "RIDEABLE") return "Maybe";
  return "Skip";
}
