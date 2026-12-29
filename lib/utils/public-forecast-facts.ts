import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import { getSurfCallVerdictCall } from "@/components/forecast/score-band-call";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";
import { isBoundedWindow, isWindowOutranked } from "@/lib/utils/today-window-line";

const REPORT_FACT_KEYS = [
  "waveHeight",
  "windSpeed",
  "windCompass",
  "windType",
  "tideHeight",
  "tidePhase",
  "nextTideType",
  "forecastConfidence",
  "updatedAt",
  "currentConditionsEnd",
] as const satisfies readonly (keyof SurfCallResult)[];

const CONTEXT_FACT_KEYS = [
  "displayEndReason",
  "currentConditionsEndStatus",
  "localDate",
  "selectedRowTime",
  "waveHeight",
  "waveHeightRangeLabel",
  "swellPeriod",
  "swellDirection",
  "primarySwellHeight",
  "secondarySwellHeight",
  "secondarySwellPeriod",
  "secondarySwellDirection",
  "windSpeed",
  "windDirection",
  "primaryDataSource",
  "sourceDataUpdatedAt",
  "contributingSources",
  "timezone",
] as const satisfies readonly (keyof ForecastRecommendationContext)[];

export type PublicForecastReportFacts = Pick<
  SurfCallResult,
  (typeof REPORT_FACT_KEYS)[number]
>;

/**
 * The general call: computed without a user, so it is the same for every
 * surfer. Native shows this to guests as "General forecast".
 */
export type PublicGeneralCall = Pick<SurfCallResult, "verdict" | "score"> & {
  /** The server's reason for the call. */
  whySentence?: string;
  /** The same call for the hour in progress; the call itself rates the best window. */
  present?: PublicPresentCall | null;
};

export type PublicPresentCall = Pick<SurfCallResult, "verdict" | "score">;

export type PublicForecastContextFacts = Pick<
  ForecastRecommendationContext,
  (typeof CONTEXT_FACT_KEYS)[number]
>;

function pick<T, K extends keyof T>(source: T, keys: readonly K[]): Pick<T, K> {
  return Object.fromEntries(keys.map((key) => [key, source[key]])) as Pick<
    T,
    K
  >;
}

export function selectPublicForecastReportFacts(
  report: SurfCallResult | null,
): PublicForecastReportFacts | null {
  return report ? pick(report, REPORT_FACT_KEYS) : null;
}

/** Only pass a report computed without a user (`getSpotSurfReportPublic`). */
export function selectPublicGeneralCall(
  report: SurfCallResult | null,
  present?: PublicPresentCall | null,
): PublicGeneralCall | null {
  return report?.verdict
    ? {
        verdict: report.verdict,
        score: report.score,
        ...(report.whySentence ? { whySentence: report.whySentence } : {}),
        ...(present ? { present } : {}),
      }
    : null;
}

export function selectPublicForecastContextFacts(
  context: ForecastRecommendationContext | null,
): PublicForecastContextFacts | null {
  return context ? pick(context, CONTEXT_FACT_KEYS) : null;
}

/**
 * The beach page's headline height. Every surface that repeats a beach's
 * headline (the city hub) reads it here, so both show the same band.
 */
export function selectPublicHeadlineWaveHeight(
  context: Pick<ForecastRecommendationContext, "waveHeightRangeLabel" | "waveHeight"> | null | undefined,
  report: Pick<SurfCallResult, "waveHeight"> | null | undefined,
): string | null {
  return context?.waveHeightRangeLabel ?? context?.waveHeight ?? report?.waveHeight ?? null;
}

/**
 * The beach page's "Best window", from the same selection as its headline.
 * Start and end resolve as one pair, so a display start never meets a raw end.
 * Raw selector bounds can run to last light, so they stand in only when they
 * are no longer than a band.
 */
export function selectPublicDecisionWindow(
  context: Pick<ForecastRecommendationContext, "displayWindowStart" | "displayWindowEnd" | "currentConditionsEndStatus"> | null | undefined,
  report: Pick<SurfCallResult, "bestWindowStart" | "bestWindowEnd"> | null | undefined,
): { start: string | null; end: string | null } {
  if (context?.currentConditionsEndStatus === "unknown") return { start: null, end: null };
  if (context?.displayWindowStart && context.displayWindowEnd) {
    return { start: context.displayWindowStart, end: context.displayWindowEnd };
  }
  return report && isBoundedWindow(report.bestWindowStart, report.bestWindowEnd)
    ? { start: report.bestWindowStart, end: report.bestWindowEnd }
    : { start: null, end: null };
}

/** True when the general call's window is a skip or rates below the hour in progress, so no surface names it. */
export function isPublicWindowUnnamed(call: PublicGeneralCall | null): boolean {
  if (call?.verdict === "NO") return true;
  if (!call?.present) return false;
  return isWindowOutranked(
    getSurfCallVerdictCall(call.verdict, call.score).label,
    getSurfCallVerdictCall(call.present.verdict, call.present.score).label,
  );
}
