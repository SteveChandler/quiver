import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";
import { forecastWaveHeightRangeLabel } from "@/lib/formatters/forecast-wave-height-range";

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
] as const satisfies readonly (keyof SurfCallResult)[];

const CONTEXT_FACT_KEYS = [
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
export type PublicGeneralCall = Pick<SurfCallResult, "verdict" | "score">;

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
): PublicGeneralCall | null {
  return report?.verdict ? { verdict: report.verdict, score: report.score } : null;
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
  if (context?.waveHeightRangeLabel) return context.waveHeightRangeLabel;
  // A skip can arrive with no context; bracket the raw height the same way,
  // so the page never prints "5.1 ft" where its title says "5-6 ft".
  const raw = context?.waveHeight ?? report?.waveHeight ?? null;
  return forecastWaveHeightRangeLabel(raw) ?? raw;
}

/**
 * The beach page's "Best window", from the same selection as its headline.
 * Start and end resolve as one pair, so a display start never meets a raw end.
 */
export function selectPublicDecisionWindow(
  context: Pick<ForecastRecommendationContext, "displayWindowStart" | "displayWindowEnd"> | null | undefined,
  report: Pick<SurfCallResult, "bestWindowStart" | "bestWindowEnd"> | null | undefined,
): { start: string | null; end: string | null } {
  if (context?.displayWindowStart && context.displayWindowEnd) {
    return { start: context.displayWindowStart, end: context.displayWindowEnd };
  }
  return { start: report?.bestWindowStart ?? null, end: report?.bestWindowEnd ?? null };
}
