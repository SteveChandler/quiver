/**
 * @jest-environment node
 */

import { NextRequest } from "next/server";
import type { Beach } from "@/types/database";
import type { PersonalizedForecastWindow } from "@/types/personalization";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type { WeekScoutServiceDependencies } from "@/lib/services/discovery/week-scout";
import type { ResolvedMajorEventHold } from "@/lib/recommendations/major-event-hold/types";

const BEACH_ID = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-09-10T20:40:00.000Z");
const SHIFTED_NOW = new Date("2026-09-10T23:10:00.000Z");
// At NOW the latest past row is PAST_AT; the row nearest the start of the
// 20:00Z hour is CURRENT_AT. Every "now" producer must read CURRENT_AT.
const PAST_AT = "2026-09-10T18:00:00.000Z";
const CURRENT_AT = "2026-09-10T21:00:00.000Z";
const NEXT_AT = "2026-09-11T00:00:00.000Z";

const beach = {
  id: BEACH_ID,
  name: "Contract Beach",
  slug: "contract-beach",
  lat: 32.75,
  lon: -117.25,
  city: "San Diego",
  state: "CA",
  country: "USA",
  region: "Southern California",
  timezone: "America/Los_Angeles",
  is_private: false,
  recommendation_eligible: true,
  skill_level: "intermediate",
  break_type: "beach",
  swell_window_center_deg: 200,
  swell_window_halfwidth_deg: 30,
  wind_offshore_deg: 90,
  wind_offshore_tol_deg: 45,
  shoaling_factors: null,
} as unknown as Beach;

function forecast(localHour: number, day = 10): EnhancedForecastEntity {
  const utcHour = localHour + 7;
  const forecastAt = new Date(Date.UTC(2026, 8, day, utcHour)).toISOString();
  const isCurrent = forecastAt === CURRENT_AT;
  return {
    id: `${BEACH_ID}:${forecastAt}`,
    beach_id: BEACH_ID,
    forecast_at: forecastAt,
    forecast_date: `2026-09-${String(day).padStart(2, "0")}`,
    forecast_time: `${String(localHour).padStart(2, "0")}:00:00`,
    wave_height: "3 ft",
    wave_period: "9s",
    wave_direction: "W",
    swell_1_height: "3 ft",
    swell_1_period: "9s",
    swell_1_direction: "W",
    swell_2_height: null,
    swell_2_period: null,
    swell_2_direction: null,
    wind_wave_height: null,
    wind_wave_period: null,
    wind_wave_direction: null,
    wave_height_om: null,
    wave_direction_om: null,
    swell_height_om: isCurrent ? 0.68 : null,
    swell_period_om: isCurrent ? 6.9 : null,
    swell_direction_om: isCurrent ? 209 : null,
    wind_speed: "4 mph",
    // Edge of the offshore cone, so direction adds and takes nothing.
    wind_direction: "SE",
    wind_direction_deg: 135,
    water_temp: "67",
    tide_height: "3.0 ft",
    tide_status: "Rising",
    confidence_score: 82,
    data_source: "NOAA_NWS",
    created_at: "2026-09-10T11:30:00.000Z",
    updated_at: "2026-09-10T11:30:00.000Z",
  } as EnhancedForecastEntity;
}

const fullDay = [5, 8, 11, 14, 17, 20, 23]
  .map((hour) => forecast(hour))
  .concat([forecast(5, 11), forecast(8, 11)]);
let rows = fullDay;
const currentRow = rows.find((row) => row.forecast_at === CURRENT_AT)!;
const sunTimes = new Map([[BEACH_ID, {
  sunrises: [new Date("2026-09-10T13:30:00.000Z")],
  sunsets: [new Date("2026-09-11T02:05:00.000Z")],
}]]);

function queryFor(table: string) {
  let upperBound: string | null = null;
  const query: any = {
    select: jest.fn(() => query),
    eq: jest.fn(() => query),
    neq: jest.fn(() => query),
    is: jest.fn(() => query),
    in: jest.fn(() => query),
    gte: jest.fn(() => query),
    lt: jest.fn(() => query),
    lte: jest.fn((_column: string, value: string) => {
      upperBound = value;
      return query;
    }),
    order: jest.fn(() => query),
    abortSignal: jest.fn(() => query),
    limit: jest.fn(() => query),
    maybeSingle: jest.fn(async () => {
      if (table === "beaches") return { data: { id: BEACH_ID }, error: null };
      if (table === "tide_forecasts") return { data: null, error: null };
      if (table !== "enhanced_forecasts") return { data: null, error: null };
      const eligible = rows.filter((row) => !upperBound || row.forecast_at <= upperBound);
      return { data: eligible.at(-1) ?? null, error: null };
    }),
    then: jest.fn((resolve: (value: unknown) => unknown) => {
      const data = table === "enhanced_forecasts"
        ? rows
        : table === "beaches"
          ? [beach]
          : table === "sun_times"
            ? [{
                beach_id: BEACH_ID,
                sunrise_utc: "2026-09-10T13:30:00.000Z",
                sunset_utc: "2026-09-11T02:05:00.000Z",
              }]
            : [];
      return Promise.resolve(resolve({ data, error: null }));
    }),
  };
  return query;
}

const mockSupabase = {
  from: jest.fn((table: string) => queryFor(table)),
  rpc: jest.fn((name: string) => ({
    abortSignal: function () { return this; },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({
    data: name === "get_bulk_forecast_decision_context" ? {
      beaches: [beach],
      profile: null,
      boards: [],
      sun_times: [{
        beach_id: BEACH_ID,
        sunrise_utc: "2026-09-10T13:30:00.000Z",
        sunset_utc: "2026-09-11T02:05:00.000Z",
      }],
      personalization: null,
      water_quality: {},
    } : [],
    error: null,
    })),
  })),
};
const mockBatchFetchForecasts = jest.fn(async () => ({
  successful: [{ beach, forecasts: rows }],
  failed: [],
  staleCount: 0,
}));
let mockHolds: ResolvedMajorEventHold[] = [];
const mockEvaluateHolds = jest.fn(async ({ candidates, profileExperience }: {
  candidates: readonly unknown[]; profileExperience: unknown;
}) => {
  const { evaluateMajorEventHoldCandidates } = jest.requireActual<
    typeof import("@/lib/recommendations/major-event-hold/service")
  >("@/lib/recommendations/major-event-hold/service");
  return evaluateMajorEventHoldCandidates(
    { candidates, profileExperience, mode: "enforce", asOf: NOW },
    { resolveHolds: async () => ({ state: "resolved", holds: mockHolds }), audit: jest.fn() },
  );
});

jest.mock("@/lib/flags/tide-swing", () => ({
  ...jest.requireActual("@/lib/flags/tide-swing"),
  isHourlyBridgeEnabledFor: jest.fn(() => false),
}));
jest.mock("@/lib/services/tide-series-loader", () => ({
  loadTideSeriesByBeach: jest.fn(async () => new Map()),
}));

jest.mock("@/lib/middleware/api-wrappers", () => {
  const actual = jest.requireActual("@/lib/api-utils");
  return {
    withAuth: (handler: (request: NextRequest, context: unknown) => Promise<Response>) =>
      (request: NextRequest) => handler(request, { supabase: mockSupabase, user: null, params: {} }),
    withRateLimit: (handler: (request: NextRequest) => Promise<Response>) => handler,
    withNoStore: (handler: (request: NextRequest) => Promise<Response>) => handler,
    createErrorResponse: actual.createErrorResponse,
    createSuccessResponse: actual.createSuccessResponse,
    createValidationError: actual.createValidationError,
    handleApiError: actual.handleApiError,
    validateOrError: actual.validateOrError,
  };
});
jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(() => mockSupabase),
}));
jest.mock("@/lib/services/forecast/v5-display-gate", () => ({
  applyV51DisplayOverrideToForecasts: jest.fn(async (value: unknown[]) => value),
}));
jest.mock("@/lib/utils/forecast-service-utils", () => ({
  readLatestForecastMetadata: jest.fn(async () => ({
    missing: false,
    stale: false,
    dataSource: "NOAA_NWS",
    lastUpdated: "2026-09-11T01:30:00.000Z",
    reason: null,
  })),
  getStalenessDetails: jest.fn(() => ({ threshold: 12 })),
}));
jest.mock("@/lib/utils/forecast-server-utils", () => ({ updateBeachForecast: jest.fn() }));
jest.mock("@/lib/profile/skill-level", () => ({
  getProfileExperienceLevel: jest.fn(async () => "intermediate"),
}));
jest.mock("@/lib/services/discovery", () => ({ getBatchSunTimes: jest.fn(async () => sunTimes) }));
jest.mock("@/lib/services/discovery/candidate-pool-builder", () => ({
  CANDIDATE_POOL_LIMIT: 60,
  MAX_CANDIDATE_RADIUS_MILES: 100,
  buildCandidatePool: jest.fn(async () => ({
    candidates: [beach],
    preferredWaveSize: null,
    userSkillLevel: "intermediate",
    preferredBreakType: null,
  })),
}));
jest.mock("@/lib/services/discovery/forecast-batch-fetcher", () => ({
  batchFetchForecasts: () => mockBatchFetchForecasts(),
}));
jest.mock("@/lib/services/preference-learning-service", () => ({
  getUserSurfPreferences: jest.fn(async () => null),
}));
jest.mock("@/lib/services/beach-query-service", () => ({
  getFavoriteBeachesFromDb: jest.fn(async () => ({ success: true, data: [] })),
}));
jest.mock("@/lib/services/discovery/personalization-layer", () => ({
  fetchPersonalizationContext: jest.fn(async () => null),
  calculatePersonalizationBonus: jest.fn(() => ({
    affinityBonus: 0,
    personalizationBonus: 0,
    reasons: [],
  })),
}));
jest.mock("@/lib/services/discovery/similarity-layer", () => ({
  ...jest.requireActual("@/lib/services/discovery/similarity-layer"),
  applySimilarityLayer: jest.fn(async ({ recommendations }: { recommendations: unknown[] }) => ({
    recommendations,
    diagnostics: [],
  })),
}));
jest.mock("@/lib/services/discovery/response-formatter", () => {
  const actual = jest.requireActual("@/lib/services/discovery/response-formatter");
  return { ...actual, enrichWithPhotos: jest.fn(async (recommendations: unknown[]) => recommendations) };
});
jest.mock("@/lib/recommendations/selection", () => ({
  rankBeaches: jest.fn(async (candidates: unknown[]) => candidates),
}));
jest.mock("@/lib/recommendations/major-event-hold/service", () => ({
  evaluateMajorEventHoldCandidates: (input: unknown) => mockEvaluateHolds(input as never),
}));
jest.mock("@/lib/utils/timezone-utils.server", () => ({
  getTimezoneFromCoords: jest.fn(() => "America/Los_Angeles"),
}));
jest.mock("@/lib/logger", () => ({
  createContextLogger: jest.fn(() => ({
    debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(),
  })),
}));

import { GET as getCurrentForecast } from "@/app/api/forecasts/current/route";
import { isHourlyBridgeEnabledFor } from "@/lib/flags/tide-swing";
import { resolveCanonicalSessionDecisionContext } from "@/lib/recommendations/canonical-decision/service";
import { bulkForecastHandler } from "@/app/api/forecasts/bulk/route";
import { buildForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import { resolveDisplaySwell } from "@/lib/domains/conditions/display-swell";
import { resolveRecommendationLabel } from "@/lib/services/discovery/recommendation-label";
import { discoverSurfSpots } from "@/lib/services/discovery/surf-discovery-orchestrator";
import { generateWeekScoutForecast } from "@/lib/services/discovery/week-scout";
import { selectBeachDayWindows, withDisplayWindow } from "@/lib/services/discovery/window-authority";
import { selectBestWindows, scoreWindowConditionScore } from "@/lib/services/discovery/window-selector";
import { beachToSpotProfile, createDiscoveryScoringEngine, scoreBeachWithEngine } from "@/lib/domains/scoring";
import { rerankHero } from "@/lib/services/discovery/hero-ranking";
import { formatDisplaySwellPeriod } from "@/lib/domains/conditions/display-swell";
import { degreeToCardinal } from "@/lib/utils/geo-utils";

type ProducerResults = Awaited<ReturnType<typeof runProducers>>;
type CurrentProducerResults = Awaited<ReturnType<typeof runCurrentProducers>>;

function weekScoutDependencies(now: Date): WeekScoutServiceDependencies {
  const engine = createDiscoveryScoringEngine();
  return {
    now,
    fetchBeaches: jest.fn(async () => [beach]),
    fetchForecasts: jest.fn(async () => new Map([[BEACH_ID, rows]])),
    fetchSunTimes: jest.fn(async () => sunTimes),
    fetchRankingContext: jest.fn(async () => ({
      implicitPrefs: null, learnedPrefs: null, affinityMap: new Map(), implicitWeight: 0,
    })),
    fetchSkill: jest.fn(async () => "intermediate"),
    fetchMatchEvidence: jest.fn(async () => new Map()),
    calculatePersonalizationBonus: jest.fn(() => ({ affinityBonus: 0, personalizationBonus: 0, reasons: [] })),
    selectBestWindows,
    scoreWindowCondition: (row, candidate, skill, boardClasses) =>
      scoreWindowConditionScore(row, candidate, skill, null, boardClasses),
    scoreBeach: (candidate, row, options) => scoreBeachWithEngine(engine, candidate, row, options),
    beachToSpotProfile,
    rankWindows: rerankHero,
  };
}

async function runProducers(now: Date) {
  jest.setSystemTime(now);
  const currentResponse = await getCurrentForecast(new NextRequest(
    `http://localhost/api/forecasts/current?beachId=${BEACH_ID}`,
  ));
  const bulkResponse = await bulkForecastHandler(
    new NextRequest(`http://localhost/api/forecasts/bulk?beachIds=${BEACH_ID}`),
    { supabase: mockSupabase as never, user: null, params: {} },
  );
  expect(currentResponse.status).toBe(200);
  expect(bulkResponse.status).toBe(200);
  const [currentBody, bulkBody, nowDiscovery, bestDiscovery] = await Promise.all([
    currentResponse.json(),
    bulkResponse.json(),
    discoverSurfSpots("contract-user", {
      discoveryMode: "now", includeBeachIds: [BEACH_ID], userLocation: beach, throwOnFailure: true,
    }),
    discoverSurfSpots("contract-user", {
      discoveryMode: "best-window", includeBeachIds: [BEACH_ID], userLocation: beach, throwOnFailure: true,
    }),
  ]);
  const authority = selectBeachDayWindows({
    forecasts: rows, beach, userPrefs: null, sunTimesCache: sunTimes, now,
    localDate: "2026-09-10", userSkillLevel: "intermediate",
  });
  const weekScout = await generateWeekScoutForecast("contract-user", {
    candidateBeachIds: [BEACH_ID], localTimezone: beach.timezone!, startLocalDate: "2026-09-10", dayCount: 1,
  } as never, weekScoutDependencies(now));
  const bestRecommendation = bestDiscovery.recommendations[0];
  return {
    current: currentBody.data.current as EnhancedForecastEntity,
    bulk: bulkBody.data,
    nowRecommendation: nowDiscovery.recommendations[0],
    bestRecommendation,
    bestDiscovery,
    nowContext: buildForecastRecommendationContext({
      beach, forecasts: [nowDiscovery.recommendations[0].forecast],
      window: nowDiscovery.recommendations[0].window, now,
    })!,
    bestWindowContext: buildForecastRecommendationContext({
      beach, forecasts: [bestRecommendation.forecast], window: bestRecommendation.window, now,
    })!,
    authority,
    weekScout: weekScout.days[0],
  };
}

async function runCurrentProducers(now: Date) {
  jest.setSystemTime(now);
  const [currentResponse, bulkResponse, discovery] = await Promise.all([
    getCurrentForecast(new NextRequest(
      `http://localhost/api/forecasts/current?beachId=${BEACH_ID}`,
    )),
    bulkForecastHandler(
      new NextRequest(`http://localhost/api/forecasts/bulk?beachIds=${BEACH_ID}`),
      { supabase: mockSupabase as never, user: null, params: {} },
    ),
    discoverSurfSpots("contract-user", {
      discoveryMode: "now", includeBeachIds: [BEACH_ID], userLocation: beach, throwOnFailure: true,
    }),
  ]);
  expect(currentResponse.status).toBe(200);
  expect(bulkResponse.status).toBe(200);
  return {
    current: (await currentResponse.json()).data.current as EnhancedForecastEntity,
    bulk: (await bulkResponse.json()).data,
    recommendation: discovery.recommendations[0],
  };
}

describe("surf authority producer contract", () => {
  let result: ProducerResults;
  let shifted: CurrentProducerResults;

  beforeAll(async () => {
    jest.useFakeTimers({ now: NOW });
    result = await runProducers(NOW);
    shifted = await runCurrentProducers(SHIFTED_NOW);
  });

  beforeEach(() => jest.setSystemTime(NOW));
  afterEach(() => {
    rows = fullDay;
    mockHolds = [];
    jest.mocked(isHourlyBridgeEnabledFor).mockReturnValue(false);
  });
  afterAll(() => jest.useRealTimers());

  describe("current row", () => {
    it("keeps current, bulk, and discovery on the row nearest the current hour", () => {
      const bulkAt = result.bulk.displayForecasts[BEACH_ID].forecastAt;
      expect({
        current: result.current.forecast_at,
        bulk: bulkAt,
        discovery: result.nowRecommendation.forecast.forecast_at,
      }).toEqual({ current: CURRENT_AT, bulk: CURRENT_AT, discovery: CURRENT_AT });
      // Negative control: no producer reads the latest past row or the slot after.
      const read = [result.current.forecast_at, bulkAt, result.nowRecommendation.forecast.forecast_at];
      expect(read).not.toContain(PAST_AT);
      expect(read).not.toContain(NEXT_AT);
    });

    it("moves every current-row producer together after the next row becomes current", () => {
      const bulkAt = shifted.bulk.displayForecasts[BEACH_ID].forecastAt;
      expect({
        current: shifted.current.forecast_at,
        bulk: bulkAt,
        discovery: shifted.recommendation.forecast.forecast_at,
      }).toEqual({ current: NEXT_AT, bulk: NEXT_AT, discovery: NEXT_AT });
      expect([shifted.current.forecast_at, bulkAt, shifted.recommendation.forecast.forecast_at])
        .not.toContain(CURRENT_AT);
    });
  });

  describe("display swell", () => {
    it("uses the same offshore tuple everywhere", () => {
      const direct = resolveDisplaySwell(currentRow, { centerDeg: 200, halfwidthDeg: 30 });
      expect(direct.source).toBe("offshore");
      expect({
        bulk: result.bulk.displaySwell[BEACH_ID],
        nowContext: {
          period: result.nowContext.swellPeriod,
          direction: result.nowContext.swellDirection,
        },
      }).toEqual({
        bulk: direct,
        nowContext: {
          period: formatDisplaySwellPeriod(direct.periodSeconds),
          direction: degreeToCardinal(direct.directionDeg!),
        },
      });
      // Negative control: none of the named-partition values (3 ft / 9s / W) leak through.
      expect(result.bulk.displaySwell[BEACH_ID]).not.toMatchObject({ periodSeconds: 9 });
      expect(result.nowContext.swellPeriod).not.toBe("9s");
      expect(result.nowContext.swellDirection).not.toBe("W");
    });

    it("resolves the best-window context swell from its own forecast row", () => {
      const direct = resolveDisplaySwell(
        result.bestRecommendation.forecast,
        { centerDeg: 200, halfwidthDeg: 30 },
      );
      expect(result.bestWindowContext.swellPeriod).toBe(formatDisplaySwellPeriod(direct.periodSeconds));
      expect(result.bestWindowContext.swellDirection).toBe(degreeToCardinal(direct.directionDeg!));
    });
  });

  describe("verdict", () => {
    it("shares one recommendation label", () => {
      const direct = resolveRecommendationLabel({
        beach, forecast: currentRow, score: result.bulk.conditionScores[BEACH_ID],
      }).label;
      expect(result.bulk.recommendationLabels[BEACH_ID]).toBe(direct);
      expect(result.nowRecommendation.recommendationLabel).toBe(direct);
    });
  });

  describe("now window", () => {
    it("keeps the NOW call before last light when the nearest slot starts after dark", async () => {
      // 19:02 PDT, before the 19:05 sunset; the 20:00 PDT row is nearest the 19:00 hour.
      const dusk = new Date("2026-09-11T02:02:00.000Z");
      try {
        jest.setSystemTime(dusk);
        const discovery = await discoverSurfSpots("contract-user", {
          discoveryMode: "now", includeBeachIds: [BEACH_ID], userLocation: beach, throwOnFailure: true,
        });
        const recommendation = discovery.recommendations[0];
        expect(recommendation?.forecast.forecast_at).toBe("2026-09-11T03:00:00.000Z");
        expect(recommendation.window.start.getTime()).toBeLessThanOrEqual(dusk.getTime());
        expect(recommendation.window.end.getTime()).toBeGreaterThan(dusk.getTime());
        expect(recommendation.window.displayWindowEnd!.getTime())
          .toBeGreaterThan(recommendation.window.displayWindowStart!.getTime());
      } finally {
        jest.setSystemTime(NOW);
      }
    });

    it("shares display bounds between the now recommendation and the surf call context, ending by last light", () => {
      const window = result.nowRecommendation.window;
      expect(window.displayWindowStart).toBeInstanceOf(Date);
      expect(window.displayWindowEnd).toBeInstanceOf(Date);
      expect(result.nowContext.displayWindowStart).toBe(window.displayWindowStart!.toISOString());
      expect(result.nowContext.displayWindowEnd).toBe(window.displayWindowEnd!.toISOString());
      // Sunset 19:05 PDT plus the 20-minute last-light allowance.
      expect(window.displayWindowEnd!.getTime()).toBeLessThanOrEqual(Date.parse("2026-09-11T02:25:00.000Z"));
      // The raw end still drives the NOW open-window checks.
      expect(window.end.getTime()).toBeGreaterThan(NOW.getTime());
    });

    async function currentEnds(read: ProducerResults, scopedAt = CURRENT_AT) {
      const scoped = await discoverSurfSpots("contract-user", {
        forecastAt: scopedAt, includeBeachIds: [BEACH_ID], userLocation: beach, throwOnFailure: true,
      });
      // Legacy time/safety contracts stay intact, but newer clients do not
      // display a countdown reconstructed from these coarse fixtures.
      expect(scoped.recommendations[0].window.currentConditionsEndStatus).toBe('unknown');
      expect(read.nowRecommendation.window.currentConditionsEndStatus).toBe('unknown');
      expect(read.nowContext.currentConditionsEndStatus).toBe('unknown');
      return {
        scoped: scoped.recommendations[0].window.displayWindowEnd?.toISOString(),
        now: read.nowRecommendation.window.displayWindowEnd?.toISOString(),
        nowContext: read.nowContext.displayWindowEnd,
        best: read.bestRecommendation.window.currentConditionsEnd?.toISOString(),
        bestContext: read.bestWindowContext.currentConditionsEnd,
        day: read.authority.bestDayWindow?.currentConditionsEnd?.toISOString(),
        scout: read.weekScout.bestDayWindow?.currentConditionsEnd,
        bulk: read.bulk.todayHeadlines[BEACH_ID].currentConditionsEnd,
      };
    }

    // Installed apps read a ranked window's display pair as its band, so the band stays there.
    // Week Scout rows are live: a peak at the request instant anchors the band on the row start.
    function bandEnd(raw: { start: Date | string; end: Date | string; peakTime: Date | string }, now: Date, live = false): string {
      const window = {
        start: new Date(raw.start), end: new Date(raw.end), peakTime: new Date(raw.peakTime), timezone: beach.timezone,
      } as PersonalizedForecastWindow;
      const sun = sunTimes.get(BEACH_ID);
      const band = withDisplayWindow(window, sun);
      if (!live || window.peakTime!.getTime() !== now.getTime()) return band.displayWindowEnd.toISOString();
      const anchored = withDisplayWindow(window, sun, { ...window, peakTime: window.start });
      return anchored.displayWindowStart <= now && now < anchored.displayWindowEnd
        ? anchored.displayWindowEnd.toISOString()
        : band.displayWindowEnd.toISOString();
    }

    function expectRankedBandEnds(read: ProducerResults, now: Date, conditionsEnd: string): void {
      const day = read.authority.bestDayWindow!;
      const scout = read.weekScout.bestDayWindow!;
      const headline = read.bulk.todayHeadlines[BEACH_ID];
      // Bulk and the day authority select from the same stored rows.
      expect({ start: headline.windowStart, end: headline.windowEnd })
        .toEqual({ start: day.start.toISOString(), end: day.end.toISOString() });
      const bands = {
        best: bandEnd({ ...read.bestRecommendation.window, peakTime: read.bestRecommendation.window.peakTime! }, now),
        day: bandEnd(day, now),
        scout: bandEnd(scout, now, true),
      };
      expect(Object.values(bands)).not.toContain(conditionsEnd);
      expect({
        best: read.bestRecommendation.window.displayWindowEnd?.toISOString(),
        bestContext: read.bestWindowContext.displayWindowEnd,
        day: day.displayWindowEnd.toISOString(),
        scout: scout.displayWindowEnd,
        bulk: headline.displayWindowEnd,
      }).toEqual({ best: bands.best, bestContext: bands.best, day: bands.day, scout: bands.scout, bulk: bands.day });
    }

    it("keeps one end for the current row across NOW, scoped, ranked, bulk and Week Scout", async () => {
      const lastLight = "2026-09-11T02:25:00.000Z";
      const ends = await currentEnds(result);
      expect(ends).toEqual({
        scoped: lastLight, now: lastLight, nowContext: lastLight, best: lastLight, bestContext: lastLight,
        day: lastLight, scout: lastLight, bulk: lastLight,
      });
      expectRankedBandEnds(result, NOW, lastLight);
      expect(result.nowRecommendation.window.currentConditionsEnd?.toISOString()).toBe(lastLight);
      expect(result.nowContext.currentConditionsEnd).toBe(lastLight);
      expect(result.nowRecommendation.window.displayWindowStart?.toISOString()).toBe(CURRENT_AT);
      expect(result.bestRecommendation.window.end.getTime()).toBeLessThan(Date.parse(lastLight));
      expect(result.bestWindowContext.selectedWindowEnd).toBe(result.bestRecommendation.window.end.toISOString());
      // 13:52 PDT still maps to 14:00. The request peak moves while the end holds.
      const laterAt = new Date(NOW.getTime() + 12 * 60 * 1000);
      const later = await runProducers(laterAt);
      expect(await currentEnds(later)).toEqual(ends);
      expect(later.nowRecommendation.window.peakTime).toEqual(laterAt);
      expect(later.weekScout.bestDayWindow?.id).toBe(result.weekScout.bestDayWindow?.id);
    });

    it.each(["gap", "missing wind", "flat surf"])("ends at 17:00 PDT before last light with %s", async (reason) => {
      rows = reason === "gap"
        ? fullDay.filter((row) => row.forecast_time !== "20:00:00")
        : fullDay.map((row) => row.forecast_at === NEXT_AT
          ? { ...row, ...(reason === "missing wind" ? { wind_speed: null } : { wave_height: "0.2 ft" }) }
          : row);
      const read = await runProducers(NOW);
      expect(read.bestRecommendation.window.start).toEqual(new Date(CURRENT_AT));
      // The selector still puts its peak at 17:00 for the missing-wind case.
      expect(read.bestRecommendation.window.peakTime).toEqual(new Date(reason === "missing wind" ? NEXT_AT : CURRENT_AT));
      expect(await currentEnds(read)).toEqual({
        scoped: NEXT_AT, now: NEXT_AT, nowContext: NEXT_AT, best: NEXT_AT, bestContext: NEXT_AT,
        day: NEXT_AT, scout: NEXT_AT, bulk: NEXT_AT,
      });
      expectRankedBandEnds(read, NOW, NEXT_AT);
      expect(read.nowRecommendation.forecast.forecast_at).toBe(CURRENT_AT);
    });

    it("stops the display at a model gap inside the selected run without resampling it", async () => {
      const unavailable = { ...forecast(15), data_source: "FALLBACK" as const, wave_height: null };
      rows = [...fullDay, unavailable].sort((a, b) => a.forecast_at.localeCompare(b.forecast_at));
      const read = await runProducers(NOW);
      const end = unavailable.forecast_at;
      expect(await currentEnds(read)).toEqual({
        scoped: end, now: end, nowContext: end, best: end, bestContext: end,
        day: end, scout: end, bulk: end,
      });
      expectRankedBandEnds(read, NOW, end);
      expect(read.nowRecommendation.window.end).toEqual(result.nowRecommendation.window.end);
      expect(read.bestRecommendation.window.end).toEqual(result.bestRecommendation.window.end);
      expect(read.bestRecommendation.score).toBe(result.bestRecommendation.score);
      expect(read.weekScout.bestWindowId).toBe(result.weekScout.bestWindowId);
    });

    it.each(["discover", "week-scout", "both"])("shares the stored conditions end with hourly bridging on %s", async (surface) => {
      const now = new Date("2026-09-10T18:20:00.000Z"); // 11:20 PDT, scoped interpolation stops before 14:00.
      rows = fullDay.map((row) => row.forecast_at === NEXT_AT ? { ...row, wind_speed: "40 mph" } : row);
      jest.mocked(isHourlyBridgeEnabledFor).mockImplementation((name) => surface === "both" || name === surface);
      const read = await runProducers(now);
      const ends = await currentEnds(read, PAST_AT);
      expect(read.nowRecommendation.forecast.forecast_at).toBe(PAST_AT);
      expect(read.bestRecommendation.window.start).toEqual(new Date(PAST_AT));
      expect(read.weekScout.bestDayWindow?.start).toBe(PAST_AT);
      expect(ends).toEqual({
        scoped: NEXT_AT, now: NEXT_AT, nowContext: NEXT_AT, best: NEXT_AT, bestContext: NEXT_AT,
        day: NEXT_AT, scout: NEXT_AT, bulk: NEXT_AT,
      });
      expectRankedBandEnds(read, now, NEXT_AT);
    });

    it("keeps the synthetic current row when the stored grid maps the hour to 14:00", async () => {
      jest.mocked(isHourlyBridgeEnabledFor).mockReturnValue(true);
      rows = fullDay.map((row) => row.forecast_time === "20:00:00" ? { ...row, wind_speed: "40 mph" } : row);
      const read = await runProducers(NOW);
      const bridgedAt = "2026-09-10T20:00:00.000Z";
      expect(read.nowRecommendation.forecast.forecast_at).toBe(bridgedAt);
      expect(read.nowRecommendation.forecast.raw_forecast?.hourly_bridge).toEqual({
        from: PAST_AT, to: CURRENT_AT, t: expect.closeTo(2 / 3, 5), tide_source: "row_lerp",
      });
      expect(read.bulk.displayForecasts[BEACH_ID].forecastAt).toBe(CURRENT_AT);
      const lastLight = "2026-09-11T02:25:00.000Z";
      expect(await currentEnds(read, bridgedAt)).toEqual({
        scoped: lastLight, now: lastLight, nowContext: lastLight, best: lastLight, bestContext: lastLight,
        day: lastLight, scout: lastLight, bulk: lastLight,
      });
      expectRankedBandEnds(read, NOW, lastLight);
    });

    function holdInExtension(): ResolvedMajorEventHold {
      const validFrom = "2026-09-11T02:10:00.000Z";
      return {
        recordId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        holdId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        version: 1, status: "active", scopeBeachIds: [BEACH_ID], affectedCohorts: ["intermediate", "unknown"],
        validFrom, validUntil: "2026-09-11T02:20:00.000Z", expiresAt: "2026-09-11T02:20:00.000Z",
        action: "suppress_positive",
      };
    }

    it("applies a major-event hold inside only the extended portion of the ranked window", async () => {
      const original = result.weekScout.bestDayWindow!;
      mockHolds = [holdInExtension()];
      expect(Date.parse(original.end)).toBeLessThan(Date.parse(mockHolds[0].validFrom));
      expect(Date.parse(original.displayWindowEnd)).toBeLessThan(Date.parse(mockHolds[0].validFrom));
      expect(Date.parse(original.currentConditionsEnd!)).toBeGreaterThan(Date.parse(mockHolds[0].validFrom));
      const held = await runProducers(NOW);
      expect(held.weekScout.bestWindowId).toBeNull();
      expect(held.weekScout.windows.find((window) => window.id === original.id)).toMatchObject({
        start: original.start, end: original.end, displayWindowEnd: original.displayWindowEnd,
        conditionScore: null, rankingScore: null, verdict: null, rankedSpots: [],
      });
      expect(held.bulk.recommendationHolds[BEACH_ID]).toBe("major_event_hold");
      expect(held.bulk.conditionScores[BEACH_ID]).toBeUndefined();
      expect(held.bulk.todayHeadlines[BEACH_ID]).toBeUndefined();
      expect(held.bulk.displayForecasts[BEACH_ID]).toEqual(result.bulk.displayForecasts[BEACH_ID]);
    });

    it("withholds the canonical surf call when only its extension intersects a hold", async () => {
      const read = () => resolveCanonicalSessionDecisionContext({
        userId: "contract-user", profileExperience: "intermediate", anchorTime: NOW.toISOString(),
        candidateBeachIds: [BEACH_ID],
        scope: {
          kind: "plan_next_session", windowStart: NOW.toISOString(),
          windowEnd: "2026-09-11T20:40:00.000Z", timezone: beach.timezone!,
        },
        discoveryOptions: { userLocation: beach, includeBeachIds: [BEACH_ID] },
      }, { discoverSurfSpots: async () => result.bestDiscovery });
      const allowed = await read();
      expect(allowed.decision.selection?.candidateId).toBe(result.bestRecommendation.recommendationId);
      mockHolds = [holdInExtension()];
      const { window } = result.bestRecommendation;
      expect(window.end.getTime()).toBeLessThan(Date.parse(mockHolds[0].validFrom));
      expect(window.displayWindowEnd!.getTime()).toBeLessThan(Date.parse(mockHolds[0].validFrom));
      expect(window.currentConditionsEnd!.getTime()).toBeGreaterThan(Date.parse(mockHolds[0].validFrom));
      const held = await read();
      expect(held.decision).toMatchObject({ selection: null, verdict: "no", reasonCode: "major_event_hold" });
      expect(held.discovery.recommendationAvailability).toMatchObject({
        state: "none", reasonCode: "major_event_hold", expiresAt: mockHolds[0].expiresAt,
      });
    });
  });

  describe("dusk display before the raw start", () => {
    // 19:02 PDT, before the 19:05 sunset; the 20:00 PDT row is nearest the 19:00 hour.
    const dusk = new Date("2026-09-11T02:02:00.000Z");
    const rowAt = "2026-09-11T03:00:00.000Z";
    beforeEach(() => { jest.setSystemTime(dusk); });
    afterEach(() => { mockHolds = []; jest.setSystemTime(NOW); });

    it("withholds the scoped current surf call when a hold covers only its display before the row", async () => {
      const read = () => resolveCanonicalSessionDecisionContext({
        userId: "contract-user", profileExperience: "intermediate", anchorTime: dusk.toISOString(),
        candidateBeachIds: [BEACH_ID],
        scope: {
          kind: "plan_next_session", windowStart: dusk.toISOString(),
          windowEnd: "2026-09-12T02:02:00.000Z", timezone: beach.timezone!,
        },
        discoveryOptions: { userLocation: beach, includeBeachIds: [BEACH_ID], forecastAt: rowAt, throwOnFailure: true },
      });
      const allowed = await read();
      const window = allowed.discovery.recommendations[0].window;
      expect(window.start.toISOString()).toBe(rowAt);
      expect(window.displayWindowStart!.getTime()).toBeLessThanOrEqual(dusk.getTime());
      expect(window.displayWindowEnd!.getTime()).toBeLessThan(window.end.getTime());
      expect(allowed.decision.selection).not.toBeNull();
      mockHolds = [{
        recordId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        holdId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        version: 1, status: "active", scopeBeachIds: [BEACH_ID], affectedCohorts: ["intermediate", "unknown"],
        validFrom: "2026-09-11T02:05:00.000Z", validUntil: "2026-09-11T02:20:00.000Z",
        expiresAt: "2026-09-11T02:20:00.000Z", action: "suppress_positive",
      }];
      const held = await read();
      expect(held.decision).toMatchObject({ selection: null, verdict: "no", reasonCode: "major_event_hold" });
      expect(held.discovery.recommendationAvailability).toMatchObject({
        state: "none", reasonCode: "major_event_hold", expiresAt: "2026-09-11T02:20:00.000Z",
      });
    });
  });

  describe("best window", () => {
    it("shares display bounds across discovery, surf call, authority, and Week Scout", () => {
      const discoveryStart = result.bestRecommendation.window.displayWindowStart!.toISOString();
      const discoveryEnd = result.bestRecommendation.window.displayWindowEnd!.toISOString();
      expect(result.bestWindowContext.displayWindowStart).toBe(discoveryStart);
      expect(result.bestWindowContext.displayWindowEnd).toBe(discoveryEnd);
      expect(result.authority.bestDayWindow?.displayWindowStart.toISOString()).toBe(discoveryStart);
      expect(result.authority.bestDayWindow?.displayWindowEnd.toISOString()).toBe(discoveryEnd);
      expect(result.weekScout.bestDayWindow?.displayWindowStart).toBe(discoveryStart);
      expect(result.weekScout.bestDayWindow?.displayWindowEnd).toBe(discoveryEnd);
      expect(result.weekScout.bestDayWindow?.isBeachDayBest).toBe(true);
    });
  });
});
