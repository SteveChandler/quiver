/**
 * A beach's headline as its own page shows it: height, time and general call
 * from one selected row of the page's public report. Every surface that repeats
 * a beach's headline (city hubs, the /forecast top spots) reads it here.
 *
 * @module lib/utils/beach-page-headline
 */

import { getSurfCallVerdictCall } from "@/components/forecast/score-band-call";
import { formatBeachDateTime, formatTimeRangeInTimezone } from "@/lib/utils/date-time";
import {
  selectPublicDecisionWindow,
  selectPublicGeneralCall,
  selectPublicHeadlineWaveHeight,
  type PublicPresentCall,
} from "@/lib/utils/public-forecast-facts";
import { SCORE_THRESHOLDS, type ScoreLabel } from "@/lib/utils/score-color-utils";
import { isWindowOutranked, ratingExpired, untimedCallLabel, windowTiming } from "@/lib/utils/today-window-line";
import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";

export interface BeachPageHeadline {
  /** The page headline height, e.g. "2-3 ft". */
  waveHeight: string;
  /** The page's best window, "Now" when the page names none, or the selected row time when there is no window; "Tomorrow …" when the page shows tomorrow. Null when the page prints no time. */
  timeLabel: string | null;
  /** The window the page names, with its own rating when that differs from `callLabel`; null when the page names none. */
  bestWindowLabel: string | null;
  /** The page's general call word; null when the page shows none. */
  callLabel: ScoreLabel | null;
  /** The score of the call in `callLabel`, used only to order beaches with the same word. */
  pageScore: number | null;
  isTomorrow: boolean;
  /** Valid time of the selected row (ISO). */
  selectedRowTime: string | null;
  /** True when the selected row is the page's current-conditions row. */
  isCurrentConditionsRow: boolean;
}

interface BeachPageReport {
  report: SurfCallResult | null;
  forecastContext: ForecastRecommendationContext | null;
  isTomorrow: boolean;
  presentCall?: PublicPresentCall | null;
}

/**
 * The headline from a `getSpotSurfReportPublic` result, as the page's answer
 * card prints it. Null when the page prints no height. A report with no
 * forecast context (a held call, no selected row) still prints its general
 * call and the report's height, with no time; a surface that must show a
 * time drops a headline whose `timeLabel` is null.
 */
export function selectBeachPageHeadline(
  result: BeachPageReport,
  beach: { id: string; timezone?: string | null },
  now: Date = new Date(),
): BeachPageHeadline | null {
  const context = result.forecastContext;
  // The page's general call (components/beach-detail/public-forecast-answer.tsx), same arguments.
  const generalCall = selectPublicGeneralCall(result.report, result.presentCall);
  // With no context the page prints its deck only for the general call.
  if (!context && !generalCall) return null;

  const waveHeight = selectPublicHeadlineWaveHeight(context, result.report);
  if (!waveHeight) return null;

  const timezone = beach.timezone ?? context?.timezone ?? "UTC";
  const window = selectPublicDecisionWindow(context, result.report);
  const timing = windowTiming({
    windowStart: window.start,
    windowEnd: window.end,
    displayEndReason: context?.displayEndReason,
    currentConditionsEnd: result.report?.currentConditionsEnd,
  });
  const expired = !result.isTomorrow && ratingExpired(
    timing, now.getTime(), result.report?.updatedAt, (generalCall?.present ?? generalCall)?.verdict === "NO",
  );
  const selectedRowTime = context?.selectedRowTime ?? null;
  const windowRange = formatTimeRangeInTimezone(window.start, window.end, timezone);
  const windowLabel = generalCall ? getSurfCallVerdictCall(generalCall.verdict, generalCall.score).label : null;
  const present = result.isTomorrow ? null : generalCall?.present ?? null;
  const presentLabel = present ? getSurfCallVerdictCall(present.verdict, present.score).label : null;
  // The page drops a skip, an ended window, one that rates below the hour in progress,
  // and an open window while that hour is a skip.
  // The list can be some minutes old, so it prints the range, never minutes left.
  const isSkippedNow = present?.verdict === "NO" && now.getTime() >= Date.parse(window.start ?? "");
  const isNamed =
    generalCall?.verdict !== "NO" &&
    (result.isTomorrow ||
      (now.getTime() < Date.parse(window.end ?? "") && !isSkippedNow && !isWindowOutranked(windowLabel, presentLabel)));
  const ownLabel = presentLabel && windowLabel !== presentLabel ? ` · ${windowLabel}` : "";
  const bestWindowLabel = windowRange && isNamed ? `${windowRange}${ownLabel}` : null;
  const time =
    bestWindowLabel ??
    (!result.isTomorrow && (windowRange || context?.currentConditionsEndStatus === "unknown")
      ? untimedCallLabel(context?.currentConditionsEndStatus, presentLabel, result.report?.currentConditionsEnd)
      : null) ??
    (selectedRowTime ? formatBeachDateTime(selectedRowTime, timezone, "h:mm a") : null);

  return {
    waveHeight,
    timeLabel: expired ? null : result.isTomorrow && time ? `Tomorrow ${time}` : time,
    bestWindowLabel: expired ? null : bestWindowLabel,
    callLabel: expired ? null : presentLabel ?? windowLabel,
    pageScore: expired ? null : (present ?? generalCall)?.score ?? null,
    isTomorrow: result.isTomorrow,
    selectedRowTime,
    isCurrentConditionsRow: context?.source === "current_conditions",
  };
}

/** The page's current row can be the next slot; only a started row today is "now". */
export function isBeachPageHeadlineNow(headline: BeachPageHeadline, now: Date): boolean {
  const selectedRowMs = Date.parse(headline.selectedRowTime ?? "");
  return headline.isCurrentConditionsRow && !headline.isTomorrow && selectedRowMs <= now.getTime();
}

const callRank = (label: ScoreLabel | null): number => (label ? SCORE_THRESHOLDS[label] : -1);

/** Best page call first, then the page's score. A beach the page gives no call goes last. */
export function compareBeachPageCalls(
  left: Pick<BeachPageHeadline, "callLabel" | "pageScore">,
  right: Pick<BeachPageHeadline, "callLabel" | "pageScore">,
): number {
  return callRank(right.callLabel) - callRank(left.callLabel) || (right.pageScore ?? -1) - (left.pageScore ?? -1);
}
