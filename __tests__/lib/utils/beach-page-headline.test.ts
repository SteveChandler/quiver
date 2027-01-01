/**
 * The beach page headline as other surfaces repeat it: a headline exists only
 * when the beach page itself prints an answer with a height.
 */

import {
  compareBeachPageCalls,
  isBeachPageHeadlineNow,
  selectBeachPageHeadline,
  type BeachPageHeadline,
} from "@/lib/utils/beach-page-headline";
import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import type { PublicPresentCall } from "@/lib/utils/public-forecast-facts";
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
      bestWindowLabel: null,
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

function headlineFor(
  report: SurfCallResult | null,
  forecastContext: ForecastRecommendationContext | null,
  isTomorrow = false,
  presentCall: PublicPresentCall | null = null,
  now = new Date("2026-12-08T15:00:00Z"),
): BeachPageHeadline {
  const headline = selectBeachPageHeadline({ report, forecastContext, isTomorrow, presentCall }, beach, now);
  if (!headline) throw new Error("expected a headline");
  return headline;
}

describe("selectBeachPageHeadline best window", () => {
  it("gives the page's best window range alone, and the time label the same range", () => {
    const headline = headlineFor(
      makeReport({}),
      makeContext({ displayWindowStart: "2026-12-08T16:00:00Z", displayWindowEnd: "2026-12-08T18:30:00Z" }),
    );

    expect(headline.bestWindowLabel).toEqual(expect.stringMatching(/8(:00)?\s?(AM)?.*10:30\s?AM/));
    expect(headline.timeLabel).toBe(headline.bestWindowLabel);
  });

  const window = { displayWindowStart: "2026-12-08T16:00:00Z", displayWindowEnd: "2026-12-08T18:30:00Z" };

  it("rates the hour in progress, and gives the window its own rating when that differs", () => {
    const headline = headlineFor(makeReport({ score: 75 }), makeContext(window), false, { verdict: "MAYBE", score: 58 });

    expect(headline).toMatchObject({ callLabel: "FAIR", pageScore: 58, bestWindowLabel: "8:00 AM–10:30 AM · GOOD" });
  });

  it("names no window that rates below the hour in progress", () => {
    const headline = headlineFor(makeReport({ verdict: "MAYBE", score: 58 }), makeContext(window), false, { verdict: "YES", score: 75 });

    expect(headline).toMatchObject({ callLabel: "GOOD", bestWindowLabel: null, timeLabel: "Now" });
  });

  it("names no skip window, and never says Now for tomorrow", () => {
    const skip = makeReport({ verdict: "NO", score: 30 });

    expect(headlineFor(skip, makeContext(window))).toMatchObject({ bestWindowLabel: null, timeLabel: "Now" });
    const tomorrow = headlineFor(skip, makeContext(window), true);
    expect(tomorrow.bestWindowLabel).toBeNull();
    expect(tomorrow.timeLabel).not.toMatch(/Now/);
  });

  it("names no open window while the hour in progress is a skip, as the page reads Now", () => {
    const skipNow = { verdict: "NO" as const, score: 30 };
    const open = headlineFor(makeReport({ score: 75 }), makeContext(window), false, skipNow, new Date("2026-12-08T17:00:00Z"));
    const ahead = headlineFor(makeReport({ score: 75 }), makeContext(window), false, skipNow);

    expect(open).toMatchObject({ bestWindowLabel: null, timeLabel: "Now" });
    expect(ahead.bestWindowLabel).toMatch(/^8:00 AM–10:30 AM/);
  });

  it("names no window that has ended", () => {
    const headline = headlineFor(makeReport({}), makeContext(window), false, null, new Date("2026-12-08T18:30:00Z"));

    expect(headline).toMatchObject({ bestWindowLabel: null, timeLabel: "Now" });
  });

  it("never describes an uncertain later session as Now before dawn", () => {
    const context = makeContext({ ...window, currentConditionsEndStatus: "unknown" });
    const headline = headlineFor(makeReport({ score: 75 }), context, false, null, new Date("2026-12-08T13:00:00Z"));
    expect(headline).toMatchObject({ bestWindowLabel: null, timeLabel: "Today" });
  });

  it("hides the window when wind samples cannot establish its end", () => {
    const context = makeContext({
      ...window, currentConditionsEndStatus: "unknown", selectedRowTime: "2026-12-09T00:00:00Z",
    });
    const present = { verdict: "MAYBE" as const, score: 57 };
    const headline = headlineFor(makeReport({}), context, false, present, new Date("2026-12-08T21:04:00Z"));
    expect(headline).toMatchObject({ bestWindowLabel: null, timeLabel: "Now", callLabel: "FAIR", pageScore: 57 });
  });

  it.each(["wind", "tide", "forecast"] as const)("withholds a cached %s rating until a post-cutoff report", (cause) => {
    const context = makeContext({ ...window, displayEndReason: cause });
    const now = new Date("2026-12-08T18:31:00Z");
    const stale = makeReport({ updatedAt: "2026-12-08T18:29:59Z" });
    expect(headlineFor(stale, context, false, null, now)).toMatchObject({
      bestWindowLabel: null, timeLabel: null, callLabel: null, pageScore: null,
    });
    const fresh = makeReport({ updatedAt: "2026-12-08T18:30:05Z" });
    expect(headlineFor(fresh, context, false, null, now).callLabel).not.toBeNull();
    expect(headlineFor(stale, makeContext(window), false, null, now).callLabel).not.toBeNull();
    expect(headlineFor(stale, context, false, { verdict: "NO", score: 20 }, now).pageScore).toBe(20);
  });

  it("gives no best window when the page prints only the selected row time", () => {
    const headline = headlineFor(makeReport({}), makeContext({ selectedRowTime: "2026-12-08T17:00:00Z" }));

    expect(headline.bestWindowLabel).toBeNull();
    expect(headline.timeLabel).not.toBeNull();
  });

  it("keeps the window without the Tomorrow prefix the time label carries", () => {
    const headline = headlineFor(
      makeReport({}),
      makeContext({ displayWindowStart: "2026-12-09T16:00:00Z", displayWindowEnd: "2026-12-09T18:30:00Z" }),
      true,
    );

    expect(headline.timeLabel).toBe(`Tomorrow ${headline.bestWindowLabel}`);
  });
});

describe("isBeachPageHeadlineNow", () => {
  const rowTime = "2026-12-08T17:00:00.000Z";

  it("marks a current row that starts exactly now as now", () => {
    const headline = headlineFor(
      makeReport({}),
      makeContext({ source: "current_conditions", selectedRowTime: rowTime }),
    );

    expect(isBeachPageHeadlineNow(headline, new Date(rowTime))).toBe(true);
    expect(isBeachPageHeadlineNow(headline, new Date(Date.parse(rowTime) - 1))).toBe(false);
  });

  it("never marks a tomorrow headline as now, even when its row time has passed", () => {
    const context = makeContext({ source: "current_conditions", selectedRowTime: "2026-12-08T08:00:00.000Z" });
    const now = new Date("2026-12-08T08:05:00.000Z");

    expect(isBeachPageHeadlineNow(headlineFor(makeReport({}), context, true), now)).toBe(false);
    expect(isBeachPageHeadlineNow(headlineFor(makeReport({}), context, false), now)).toBe(true);
  });

  it("does not mark a best-window row as now", () => {
    const now = new Date("2026-12-08T18:00:00.000Z");
    const windowRow = headlineFor(
      makeReport({}),
      makeContext({ source: "looking_ahead", selectedRowTime: "2026-12-08T16:00:00.000Z" }),
    );
    const currentRow = headlineFor(
      makeReport({}),
      makeContext({ source: "current_conditions", selectedRowTime: "2026-12-08T16:00:00.000Z" }),
    );

    expect(windowRow.isCurrentConditionsRow).toBe(false);
    expect(isBeachPageHeadlineNow(windowRow, now)).toBe(false);
    expect(isBeachPageHeadlineNow(currentRow, now)).toBe(true);
  });
});

describe("compareBeachPageCalls", () => {
  it("ranks the call word before the page score", () => {
    // The verdict clamps the word: a YES at 55 reads GOOD, a MAYBE at 69 reads FAIR.
    const good = headlineFor(makeReport({ verdict: "YES", score: 55 }), null);
    const fair = headlineFor(makeReport({ verdict: "MAYBE", score: 69 }), null);

    expect([good.callLabel, fair.callLabel]).toEqual(["GOOD", "FAIR"]);
    expect([fair, good].sort(compareBeachPageCalls)).toEqual([good, fair]);
    expect(compareBeachPageCalls(good, fair)).toBeLessThan(0);
  });

  it("orders a beach the page gives no call after a MEH beach", () => {
    const meh = headlineFor(makeReport({ verdict: "NO", score: 20 }), null);
    const noCall = headlineFor(null, makeContext({ waveHeight: "2-3 ft" }));

    expect(noCall.callLabel).toBeNull();
    expect([noCall, meh].sort(compareBeachPageCalls)).toEqual([meh, noCall]);
  });

  it("orders a beach with no page score after a scored beach with the same call word", () => {
    const noScore = headlineFor(makeReport({ verdict: "NO", score: null }), null);
    const scored = headlineFor(makeReport({ verdict: "NO", score: 20 }), null);

    expect([noScore.callLabel, scored.callLabel]).toEqual(["MEH", "MEH"]);
    expect(noScore.pageScore).toBeNull();
    expect([noScore, scored].sort(compareBeachPageCalls)).toEqual([scored, noScore]);
    expect([scored, noScore].sort(compareBeachPageCalls)).toEqual([scored, noScore]);
    expect(compareBeachPageCalls(noScore, scored)).toBeGreaterThan(0);
  });
});
