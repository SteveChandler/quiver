/**
 * @jest-environment node
 *
 * Every place that rates a beach gives the shared rating for the same hours.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";

const mockGetFeaturedBeaches = jest.fn();
const mockGetRatingBeaches = jest.fn();
const mockForecasts = jest.fn();

jest.mock("@/lib/data/server/featured-beaches", () => ({
  getFeaturedBeaches: (...args: unknown[]) => mockGetFeaturedBeaches(...args),
  getRatingBeaches: (...args: unknown[]) => mockGetRatingBeaches(...args),
  sortLandingFeaturedBeaches: (beaches: unknown) => beaches,
}));
jest.mock("@/lib/utils/forecast-service-utils", () => ({
  getBatchFreshForecastsFromCache: (...args: unknown[]) => mockForecasts(...args),
}));
jest.mock("@/lib/middleware/api-wrappers", () => ({
  ...jest.requireActual("@/lib/middleware/api-wrappers"),
  withRateLimit: (handler: unknown) => handler,
}));

import { GET } from "@/app/api/beaches/featured/route";
import { createAlertHourRater } from "@/lib/alerts/rate-alert-hour";
import { rateEventBeaches } from "@/lib/alerts/swell-events/regional-rating";
import type { InternalRegionEvent, RegionBuild } from "@/lib/alerts/swell-events/regional";
import { SAND_BEACH_SIZE_CAPS_FT } from "@/lib/data/sand-beach-size-caps";
import { scoreForecastSlots } from "@/app/api/forecasts/scored/[beachId]/route";
import { windWord } from "@/lib/domains/scoring/wind-word";
import { evaluateForecastVerdict } from "@/lib/alerts/canonical-forecast-verdict";
import { resolveRecommendationLabel } from "@/lib/services/discovery/recommendation-label";
import { isStrongWind } from "@/lib/domains/scoring/strong-wind";
import { buildSurfWindowRecommendations } from "@/lib/recommendations/surf-window-recommendations";
import { buildOutlookDays } from "@/lib/services/discovery/swell-outlook-days";
import { scoreWindowConditionScore } from "@/lib/services/discovery/window-selector";
import { pickBestRatedHour, rateForecastHour } from "@/lib/services/discovery/window-selector/hour-rating";
import { aggregateDayForecasts } from "@/lib/utils/horizon-strip-utils";
import { calculateDayScore } from "@/lib/utils/regional-forecast-utils";
import { scoreLabel } from "@/lib/utils/score-color-utils";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

const [CAPPED_ID, CAP_FT] = Object.entries(SAND_BEACH_SIZE_CAPS_FT)[0];
const NOW = new Date("2026-05-01T15:00:00Z");

const beach = {
  id: CAPPED_ID, name: "Sandbar", slug: "sandbar", lat: 32.8, lon: -117.2, timezone: "America/Los_Angeles",
  break_type: "beach", skill_level: "intermediate", aspect_deg: 270, wind_offshore_deg: 90, wind_offshore_tol_deg: 45,
  preferred_tide_ft_min: 1, preferred_tide_ft_max: 5,
} as unknown as Beach;

function row(overrides: Partial<EnhancedForecastEntity> = {}): EnhancedForecastEntity {
  return {
    id: "row", beach_id: CAPPED_ID, forecast_at: "2026-05-01T18:00:00Z", forecast_date: "2026-05-01",
    wave_height: "3 ft", wave_period: "13s", swell_1_height: "3 ft", swell_1_period: "13s", swell_1_direction: "W",
    wind_speed: "4 mph", wind_direction: "E", tide_height: "3 ft", tide_status: "Rising",
    confidence_score: 80, data_source: "NOAA_NWS",
    ...overrides,
  } as EnhancedForecastEntity;
}

const EVENT = {
  key: "e", kind: "swell", source: "forecast", directionDeg: 270, arrivalAt: "2026-05-01T12:00:00Z",
  peakAt: "2026-05-01T18:00:00Z", fadeAt: "2026-05-02T12:00:00Z", peakLocalDate: "2026-05-01",
} as unknown as InternalRegionEvent;

function eventRating(rated: Beach, rows: EnhancedForecastEntity[], skill: "intermediate" | "advanced") {
  const build = {
    timezone: "America/Los_Angeles", events: [EVENT], rowsByBeach: { [rated.id]: rows },
    beaches: [{ ...rated, punchiness: null, ratingBeach: rated }],
  } as unknown as RegionBuild;
  return rateEventBeaches(build, EVENT, [rated.id], skill, NOW).get(rated.id);
}

const CASES: Array<[string, Partial<EnhancedForecastEntity>]> = [
  ["a clean day", {}],
  ["a day too big for the sandbar", { wave_height: `${CAP_FT + 0.5} ft`, swell_1_height: `${CAP_FT + 0.5} ft` }],
  ["strong side-shore wind", { wind_speed: "17 mph", wind_direction: "S" }],
  ["strong offshore wind", { wind_speed: "23 mph", wind_direction: "E" }],
  ["a tide far outside the beach's range", { tide_height: "7 ft" }],
  ["a tide just outside the beach's range", { tide_height: "5.3 ft" }],
];

// "Mixed", "rough" and "weak" hours that still score high: a call must not hold them under their own bar.
const WORD_CASES: Array<[string, Partial<EnhancedForecastEntity>]> = [
  ...CASES,
  ["a short-period day", { wave_period: "9s", swell_1_period: "9s" }],
  ["a small short-period day", { wave_height: "1.8 ft", swell_1_height: "1.8 ft", wave_period: "7s", swell_1_period: "7s" }],
  ["a day at a poor tide inside the range", { tide_height: "5 ft", tide_status: "Falling" }],
  ["light onshore wind", { wind_speed: "6 mph", wind_direction: "W" }],
];
const WORDS = { EPIC: "Worth it", GOOD: "Worth it", FAIR: "Maybe", RIDEABLE: "Maybe", MEH: "Skip" };
const VERDICTS = { EPIC: "go", GOOD: "go", FAIR: "maybe", RIDEABLE: "maybe", MEH: "no" };

describe("one rating", () => {
  beforeAll(() => jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate"] }));
  afterAll(() => jest.useRealTimers());

  it.each(CASES)("rates %s the same on every surface", async (_name, overrides) => {
    const rows = [row(overrides)];
    const beginner = rateForecastHour(rows[0], beach, "beginner");
    const intermediate = rateForecastHour(rows[0], beach, "intermediate");

    expect(calculateDayScore(rows, beach)).toBe(beginner);
    expect(aggregateDayForecasts(rows, beach, { skillLevel: "intermediate" })[0].score).toBe(intermediate);

    mockGetFeaturedBeaches.mockResolvedValue({ beaches: [{ id: CAPPED_ID, name: "Sandbar" }], isNearby: false });
    mockGetRatingBeaches.mockResolvedValue(new Map([[CAPPED_ID, beach]]));
    mockForecasts.mockResolvedValue(new Map([[CAPPED_ID, { forecasts: rows }]]));
    const featured = await (await GET(new NextRequest("http://localhost/api/beaches/featured"))).json();
    expect(featured.data.beaches[0].score ?? 0).toBe(beginner);

    expect(eventRating(beach, rows, "intermediate")?.label).toBe(scoreLabel(intermediate));
    expect(scoreForecastSlots(rows, beach, "intermediate")[0].compositeScore).toBe(intermediate);

    const outlook = buildOutlookDays({ rows, beach, now: NOW, horizonDays: 1, skillLevel: "intermediate", boardClasses: [] });
    expect(outlook?.[0].score).toBe(intermediate);

    const rateAlertHour = createAlertHourRater({
      rows: rows as never, beach: beach as never, surfer: { skillLevel: "intermediate", sizeClasses: null }, hourly: false, tideSamples: [],
    });
    expect(rateAlertHour({ forecast_at: rows[0].forecast_at } as never)).toBe(intermediate / 100);
  });

  it.each(WORD_CASES)("words %s by its score, in calls and in pushes", (_name, overrides) => {
    const forecast = row(overrides);
    const score = scoreWindowConditionScore(forecast, beach, "intermediate");
    expect(resolveRecommendationLabel({ beach, forecast, score }).label).toBe(WORDS[scoreLabel(score)]);

    const push = { forecast, beach, experienceLevel: "intermediate", timezone: "America/Los_Angeles", now: NOW, candidateIdPrefix: "t" };
    expect(evaluateForecastVerdict(push).verdict).toBe(VERDICTS[scoreLabel(score)]);
    expect(evaluateForecastVerdict({ ...push, goChecks: { boardClasses: [] } }).verdict).toBe(VERDICTS[scoreLabel(score)]);
  });

  it("covers a GOOD hour whose conditions read as mixed", () => {
    const forecast = row({ wave_period: "9s", swell_1_period: "9s" });
    const score = scoreWindowConditionScore(forecast, beach, "intermediate");
    expect(scoreLabel(score)).toBe("GOOD");
    expect(resolveRecommendationLabel({ beach, forecast, score }).character?.category).toBe("medium-mixed");
  });

  it.each(CASES)("rates the best window of %s with the shared rating", (_name, overrides) => {
    const rows = [row(overrides)];
    const [window] = buildSurfWindowRecommendations({ beach, forecasts: rows }, { now: NOW, userSkill: "intermediate" }).recommendations;
    expect(window?.score).toBe(scoreWindowConditionScore(rows[0], beach, "intermediate"));
  });

  it("says blown out exactly when strong wind makes the hour a skip", () => {
    for (const direction of [90, 135, 180, 270]) {
      for (const mph of [0, 3, 6, 10, 14, 15, 18, 21, 22, 30]) {
        const held = isStrongWind(mph, direction, beach);
        const score = rateForecastHour(row({ wind_speed: `${mph} mph`, wind_direction: null, wind_direction_deg: direction }), beach, "intermediate");
        expect(windWord(mph, direction, beach) === "blown out").toBe(held);
        expect(held && score > 39).toBe(false);
      }
    }
  });

  it("makes an hour a skip once the tide is over a quarter foot outside the beach's range", () => {
    const rate = (tide_height: string | null, rated = beach) => rateForecastHour(row({ tide_height }), rated, "intermediate");
    expect(rate("3 ft")).toBeGreaterThanOrEqual(70);
    expect(rate("5.2 ft")).toBeGreaterThanOrEqual(70);
    expect(rate("5.3 ft")).toBe(39);
    expect(rate("0.7 ft")).toBe(39);
    expect(rate("-0.5 ft")).toBe(39);
    expect(rate(null)).toBeGreaterThanOrEqual(70);
    expect(rate("7 ft", { ...beach, preferred_tide_ft_min: null, preferred_tide_ft_max: null } as Beach)).toBeGreaterThanOrEqual(40);
  });
});

// A place that calls the base formula itself skips the strong-wind, tide and close-out limits.
// Rate an hour with `rateForecastHour`, or a surf window with `scoreWindowConditionScore`.
describe("the base formula", () => {
  const ROOT = process.cwd();
  const ALLOWED = ["lib/scoring/native-condition-score.ts", "lib/services/discovery/window-selector/window-scorer.ts"];

  function sourceFiles(dir: string): string[] {
    return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "node_modules" ? [] : sourceFiles(path);
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
    });
  }

  it("is called only by the shared rating", () => {
    const callers = ["app", "actions", "components", "hooks", "lib"].flatMap(sourceFiles)
      .filter((path) => /\bscoreNative\w+/.test(readFileSync(join(ROOT, path), "utf8")));
    expect(callers.sort()).toEqual(ALLOWED);
  });
});

describe("swell event reasons", () => {
  const [smallCapId, smallCapFt] = Object.entries(SAND_BEACH_SIZE_CAPS_FT).sort((a, b) => a[1] - b[1])[0];

  it("says a beach over its own size limit is closing out, in light wind and under 8 ft", () => {
    const wave = `${smallCapFt + 1} ft`;
    expect(eventRating({ ...beach, id: smallCapId }, [row({ beach_id: smallCapId, wave_height: wave, swell_1_height: wave })], "advanced"))
      .toMatchObject({ label: "MEH", reason: "closing out" });
  });

  it("says strong offshore wind is blown out", () => {
    expect(eventRating(beach, [row({ wind_speed: "23 mph" })], "intermediate")).toMatchObject({ label: "MEH", reason: "blown out" });
  });
});

describe("swell event tide reason", () => {
  it("says the tide is wrong when the tide made the beach a skip", () => {
    expect(eventRating(beach, [row({ tide_height: "7 ft" })], "intermediate")).toMatchObject({ label: "MEH", reason: "wrong tide" });
  });
});

describe("pickBestRatedHour", () => {
  const weak = row({ id: "weak", wave_height: "0.3 ft" });

  it("picks the highest-rated hour", () => {
    expect(pickBestRatedHour([weak, row({ id: "best", wave_height: "2 ft" })], beach)?.forecast.id).toBe("best");
  });

  it("never rates a FALLBACK row", () => {
    const synthetic = row({ id: "synthetic", data_source: "FALLBACK" });
    expect(pickBestRatedHour([weak, synthetic], beach)?.forecast.id).toBe("weak");
    expect(pickBestRatedHour([synthetic], beach)).toBeNull();
  });

  it("prefers daylight hours, and uses night hours only when there are no others", () => {
    const night = row({ id: "night", forecast_at: "2026-05-01T09:00:00Z" });
    const afternoon = row({ id: "afternoon", forecast_at: "2026-05-01T21:00:00Z", wind_speed: "9 mph", wind_direction: "W" });
    const pick = (rows: EnhancedForecastEntity[]) => pickBestRatedHour(rows, beach, "intermediate", "America/Los_Angeles")?.forecast.id;
    expect(pick([night, afternoon])).toBe("afternoon");
    expect(pick([night])).toBe("night");
  });
});
