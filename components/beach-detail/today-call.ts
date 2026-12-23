import { getSurfCallVerdictCall } from "@/components/forecast/score-band-call";
import { selectPublicDecisionWindow } from "@/lib/utils/public-forecast-facts";
import { buildTodayWindowLine, isWindowOutranked, reasonForLine, type TodayWindowLine } from "@/lib/utils/today-window-line";
import type { SkillLevel } from "@/lib/domains/user-preferences/skill-level";
import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import type { SurfCallResult, SurfCallVerdict } from "@/lib/utils/surf-call-logic";
import type { ScoreLabel } from "@/lib/utils/score-color-utils";

export type TierKey = "beginner" | "intermediate" | "advanced";

export function selectDisplayTier(userTier: SkillLevel | null | undefined): TierKey {
  if (userTier === "intermediate") return "intermediate";
  if (userTier === "advanced" || userTier === "expert") return "advanced";
  return "beginner";
}

function displayedTier(report: SurfCallResult) {
  return report.tiers?.[selectDisplayTier(report.userTier)] ?? null;
}

function displayedVerdict(report: SurfCallResult): SurfCallVerdict {
  return displayedTier(report)?.verdict ?? report.verdict ?? "MAYBE";
}

function labelOf(report: SurfCallResult): ScoreLabel {
  return getSurfCallVerdictCall(displayedVerdict(report), report.score).label;
}

/** True when the best window rates below the hour in progress, so no surface names it. */
export function isDecisionWindowOutranked({
  report,
  presentReport,
}: {
  report: SurfCallResult | null;
  presentReport: SurfCallResult | null;
}): boolean {
  return Boolean(report && presentReport) && isWindowOutranked(labelOf(report!), labelOf(presentReport!));
}

export interface TodayCall {
  /** The big rating: the hour in progress, or the window's own when that hour is not known. */
  label: ScoreLabel;
  line: TodayWindowLine | null;
  reason: string | null;
}

/**
 * The rating, the window line and the reason of a beach page call. The card,
 * the answer deck and the forecast tab all read it here, so they cannot differ.
 */
export function resolveTodayCall({
  report,
  context,
  presentReport,
  isTomorrow,
  timezone,
  nowMs,
}: {
  report: SurfCallResult;
  /** The context of this same report; null leaves the window unnamed. */
  context: ForecastRecommendationContext | null;
  presentReport: SurfCallResult | null;
  isTomorrow: boolean;
  timezone: string | null | undefined;
  nowMs: number;
}): TodayCall {
  const tier = displayedTier(report);
  const hasWindow = Boolean(tier ? tier.bestWindowStart : report.bestWindowStart);
  const window = hasWindow ? selectPublicDecisionWindow(context, report) : null;
  const present = isTomorrow ? null : presentReport;
  const windowLabel = labelOf(report);
  const presentLabel = present ? labelOf(present) : null;
  const line = buildTodayWindowLine({
    windowStart: window?.start,
    windowEnd: window?.end,
    windowLabel,
    presentLabel,
    isSkip: displayedVerdict(present ?? report) === "NO",
    isTomorrow,
    timezone,
    nowMs,
  });

  return {
    label: presentLabel ?? windowLabel,
    line,
    reason: reasonForLine(line, report.whySentence, displayedVerdict(report) === "NO"),
  };
}
