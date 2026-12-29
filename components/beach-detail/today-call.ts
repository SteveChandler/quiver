import { getSurfCallVerdictCall } from "@/components/forecast/score-band-call";
import { isDataStale } from "@/lib/utils/forecast-client-utils";
import { selectPublicDecisionWindow } from "@/lib/utils/public-forecast-facts";
import { buildTodayWindowLine, isWindowOutranked, reasonForLine, type TodayWindowLine } from "@/lib/utils/today-window-line";
import type { SkillLevel } from "@/lib/domains/user-preferences/skill-level";
import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import type { SurfCallResult, SurfCallVerdict } from "@/lib/utils/surf-call-logic";
import type { ScoreLabel } from "@/lib/utils/score-color-utils";
import { expiredRatingText, windowTiming } from "./forecast-window-renewal";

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

const SIZE_REASONS: Record<string, string> = { "TOO BIG": "Too big.", "TOO SMALL": "Too small." };

/**
 * The reason for a skip. A tier skip that the general call does not share was
 * made by the size limit alone, and the general sentence can praise the surf.
 */
function skipReason(report: SurfCallResult): string | null {
  const tier = displayedTier(report);
  return tier && tier.verdict !== report.verdict ? SIZE_REASONS[tier.trail] ?? null : report.whySentence;
}

/**
 * The pair a surface may print for this call. None for a skip, for a call that
 * rates below the hour in progress, and for a current-hour call to which the
 * server gives no end.
 */
export function selectNamedWindow({
  report,
  context,
  presentReport,
}: {
  report: SurfCallResult | null;
  context: ForecastRecommendationContext | null;
  presentReport: SurfCallResult | null;
}): { start: string | null; end: string | null } | null {
  if (!report || displayedVerdict(report) === "NO" || context?.currentConditionsEndStatus === "unknown") return null;
  if (presentReport && isWindowOutranked(labelOf(report), labelOf(presentReport))) return null;
  return selectPublicDecisionWindow(context, report);
}

export interface TodayCall {
  /** The big rating: the hour in progress, or the window's own when that hour is not known. */
  label: ScoreLabel | null;
  /** The score behind `label`. */
  score: number | null;
  line: TodayWindowLine | null;
  reason: string | null;
  ended?: string;
}

const END_LABELS = {
  tide: "Tide moves out of range",
  wind: "Wind hits the limit",
  forecast: "Forecast weakens",
  light: "Last light",
};

export function timedWindowText(
  line: TodayWindowLine,
  endReason: ForecastRecommendationContext["displayEndReason"],
  reason: string | null,
): string {
  if (line.phase !== "open") return line.text;
  const cue = endReason && END_LABELS[endReason];
  if (!cue) return line.text.split(" · ", 1)[0];
  if (reason?.toLowerCase().includes(cue.toLowerCase())) return line.text;
  return `${line.text} · ${cue}`;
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
  const present = isTomorrow ? null : presentReport;
  const isUnbounded = context?.currentConditionsEndStatus === "unknown";
  const window = hasWindow && !isUnbounded ? selectPublicDecisionWindow(context, report) : null;
  const currentConditionsEnd = present?.currentConditionsEnd ?? report.currentConditionsEnd;
  const timing = windowTiming({
    windowStart: window?.start,
    windowEnd: window?.end,
    displayEndReason: context?.displayEndReason,
    currentConditionsEnd,
  });
  const shown = present ?? report;
  const isSkip = displayedVerdict(shown) === "NO";
  const ended = !isTomorrow && expiredRatingText(timing, nowMs, report.updatedAt, timezone, isSkip);
  if (ended) {
    return { label: null, score: null, line: null, reason: null, ended };
  }
  // The rating on screen: every fact beside it comes from the same call.
  const windowLabel = labelOf(report);
  const presentLabel = present ? labelOf(present) : null;
  const line = buildTodayWindowLine({
    windowStart: window?.start,
    windowEnd: window?.end,
    displayEndReason: context?.displayEndReason,
    currentConditionsEndStatus: context?.currentConditionsEndStatus,
    currentConditionsEnd,
    windowLabel,
    presentLabel,
    isSkip,
    isWindowSkip: displayedVerdict(report) === "NO",
    isSourceStale: isDataStale(context?.sourceDataUpdatedAt, context?.primaryDataSource, nowMs),
    isTomorrow,
    timezone,
    nowMs,
  });

  return {
    label: presentLabel ?? windowLabel,
    score: shown.score,
    line,
    reason: reasonForLine(line, line && line.phase !== "now" ? report.whySentence : skipReason(shown), isSkip),
  };
}
