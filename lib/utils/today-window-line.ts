/**
 * The one line that names today's surf window on the beach page, and the rule
 * for when a best window may be named beside the present rating.
 *
 * @module lib/utils/today-window-line
 */

import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import { formatDateInTimezone, formatTimeInTimezone, formatTimeRangeInTimezone } from "@/lib/utils/date-time";
import { SCORE_THRESHOLDS, type ScoreLabel } from "@/lib/utils/score-color-utils";

const MINUTE_MS = 60_000;
/** The longest band the server names as a best window; a longer pair is raw selector bounds. */
const BEST_WINDOW_MAX_MINUTES = 150;

export interface TodayWindowInput {
  windowStart: string | null | undefined;
  windowEnd: string | null | undefined;
  displayEndReason?: ForecastRecommendationContext["displayEndReason"];
  currentConditionsEndStatus?: ForecastRecommendationContext["currentConditionsEndStatus"];
  currentConditionsEnd?: string | null;
  /** The window's own rating. */
  windowLabel: ScoreLabel | null;
  /** The rating on the same screen, for the hour in progress; null when it is not known. */
  presentLabel: ScoreLabel | null;
  /** The present call is a skip, so nothing counts down. */
  isSkip?: boolean;
  /** The window's own call is a skip, so it is never named. */
  isWindowSkip?: boolean;
  isSourceStale?: boolean;
  isTomorrow?: boolean;
  timezone: string | null | undefined;
  nowMs: number;
}

export interface TodayWindowLine {
  /** `best`: the window is still to come. `open`: now is inside it. `now`: no window is named. */
  phase: "best" | "open" | "now";
  text: string;
}

const NOW_LINE: TodayWindowLine = { phase: "now", text: "Now" };

/** A daily rating with no reliable time must not pass for a current reading. */
export function untimedCallLabel(
  status: TodayWindowInput["currentConditionsEndStatus"],
  presentLabel: ScoreLabel | null,
  currentConditionsEnd?: string | null,
): "Today" | "Now" {
  return status === "unknown" && !presentLabel && !Number.isFinite(Date.parse(currentConditionsEnd ?? "")) ? "Today" : "Now";
}

/** Never call a window best when it rates below the present hour, or has no rating to compare. */
export function isWindowOutranked(windowLabel: ScoreLabel | null, presentLabel: ScoreLabel | null): boolean {
  if (!presentLabel) return false;
  return !windowLabel || SCORE_THRESHOLDS[windowLabel] < SCORE_THRESHOLDS[presentLabel];
}

/** A pair that a surface may print: both ends, in order, and no longer than the server's band. */
export function isBoundedWindow(start: string | null | undefined, end: string | null | undefined): boolean {
  const minutes = (Date.parse(end ?? "") - Date.parse(start ?? "")) / MINUTE_MS;
  return minutes > 0 && minutes <= BEST_WINDOW_MAX_MINUTES;
}

function formatMinutesLeft(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 60)} h ${rest} min`;
}

/** Null only for a tomorrow call with no window: "Now" would be false there. */
export function buildTodayWindowLine({
  windowStart,
  windowEnd,
  displayEndReason,
  currentConditionsEndStatus,
  currentConditionsEnd,
  windowLabel,
  presentLabel,
  isSkip = false,
  isWindowSkip = false,
  isSourceStale = false,
  isTomorrow = false,
  timezone,
  nowMs,
}: TodayWindowInput): TodayWindowLine | null {
  const nothingNamed = isTomorrow ? null : NOW_LINE;
  if (currentConditionsEndStatus === "unknown") {
    return isTomorrow ? null : { phase: "now", text: untimedCallLabel(currentConditionsEndStatus, presentLabel, currentConditionsEnd) };
  }
  if (isWindowSkip || !windowStart || !windowEnd || !isBoundedWindow(windowStart, windowEnd)) return nothingNamed;

  const startMs = Date.parse(windowStart);
  const endMs = Date.parse(windowEnd);
  if (!isTomorrow && (nowMs >= endMs || isWindowOutranked(windowLabel, presentLabel))) return NOW_LINE;
  if (!isTomorrow && nowMs >= startMs) {
    if (isSkip) return NOW_LINE;
    const end = formatTimeInTimezone(windowEnd, timezone);
    if (isSourceStale || displayEndReason === "forecast") return { phase: "open", text: `Now until about ${end}` };
    const left = Math.max(1, Math.round((endMs - nowMs) / MINUTE_MS));
    return { phase: "open", text: `Now until ${end} · ${formatMinutesLeft(left)} left` };
  }

  const isToday = formatDateInTimezone(new Date(nowMs), timezone ?? "UTC") === formatDateInTimezone(new Date(startMs), timezone ?? "UTC");
  if (!isTomorrow && !isToday) return NOW_LINE;
  const range = formatTimeRangeInTimezone(windowStart, windowEnd, timezone);
  if (!range) return nothingNamed;
  const ownLabel = presentLabel && windowLabel !== presentLabel ? ` · ${windowLabel}` : "";
  return { phase: "best", text: `BEST ${range}${ownLabel}` };
}

/** Prompts from the match score. They ask for input; they do not explain the surf. */
const RATING_PROMPT = /^(?:rate\s|not enough rated sessions|we know what you tend to avoid)/i;
const HEIGHT = String.raw`~?\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?\s*(?:ft|feet)\b`;
/** The size clauses that `buildWhySentence` adds. The surf reading beside the reason shows the size. */
const SIZE_CLAUSE = new RegExp(String.raw`\s+(?:with\s+${HEIGHT}\s+swell energy|${HEIGHT}\s+surf|—\s*${HEIGHT}(?=\s+with\b))`, "gi");
const ANY_HEIGHT = new RegExp(HEIGHT, "i");

/** The server's reason as one sentence, with no rating prompt and no wave height. */
export function windowReason(whySentence: string | null | undefined): string | null {
  const sentences = (whySentence ?? "")
    // A full stop after a place abbreviation ("St. Augustine") does not end the sentence.
    .split(/(?<!\b(?:St|Mt|Pt|Ft|Dr)\.)(?<=[.!?])\s+/)
    .map((sentence) => sentence.replace(SIZE_CLAUSE, "").trim())
    .filter(Boolean);
  return sentences.find((sentence) => !RATING_PROMPT.test(sentence) && !ANY_HEIGHT.test(sentence)) ?? null;
}

/**
 * The reason under the line. It explains a named window, or a skip; a bare
 * "Now" has none. A skip keeps the server's text, size limits included.
 */
export function reasonForLine(
  line: TodayWindowLine | null,
  whySentence: string | null | undefined,
  isSkip: boolean,
): string | null {
  if (line && line.phase !== "now") return windowReason(whySentence);
  return isSkip ? whySentence?.trim() || null : null;
}

export interface WindowFacts {
  windowStart?: string | null;
  windowEnd?: string | null;
  displayEndReason?: ForecastRecommendationContext["displayEndReason"];
  currentConditionsEnd?: string | null;
}

export interface WindowTiming {
  start: number;
  end: number;
  cutoff: number;
  cause: "wind" | "tide" | "forecast" | null;
}

/** A rounded display end triggers a read. A known tide exit can follow it by several minutes. */
export function windowTiming(facts: WindowFacts): WindowTiming {
  const { windowStart, windowEnd, displayEndReason, currentConditionsEnd } = facts;
  const bounded = isBoundedWindow(windowStart, windowEnd);
  const start = bounded ? Date.parse(windowStart ?? "") : -Infinity;
  const displayEnd = bounded ? Date.parse(windowEnd ?? "") : Infinity;
  if (bounded && (displayEndReason === "wind" || displayEndReason === "forecast")) {
    return { start, end: displayEnd, cutoff: displayEnd, cause: displayEndReason };
  }
  const tide = Date.parse(currentConditionsEnd ?? "");
  const cutoff = Number.isFinite(tide) ? tide : displayEndReason === "tide" ? displayEnd : Infinity;
  return { start, end: Math.min(displayEnd, cutoff), cutoff, cause: Number.isFinite(cutoff) ? "tide" : null };
}

export function ratingExpired(timing: WindowTiming, now: number, updatedAt?: string | null, isSkip = false): boolean {
  if (isSkip || !timing.cause || timing.cutoff <= timing.start) return false;
  return now >= timing.cutoff && !(Date.parse(updatedAt ?? "") > timing.cutoff);
}
