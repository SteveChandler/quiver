/**
 * The beach page headline as other surfaces repeat it: a headline exists only
 * when the beach page itself prints an answer with a height.
 */

import { selectBeachPageHeadline } from "@/lib/utils/beach-page-headline";
import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";

const beach = { id: "beach-1", timezone: "America/Los_Angeles" };

function makeReport(overrides: Partial<SurfCallResult>): SurfCallResult {
  return {
    verdict: "YES",
    bestWindowStart: null,
    bestWindowEnd: null,
    windowMinutes: null,
    shortWindow: false,
    waveHeight: "3-4 ft",
    windDescription: null,
    windSpeed: null,
    windCompass: null,
    windType: null,
    tideDescription: null,
    tidePhase: null,
    tideHeight: null,
    nextTideType: null,
    nextTideAt: null,
    whySentence: "",
    forecastConfidence: 80,
    lowForecastConfidence: false,
    score: 75,
    peakTime: null,
    trendTags: [],
    updatedAt: "2026-12-08T16:00:00Z",
    ...overrides,
  } as SurfCallResult;
}

function makeContext(overrides: Partial<ForecastRecommendationContext>): ForecastRecommendationContext {
  return {
    selectedRowTime: "2026-12-08T17:00:00Z",
    waveHeight: null,
    waveHeightRangeLabel: null,
    timezone: "America/Los_Angeles",
    displayWindowStart: null,
    displayWindowEnd: null,
    source: "forecast",
    ...overrides,
  } as unknown as ForecastRecommendationContext;
}

describe("selectBeachPageHeadline", () => {
  it("gives the general call and the report height with no time when the report has no forecast context", () => {
    const headline = selectBeachPageHeadline(
      { report: makeReport({ waveHeight: "3-4 ft", score: 75 }), forecastContext: null, isTomorrow: false },
      beach,
    );

    expect(headline).toEqual({
      waveHeight: "3-4 ft",
      timeLabel: null,
      callLabel: "GOOD",
      pageScore: 75,
      isTomorrow: false,
      selectedRowTime: null,
      isCurrentConditionsRow: false,
    });
  });

  it("gives no headline when the page has a general call but no height", () => {
    const result = {
      report: makeReport({ waveHeight: null, score: 75 }),
      forecastContext: null,
      isTomorrow: false,
    };

    expect(selectBeachPageHeadline(result, beach)).toBeNull();
  });

  it("gives no headline when the forecast context and the report both have no height", () => {
    const result = {
      report: makeReport({ waveHeight: null, score: 60 }),
      forecastContext: makeContext({ waveHeight: null, waveHeightRangeLabel: null }),
      isTomorrow: false,
    };

    expect(selectBeachPageHeadline(result, beach)).toBeNull();
  });
});
