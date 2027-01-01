/**
 * @jest-environment node
 */

import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";
import { evaluateMajorEventHold } from "@/lib/recommendations/major-event-hold/evaluator";
import type { MajorEventHoldCandidate } from "@/lib/recommendations/major-event-hold/types";

jest.mock("server-only", () => ({}));

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(),
}));

jest.mock("@/lib/services/discovery", () => ({
  getBatchSunTimes: jest.fn(),
}));

jest.mock("@/lib/services/tide-series-loader", () => ({
  loadTideSeriesByBeach: jest.fn(),
}));

jest.mock("@/lib/services/forecast/today-headline", () => {
  const actual = jest.requireActual("@/lib/services/forecast/today-headline");
  return { ...actual, resolveTodayHeadline: jest.fn(actual.resolveTodayHeadline) };
});

jest.mock("@/lib/utils/timezone-utils.server", () => ({
  getTimezoneFromCoords: jest.fn(() => "America/Los_Angeles"),
}));

const mockCacheInputs: unknown[][] = [];
let mockRequestCache = new Map<string, unknown>();
jest.mock("react", () => ({
  ...jest.requireActual("react"),
  cache: (fn: (...args: string[]) => unknown) => (...args: string[]) => {
    mockCacheInputs.push(args);
    const key = JSON.stringify(args);
    if (!mockRequestCache.has(key)) mockRequestCache.set(key, fn(...args));
    return mockRequestCache.get(key);
  },
}));
const mockConnection = jest.fn().mockResolvedValue(undefined);
jest.mock("next/server", () => ({ connection: () => mockConnection() }));

const mockSelectBestWindow = jest.fn();
jest.mock("@/lib/services/discovery/window-selector", () => ({
  ...jest.requireActual("@/lib/services/discovery/window-selector"),
  selectBestWindow: (...args: unknown[]) => mockSelectBestWindow(...args),
}));

const mockEvaluateMajorEventHoldCandidates = jest.fn();
jest.mock("@/lib/recommendations/major-event-hold/service", () => ({
  evaluateMajorEventHoldCandidates: (...args: unknown[]) =>
    mockEvaluateMajorEventHoldCandidates(...args),
}));

const mockApplyV51DisplayOverrideToForecasts = jest.fn(
  async (
    forecasts: EnhancedForecastEntity[],
    _options: { enabled?: boolean },
  ): Promise<EnhancedForecastEntity[]> =>
    forecasts.map((item) => ({ ...item, wave_height: "6 ft" })),
);
jest.mock("@/lib/services/forecast/v5-display-gate", () => ({
  applyV51DisplayOverrideToForecasts: (
    forecasts: EnhancedForecastEntity[],
    options: { enabled?: boolean },
  ) => mockApplyV51DisplayOverrideToForecasts(forecasts, options),
}));

describe("spot surf report service", () => {
  const beachId = "11111111-1111-4111-8111-111111111111";
  const beach = {
    id: beachId,
    slug: "test-beach",
    name: "Test Beach",
    lat: 33.8,
    lon: -118.4,
    state: "California",
    city: "Los Angeles",
    max_wind_onshore_mph: 12,
    max_wind_any_mph: 18,
    swell_window_min_deg: 300,
    swell_window_max_deg: 45,
    shoaling_factors: { "0": 0.8, "90": 1.1 },
  } as unknown as Beach;
  const forecast: Partial<EnhancedForecastEntity> = {
    id: "forecast-1",
    beach_id: beachId,
    forecast_at: "2024-01-15T14:00Z",
    forecast_date: "2024-01-15",
    forecast_time: "14:00",
    wave_height: "4",
    wave_period: "12",
    swell_1_height: "4",
    swell_1_period: "12s",
    confidence_score: 80,
  };

  function setupDatabase(
    rows: Partial<EnhancedForecastEntity>[] = [forecast],
    error: { message: string; code: string } | null = null,
    pending?: Promise<never>,
  ): { gte: jest.Mock; lt: jest.Mock; dispatch: jest.Mock } {
    const response = { data: rows, error };
    const dispatch = jest.fn((
      resolve: (value: typeof response) => unknown,
      reject: (reason: unknown) => unknown,
    ) =>
      (pending ?? Promise.resolve(response)).then(resolve, reject),
    );
    const query = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      gte: jest.fn().mockReturnThis(),
      lt: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnValue({ then: dispatch }),
    };
    const { createSupabaseServiceRoleClient } = require("@/lib/supabase/server");
    (createSupabaseServiceRoleClient as jest.Mock).mockReturnValue({ from: jest.fn(() => query) });
    return { ...query, dispatch };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockCacheInputs.length = 0;
    mockRequestCache = new Map();
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2024-01-15T18:00:00Z"));
    const { getBatchSunTimes } = require("@/lib/services/discovery");
    (getBatchSunTimes as jest.Mock).mockResolvedValue(new Map([
      [beachId, { sunrises: [], sunsets: [new Date("2024-01-16T01:00:00Z")] }],
    ]));
    mockEvaluateMajorEventHoldCandidates.mockImplementation(
      async ({ candidates }: { candidates: Array<{ candidateId: string }> }) =>
        candidates.map(({ candidateId }) => ({
          candidateId,
          evaluation: {
            outcome: "allow",
            holdIds: [],
            holdEpoch: "surf-call-test-epoch",
          },
          recommendationAvailability: {
            state: "available",
            holdEpoch: "surf-call-test-epoch",
          },
        })),
    );
    mockSelectBestWindow.mockReturnValue({
      start: new Date("2024-01-15T22:00:00Z"),
      end: new Date("2024-01-16T00:00:00Z"),
      score: 80,
      waveHeight: "4",
      peakTime: new Date("2024-01-15T23:00:00Z"),
    });
  });

  afterEach(() => jest.useRealTimers());

  const tideBeach = { ...beach, preferred_tide_ft_min: 1, preferred_tide_ft_max: 5 };

  it("reads both days of tide and forecast data while sun times are pending and shares the tide series between headlines", async () => {
    const { dispatch } = setupDatabase([forecast, { ...forecast, forecast_at: "2024-01-16T17:00:00Z" }]);
    const { loadTideSeriesByBeach } = await import("@/lib/services/tide-series-loader");
    const { resolveTodayHeadline } = await import("@/lib/services/forecast/today-headline");
    const series = [{ ts: "2024-01-15T21:00:00Z", heightFt: 1.7979 }, { ts: "2024-01-15T22:00:00Z", heightFt: 0.226378 }];
    jest.mocked(loadTideSeriesByBeach).mockResolvedValueOnce(new Map([[beachId, series]]));
    const { getBatchSunTimes } = require("@/lib/services/discovery");
    let finishSunTimes!: () => void;
    (getBatchSunTimes as jest.Mock).mockReturnValueOnce(new Promise((resolve) => {
      finishSunTimes = () => resolve(new Map());
    }));
    const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");

    const report = getSpotSurfReportPublic(tideBeach);
    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(getBatchSunTimes).toHaveBeenCalledTimes(1);
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(loadTideSeriesByBeach).toHaveBeenCalledWith(
        expect.anything(), [beachId], "2024-01-15T08:00:00.000Z", "2024-01-17T08:00:00.000Z",
      );
    } finally {
      finishSunTimes();
      await report;
    }
    expect(loadTideSeriesByBeach).toHaveBeenCalledTimes(1);
    expect(resolveTodayHeadline).toHaveBeenCalledWith(expect.objectContaining({ horizonHours: 24, tideSeries: series }));
    expect(resolveTodayHeadline).toHaveBeenCalledWith(expect.objectContaining({ horizonHours: 48, tideSeries: series }));
  });

  it.each([
    ["missing", beach],
    ["partial", { ...beach, preferred_tide_ft_min: 1 }],
    ["any tide", { ...beach, preferred_tide_ft_min: -2, preferred_tide_ft_max: 8 }],
  ] as const)("skips the tide query for a %s preference", async (_case, input) => {
    setupDatabase();
    const { loadTideSeriesByBeach } = await import("@/lib/services/tide-series-loader");
    const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
    expect((await getSpotSurfReportPublic(input))?.report).toBeDefined();
    expect(loadTideSeriesByBeach).not.toHaveBeenCalled();
  });

  it("keeps the report and hourly rows if the tide series read fails", async () => {
    setupDatabase();
    const { loadTideSeriesByBeach } = await import("@/lib/services/tide-series-loader");
    jest.mocked(loadTideSeriesByBeach).mockRejectedValueOnce(new Error("tide unavailable"));
    const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const result = await getSpotSurfReportPublic(tideBeach);
      expect(loadTideSeriesByBeach).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith("[getRequestSurfReport] Tide series unavailable", { beachId, message: "tide unavailable" });
      expect(result?.report).toBeDefined();
      expect(result?.hourlyForecasts).toEqual([expect.objectContaining({ forecast_at: forecast.forecast_at })]);
    } finally {
      warn.mockRestore();
    }
  });

  it("returns no report when sun times fail while the forecast query is in flight", async () => {
    let rejectForecast!: (error: Error) => void;
    const forecastPending = new Promise<never>((_, reject) => { rejectForecast = reject; });
    const { dispatch } = setupDatabase([], null, forecastPending);
    const { getBatchSunTimes } = require("@/lib/services/discovery");
    let rejectSunTimes!: (error: Error) => void;
    (getBatchSunTimes as jest.Mock).mockReturnValueOnce(new Promise((_, reject) => {
      rejectSunTimes = reject;
    }));
    const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    const unhandledRejection = jest.fn();
    process.on("unhandledRejection", unhandledRejection);

    try {
      const report = getSpotSurfReportPublic(beach);
      await jest.advanceTimersByTimeAsync(0);
      expect(dispatch).toHaveBeenCalledTimes(1);
      rejectSunTimes(new Error("Sun times unavailable"));
      await expect(report).resolves.toBeNull();
      expect(mockEvaluateMajorEventHoldCandidates).not.toHaveBeenCalled();
      rejectForecast(new Error("Forecast read failed after sun times"));
      await jest.advanceTimersByTimeAsync(0);
      expect(errorLog).toHaveBeenCalledTimes(1);
      expect(errorLog).toHaveBeenCalledWith("[getSpotSurfReportPublic] Error:", {
        beachId,
        message: "Sun times unavailable",
      });
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(unhandledRejection).not.toHaveBeenCalled();
    } finally {
      errorLog.mockRestore();
      process.off("unhandledRejection", unhandledRejection);
    }
  });

  it("deduplicates one render but reads the next revision and clock on the next request", async () => {
    setupDatabase([{ ...forecast, forecast_at: "2024-01-15T23:00:00Z", updated_at: "2024-01-15T17:00:00Z" }]);
    const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
    const first = await getSpotSurfReportPublic(beach);
    setupDatabase([{ ...forecast, forecast_at: "2024-01-15T23:00:00Z", updated_at: "2024-01-15T18:01:00Z" }]);
    jest.setSystemTime(new Date("2024-01-15T18:02:00Z"));
    const sameRequest = await getSpotSurfReportPublic({ ...beach, description: "other projection" } as Beach);
    expect(sameRequest).toBe(first);
    expect(mockApplyV51DisplayOverrideToForecasts).toHaveBeenCalledTimes(1);
    expect(mockEvaluateMajorEventHoldCandidates).toHaveBeenCalledTimes(1);

    mockRequestCache = new Map(); // React discards its memoization between requests.
    const nextRequest = await getSpotSurfReportPublic(beach);
    expect(nextRequest?.forecastContext?.sourceDataUpdatedAt).toBe("2024-01-15T18:01:00Z");
    expect(first?.forecastContext?.sourceDataUpdatedAt).toBe("2024-01-15T17:00:00Z");
    expect(nextRequest?.report.updatedAt).toBe("2024-01-15T18:02:00.000Z");
    expect(first?.report.updatedAt).toBe("2024-01-15T18:00:00.000Z");
    expect(mockApplyV51DisplayOverrideToForecasts).toHaveBeenCalledTimes(2);
    expect(mockEvaluateMajorEventHoldCandidates).toHaveBeenCalledTimes(2);
  });

  it("shares a failed safety evaluation within one render and retries on the next request", async () => {
    setupDatabase();
    mockEvaluateMajorEventHoldCandidates.mockRejectedValueOnce(new Error("Safety lookup unavailable"));
    const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const reports = await Promise.all([getSpotSurfReportPublic(beach), getSpotSurfReportPublic(beach)]);
      expect(reports).toEqual([null, null]);
      expect(mockEvaluateMajorEventHoldCandidates).toHaveBeenCalledTimes(1);

      mockRequestCache = new Map();
      const recovered = await getSpotSurfReportPublic(beach);
      expect(recovered?.report.recommendationAvailability.state).toBe("available");
      expect(mockEvaluateMajorEventHoldCandidates).toHaveBeenCalledTimes(2);
    } finally {
      errorLog.mockRestore();
    }
  });

  it("does not retain a successful report through source failure or cache that failure after recovery", async () => {
    const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
    setupDatabase();
    expect((await getSpotSurfReportPublic(beach))?.forecastContext).toEqual(expect.objectContaining({ beachId }));
    mockRequestCache = new Map();
    setupDatabase([], { message: "Source unavailable", code: "503" });
    const failed = await getSpotSurfReportPublic(beach);
    expect(failed?.forecastContext).toBeNull();
    expect(failed?.hourlyForecasts).toEqual([]);
    expect(failed?.report.bestWindowStart).toBeNull();
    mockRequestCache = new Map();
    setupDatabase([{ ...forecast, forecast_at: "2024-01-15T23:00:00Z", updated_at: "2024-01-15T18:03:00Z" }]);
    expect((await getSpotSurfReportPublic(beach))?.forecastContext?.sourceDataUpdatedAt).toBe("2024-01-15T18:03:00Z");
  });

  it("advances the beach-local date after midnight on the next request", async () => {
    setupDatabase([
      { ...forecast, forecast_at: "2024-01-15T23:00:00Z" },
      { ...forecast, forecast_at: "2024-01-16T10:00:00Z" },
    ]);
    mockSelectBestWindow.mockReturnValue(null);
    const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
    jest.setSystemTime(new Date("2024-01-16T07:59:00Z"));
    const { getBatchSunTimes } = require("@/lib/services/discovery");
    expect((await getSpotSurfReportPublic(beach))?.hourlyForecasts).toEqual([expect.objectContaining({ forecast_at: "2024-01-15T23:00:00Z" })]);
    expect(getBatchSunTimes).toHaveBeenLastCalledWith([beachId], ["2024-01-15", "2024-01-16"]);
    mockRequestCache = new Map();
    jest.setSystemTime(new Date("2024-01-16T08:01:00Z"));
    const nextDay = await getSpotSurfReportPublic(beach);
    expect(getBatchSunTimes).toHaveBeenLastCalledWith([beachId], ["2024-01-16", "2024-01-17"]);
    expect(nextDay?.hourlyForecasts).toEqual([expect.objectContaining({ forecast_at: "2024-01-16T10:00:00Z" })]);
  });

  it.each([
    ["2024-01-15T18:00:00Z", "2024-01-15", "2024-01-16", "2024-01-15T08:00:00.000Z", "2024-01-17T08:00:00.000Z"],
    ["2026-11-01T07:30:00Z", "2026-11-01", "2026-11-02", "2026-11-01T07:00:00.000Z", "2026-11-03T08:00:00.000Z"],
    ["2026-03-08T07:30:00Z", "2026-03-07", "2026-03-08", "2026-03-07T08:00:00.000Z", "2026-03-09T07:00:00.000Z"],
  ])("reads both complete beach-local days, including DST boundaries, at %s", async (clock, today, tomorrow, start, end) => {
    jest.setSystemTime(new Date(clock));
    const query = setupDatabase([]);
    const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
    const { getBatchSunTimes } = require("@/lib/services/discovery");
    await getSpotSurfReportPublic(beach);
    expect(getBatchSunTimes).toHaveBeenLastCalledWith([beachId], [today, tomorrow]);
    expect(query.gte).toHaveBeenCalledWith("forecast_at", start);
    expect(query.lt).toHaveBeenCalledWith("forecast_at", end);
  });

  it("lets Next interrupt static generation instead of caching a fallback", async () => {
    const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
    const interruption = new Error("Dynamic server usage");
    mockConnection.mockRejectedValueOnce(interruption);
    await expect(getSpotSurfReportPublic(beach)).rejects.toBe(interruption);
    expect(mockCacheInputs).toEqual([]);
  });

  it("returns null without a beach id", async () => {
    const { getSpotSurfReportPublic } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    await expect(getSpotSurfReportPublic({ ...beach, id: undefined } as unknown as Beach)).resolves.toBeNull();
  });

  it("builds the public report during the request", async () => {
    setupDatabase();
    const { getSpotSurfReportPublic } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    const result = await getSpotSurfReportPublic(beach);

    expect(result).not.toBeNull();
    expect(result?.report.userTier).toBeNull();
    expect(result?.report.skillSource).toBeNull();
    expect(result?.report.isCalibrated).toBe(true);
    expect(mockConnection).toHaveBeenCalledTimes(1);
    expect(result?.hourlyForecasts).toEqual([
      expect.objectContaining({ forecast_at: forecast.forecast_at }),
    ]);
    expect(mockSelectBestWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        userPrefs: null,
        userSkillLevel: "beginner",
        beach: expect.objectContaining({
          max_wind_onshore_mph: 12,
          max_wind_any_mph: 18,
          swell_window_min_deg: 300,
          swell_window_max_deg: 45,
          shoaling_factors: { "0": 0.8, "90": 1.1 },
        }),
      }),
    );
  });

  it("uses canonical beach input for cache keys", async () => {
    setupDatabase();
    const { getSpotSurfReportPublic } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    await getSpotSurfReportPublic({
      ...beach,
      description: "ignored projection field",
    } as unknown as Beach);

    expect(JSON.parse(mockCacheInputs[0][0] as string)).toEqual(expect.objectContaining({
        id: beachId,
        max_wind_any_mph: 18,
        swell_window_min_deg: 300,
        shoaling_factors: { "0": 0.8, "90": 1.1 },
      }));
    expect(JSON.parse(mockCacheInputs[0][0] as string)).not.toHaveProperty("description");
  });

  it("applies the V5 display projection before selecting a window", async () => {
    setupDatabase();
    const { getSpotSurfReportPublic } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    await getSpotSurfReportPublic(beach);

    expect(mockApplyV51DisplayOverrideToForecasts).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ wave_height: "4" })]),
      { enabled: true },
    );
    expect(mockSelectBestWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        forecasts: expect.arrayContaining([
          expect.objectContaining({ wave_height: "6 ft" }),
        ]),
      }),
    );
  });

  it("passes sun times to recommendation selection and applies the hold boundary", async () => {
    setupDatabase();
    const { getBatchSunTimes } = require("@/lib/services/discovery");
    const { getSpotSurfReportPublic } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    const sunTimes = await getBatchSunTimes([beachId], ["2024-01-15", "2024-01-16"]);
    const result = await getSpotSurfReportPublic(beach);

    expect(mockSelectBestWindow).toHaveBeenCalledWith(
      expect.objectContaining({ sunTimesCache: sunTimes }),
    );
    expect(mockEvaluateMajorEventHoldCandidates).toHaveBeenCalledWith(
      {
        candidates: [
          {
            candidateId:
              `surf-call:${beachId}:2024-01-15T22:00:00.000Z:2024-01-16T00:00:00.000Z`,
            beachId,
            startsAt: "2024-01-15T22:00:00.000Z",
            endsAt: "2024-01-16T00:00:00.000Z",
          },
        ],
        profileExperience: null,
      },
    );
    expect(result?.report.userTier).toBeNull();
    expect(result?.report.tiers).toBeNull();
    expect(result?.report.recommendationAvailability).toEqual({
      state: "available",
      holdEpoch: "surf-call-test-epoch",
    });
  });

  it("checks and shows the bounded window, with no current conditions end, when the next row reads the same", async () => {
    const start = "2024-01-15T18:00:00.000Z";
    const end = "2024-01-15T20:00:00.000Z";
    const nextRow = "2024-01-15T21:00:00.000Z";
    setupDatabase([start, nextRow].map((forecast_at) => ({
      ...forecast, id: forecast_at, forecast_at, forecast_time: forecast_at.slice(11, 16),
      wind_speed: "4 mph", wind_direction: "E",
    })));
    mockSelectBestWindow.mockReturnValueOnce({
      start: new Date(start), end: new Date(end), peakTime: new Date("2024-01-15T19:00:00Z"),
      waveHeight: "4", score: 80, timezone: "America/Los_Angeles",
    });
    const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
    const result = await getSpotSurfReportPublic(beach);
    expect(mockEvaluateMajorEventHoldCandidates).toHaveBeenCalledWith({
      candidates: [{ candidateId: `surf-call:${beachId}:${start}:${end}`, beachId, startsAt: start, endsAt: end }, {
        candidateId: `surf-call-present:${beachId}:${start}`, beachId, startsAt: start, endsAt: "2024-01-15T21:00:00.000Z",
      }],
      profileExperience: null,
    });
    expect(result?.report.bestWindowEnd).toBe(end);
    expect(result?.forecastContext).toMatchObject({ selectedWindowEnd: end, displayWindowEnd: end });
    expect(result?.forecastContext).not.toHaveProperty("currentConditionsEnd");
  });

  describe("the source row for the public headline", () => {
    const source = {
      ...forecast, forecast_at: "2024-01-15T18:00:00.000Z", forecast_time: "18:00",
      wind_speed: "6 mph", wind_direction: "E", wind_direction_deg: 90,
      tide_height: "3.2", tide_status: "Falling",
    };
    const later = {
      ...forecast, id: "later", forecast_at: "2024-01-15T21:00:00.000Z", forecast_time: "21:00",
      wind_speed: "30 mph", wind_direction: "W", wind_direction_deg: 270,
      tide_height: "-1", tide_status: "Rising",
    };
    const window = {
      start: new Date(source.forecast_at), end: new Date("2024-01-15T23:00:00Z"),
      peakTime: new Date("2024-01-15T19:37:00Z"), waveHeight: "6 ft", confidence: 90, score: 85,
      timezone: "America/Los_Angeles",
    };

    it("keeps the selected grade, wind and tide as the clock gets closer to a worse row outside the display band", async () => {
      jest.setSystemTime(window.peakTime);
      setupDatabase([source, later]);
      mockSelectBestWindow.mockImplementationOnce(({ forecasts }: { forecasts: EnhancedForecastEntity[] }) => ({
        ...window, sourceForecast: forecasts[0],
      }));
      const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
      const result = await getSpotSurfReportPublic({ ...beach, wind_offshore_deg: 90 });

      expect(result?.report).toMatchObject({
        verdict: "YES", windSpeed: "6 mph", windCompass: "E", tideHeight: "3.2ft", tidePhase: "falling",
      });
      expect(result?.forecastContext).toMatchObject({
        selectedRowTime: source.forecast_at, windSpeed: "6 mph", windDirection: "E",
      });
      const displayEnd = Date.parse(result?.forecastContext?.displayWindowEnd ?? "");
      expect(displayEnd).toBeGreaterThan(window.peakTime.getTime());
      expect(displayEnd).toBeLessThan(Date.parse(later.forecast_at));
      expect(result?.hourlyForecasts).toEqual([
        expect.objectContaining({ forecast_at: source.forecast_at, wind_speed: "6 mph" }),
        expect.objectContaining({ forecast_at: later.forecast_at, wind_speed: "30 mph", tide_status: "Rising" }),
      ]);
    });

    it.each([
      ["missing", undefined],
      ["invalid", { ...later, forecast_at: "invalid" }],
      ["from another beach", { ...later, beach_id: "another-beach" }],
      ["outside the selected window", { ...later, forecast_at: "2024-01-15T15:00:00.000Z" }],
    ] as const)("uses the available grid when the selector source is %s", async (_case, sourceForecast) => {
      setupDatabase([source]);
      mockSelectBestWindow.mockReturnValueOnce({ ...window, sourceForecast });
      const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
      const result = await getSpotSurfReportPublic(beach);
      expect(result?.forecastContext).toMatchObject({ selectedRowTime: source.forecast_at, windSpeed: "6 mph" });
      expect(result?.report).toMatchObject({ windSpeed: "6 mph", tidePhase: "falling" });
    });

    it("keeps tomorrow's selected conditions separate from its earlier rows", async () => {
      jest.setSystemTime(new Date("2024-01-14T18:00:00Z"));
      setupDatabase([source, later]);
      mockSelectBestWindow.mockImplementationOnce(({ forecasts }: { forecasts: EnhancedForecastEntity[] }) => ({
        ...window, peakTime: new Date(later.forecast_at), sourceForecast: forecasts[1],
      }));
      const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
      const result = await getSpotSurfReportPublic(beach);
      expect(result?.isTomorrow).toBe(true);
      expect(result?.forecastContext?.selectedRowTime).toBe(later.forecast_at);
      expect(result?.report).toMatchObject({ windSpeed: "30 mph", tidePhase: "rising" });
    });
  });

  describe("the call for the hour in progress", () => {
    const start = "2024-01-15T21:00:00.000Z";
    const rows = ["2024-01-15T18:00:00.000Z", start].map((forecast_at, index) => ({
      ...forecast, id: forecast_at, forecast_at, forecast_time: forecast_at.slice(11, 16),
      wind_speed: index === 0 ? "25 mph" : "4 mph", wind_direction: index === 0 ? "W" : "E",
    }));

    async function readPage(pageRows = rows): Promise<{ report: { score: number | null }; presentCall?: { score: number | null } | null } | null> {
      setupDatabase(pageRows);
      mockSelectBestWindow.mockReturnValueOnce({
        start: new Date(start), end: new Date("2024-01-15T23:00:00.000Z"), peakTime: new Date(start),
        waveHeight: "4", score: 80, timezone: "America/Los_Angeles",
      });
      const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
      return getSpotSurfReportPublic(beach);
    }

    it("rates the present row, not the later best window", async () => {
      const result = await readPage();

      expect(result?.report.score).toBe(80);
      expect(result?.presentCall).toEqual({ verdict: "NO", score: expect.any(Number) });
      expect(result?.presentCall?.score).toBeLessThan(60);
    });

    it("is not given in the dark, as the signed-in call gives no rating then", async () => {
      // 5:00 AM local, inside a forecast row that started at 4:00 AM.
      jest.setSystemTime(new Date("2024-01-15T13:00:00Z"));
      const darkRow = { ...rows[1], id: "dark", forecast_at: "2024-01-15T12:00:00.000Z", forecast_time: "12:00" };

      expect(await readPage([darkRow, ...rows])).not.toHaveProperty("presentCall");
    });

    it("is not given while a hold covers it", async () => {
      mockEvaluateMajorEventHoldCandidates.mockImplementationOnce(
        async ({ candidates }: { candidates: MajorEventHoldCandidate[] }) => candidates.map(({ candidateId }) => {
          const held = candidateId.startsWith("surf-call-present:");
          return {
            candidateId,
            evaluation: { outcome: held ? "suppress" : "allow", holdIds: [], holdEpoch: "surf-call-test-epoch" },
            recommendationAvailability: held
              ? { state: "none", reasonCode: "major_event_hold", expiresAt: "2024-01-16T01:00:00.000Z", holdEpoch: "surf-call-test-epoch" }
              : { state: "available", holdEpoch: "surf-call-test-epoch" },
          };
        }),
      );
      const result = await readPage();

      expect(result?.report.score).toBe(80);
      expect(result).not.toHaveProperty("presentCall");
    });
  });

  it("blocks a matching event hold through the real evaluator and service adapter", async () => {
    setupDatabase();
    mockEvaluateMajorEventHoldCandidates.mockImplementationOnce(
      async ({ candidates }: { candidates: MajorEventHoldCandidate[] }) =>
        candidates.map((candidate) => ({
          candidateId: candidate.candidateId,
          evaluation: evaluateMajorEventHold({
            mode: "enforce",
            resolutionState: "resolved",
            cohort: "unknown",
            candidate,
            holdEpoch: "blocked-surf-call-test-epoch",
            holds: [{
              recordId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              holdId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              version: 1,
              status: "active",
              scopeBeachIds: [beachId],
              validFrom: "2024-01-15T20:00:00.000Z",
              validUntil: "2024-01-16T01:00:00.000Z",
              affectedCohorts: ["unknown"],
              action: "suppress_positive",
              expiresAt: "2024-01-16T01:00:00.000Z",
            }],
          }),
          recommendationAvailability: {
            state: "none",
            reasonCode: "major_event_hold",
            expiresAt: "2024-01-16T01:00:00.000Z",
            holdEpoch: "blocked-surf-call-test-epoch",
          },
        })),
    );
    const { getSpotSurfReportPublic } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    const [result, metadataResult] = await Promise.all([
      getSpotSurfReportPublic(beach),
      getSpotSurfReportPublic({ ...beach, description: "metadata projection" }),
    ]);

    expect(metadataResult).toBe(result);
    expect(mockEvaluateMajorEventHoldCandidates).toHaveBeenCalledTimes(1);

    expect(mockEvaluateMajorEventHoldCandidates).toHaveBeenCalledWith({
      candidates: [
        {
          candidateId:
            `surf-call:${beachId}:2024-01-15T22:00:00.000Z:2024-01-16T00:00:00.000Z`,
          beachId,
          startsAt: "2024-01-15T22:00:00.000Z",
          endsAt: "2024-01-16T00:00:00.000Z",
        },
      ],
      profileExperience: null,
    });
    expect(result?.report).toMatchObject({
      verdict: "NO",
      bestWindowStart: null,
      bestWindowEnd: null,
      score: 0,
      userTier: null,
      tiers: null,
      recommendationAvailability: {
        state: "none",
        reasonCode: "major_event_hold",
        holdEpoch: "blocked-surf-call-test-epoch",
      },
    });
    expect(result?.forecastContext).toBeNull();
  });

  it("builds the shared-cache report from the canonical beach, not the full row", async () => {
    setupDatabase();
    const { getSpotSurfReportPublicForSharedCache } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    await getSpotSurfReportPublicForSharedCache({ ...beach, description: "full row only" });

    const selectedBeach = mockSelectBestWindow.mock.calls[0][0].beach;
    expect(selectedBeach).not.toHaveProperty("description");
    expect(selectedBeach).toHaveProperty("country", null);
    expect(selectedBeach).toMatchObject({ id: beachId, max_wind_any_mph: 18 });
  });

  it("applies the major event hold to the shared-cache report", async () => {
    setupDatabase();
    mockEvaluateMajorEventHoldCandidates.mockImplementationOnce(
      async ({ candidates }: { candidates: MajorEventHoldCandidate[] }) =>
        candidates.map((candidate) => ({
          candidateId: candidate.candidateId,
          evaluation: evaluateMajorEventHold({
            mode: "enforce",
            resolutionState: "resolved",
            cohort: "unknown",
            candidate,
            holdEpoch: "blocked-surf-call-test-epoch",
            holds: [{
              recordId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              holdId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              version: 1,
              status: "active",
              scopeBeachIds: [beachId],
              validFrom: "2024-01-15T20:00:00.000Z",
              validUntil: "2024-01-16T01:00:00.000Z",
              affectedCohorts: ["unknown"],
              action: "suppress_positive",
              expiresAt: "2024-01-16T01:00:00.000Z",
            }],
          }),
          recommendationAvailability: {
            state: "none",
            reasonCode: "major_event_hold",
            expiresAt: "2024-01-16T01:00:00.000Z",
            holdEpoch: "blocked-surf-call-test-epoch",
          },
        })),
    );
    const { getSpotSurfReportPublicForSharedCache } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    const result = await getSpotSurfReportPublicForSharedCache(beach);

    expect(mockEvaluateMajorEventHoldCandidates).toHaveBeenCalledTimes(1);
    expect(result.report).toMatchObject({
      verdict: "NO",
      bestWindowStart: null,
      bestWindowEnd: null,
      recommendationAvailability: {
        state: "none",
        reasonCode: "major_event_hold",
        holdEpoch: "blocked-surf-call-test-epoch",
      },
    });
    expect(result.forecastContext).toBeNull();
  });

  it("keeps today's physical hourly rows when the recommendation falls tomorrow", async () => {
    setupDatabase([
      forecast,
      { ...forecast, forecast_at: "2024-01-16T14:00Z", forecast_date: "2024-01-16" },
    ]);
    mockSelectBestWindow
      .mockReturnValueOnce(null)
      .mockReturnValueOnce({
        start: new Date("2024-01-16T18:00:00Z"),
        end: new Date("2024-01-16T21:00:00Z"),
        score: 75,
        waveHeight: "4",
      });
    const { getSpotSurfReportPublic } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    const result = await getSpotSurfReportPublic(beach);

    expect(result?.isTomorrow).toBe(true);
    expect(result?.hourlyForecastDay).toBe("today");
    expect(result?.hourlyForecasts).toEqual([
      expect.objectContaining({ forecast_at: "2024-01-15T14:00Z" }),
    ]);
  });

  it("returns a safe available NO when there is no positive surf window", async () => {
    setupDatabase();
    mockSelectBestWindow.mockReturnValue(null);
    const { getSpotSurfReportPublic } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    const result = await getSpotSurfReportPublic(beach);

    expect(result?.report.verdict).toBe("NO");
    expect(result?.report.recommendationAvailability).toEqual({
      state: "available",
      holdEpoch: "no-positive-surf-call",
    });
  });

  it("keeps tomorrow's marginal forecast available at 6 PM PDT", async () => {
    jest.setSystemTime(new Date("2026-09-29T01:00:00Z"));
    const tomorrowForecast = {
      ...forecast,
      forecast_at: "2026-09-29T15:00:00Z",
      wave_height: "1.3 ft",
      wind_speed: "5",
      wind_direction: "N",
      wind_direction_deg: 0,
      confidence_score: 88,
    };
    setupDatabase([
      { ...forecast, forecast_at: "2026-09-28T15:00:00Z" },
      tomorrowForecast,
    ]);
    mockApplyV51DisplayOverrideToForecasts.mockImplementationOnce(async (rows) => rows);
    mockSelectBestWindow.mockReturnValueOnce(null).mockReturnValueOnce({
      start: new Date("2026-09-29T15:00:00Z"),
      end: new Date("2026-09-29T18:00:00Z"),
      score: 37,
      waveHeight: "1.3 ft",
      confidence: 88,
      sourceForecast: tomorrowForecast,
    });
    const { getSpotSurfReportPublic } = await import("@/lib/services/spot-surf-report-service");
    const result = await getSpotSurfReportPublic({ ...beach, wind_offshore_deg: 0 });

    expect(result?.isTomorrow).toBe(true);
    expect(result?.report).toMatchObject({
      verdict: "NO",
      bestWindowStart: null,
      bestWindowEnd: null,
      waveHeight: "1.3 ft",
      windDescription: "N 5 mph (offshore)",
      forecastConfidence: 88,
      score: 37,
      whySentence: "Not worth paddling out right now.",
      recommendationAvailability: { state: "available", holdEpoch: "no-positive-surf-call" },
    });
    expect(result?.report.recommendationAvailability.reasonCode).toBeUndefined();
    expect(result?.forecastContext).toMatchObject({ beachId, waveHeight: "1.3 ft" });
    expect(mockEvaluateMajorEventHoldCandidates).not.toHaveBeenCalled();
  });

  it("fails closed when the major-event hold decision is unavailable", async () => {
    setupDatabase();
    mockEvaluateMajorEventHoldCandidates.mockResolvedValueOnce([]);
    const { getSpotSurfReportPublic } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    const result = await getSpotSurfReportPublic(beach);

    expect(result?.report).toMatchObject({
      verdict: "NO",
      bestWindowStart: null,
      bestWindowEnd: null,
      score: 0,
      recommendationAvailability: {
        state: "none",
        reasonCode: "hold_state_unavailable",
      },
    });
    expect(result?.forecastContext).toBeNull();
  });

  it("returns a safe empty report for forecast database errors", async () => {
    const { createSupabaseServiceRoleClient } = require("@/lib/supabase/server");
    (createSupabaseServiceRoleClient as jest.Mock).mockReturnValue({
      from: jest.fn(() => ({
        select: jest.fn(() => ({
          eq: jest.fn(() => ({
            gte: jest.fn(() => ({
              lt: jest.fn(() => ({
                order: jest.fn(() => ({
                  limit: jest.fn().mockResolvedValue({
                    data: null,
                    error: { message: "forecast unavailable", code: "PGRST000" },
                  }),
                })),
              })),
            })),
          })),
        })),
      })),
    });
    const { getSpotSurfReportPublic } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    const result = await getSpotSurfReportPublic(beach);

    expect(result).toMatchObject({
      isTomorrow: false,
      hourlyForecasts: [],
      hourlyForecastDay: "today",
      forecastContext: null,
      report: { recommendationAvailability: { state: "available" } },
    });
  });

  // Tomorrow row at 07:00 PST on 2024-01-16, beside today's 06:00 PST row.
  const tomorrowRow: Partial<EnhancedForecastEntity> = {
    ...forecast,
    id: "forecast-2",
    forecast_at: "2024-01-16T15:00Z",
    forecast_date: "2024-01-16",
    forecast_time: "15:00",
  };

  it("carries tomorrow's ask inputs from the same rows while the hero shows today", async () => {
    setupDatabase([forecast, tomorrowRow]);
    mockSelectBestWindow.mockImplementation(({ forecasts }: { forecasts: EnhancedForecastEntity[] }) => {
      const first = forecasts[0];
      return {
        start: new Date(first.forecast_at),
        end: new Date(new Date(first.forecast_at).getTime() + 2 * 3600_000),
        score: 80,
        waveHeight: first.wave_height,
        peakTime: new Date(first.forecast_at),
        sourceForecast: first,
      };
    });
    const { getSpotSurfReportPublic } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    const result = await getSpotSurfReportPublic(beach);

    expect(result?.isTomorrow).toBe(false);
    expect(result?.tomorrowAsk?.context).toMatchObject({
      localDate: "2024-01-16",
      // The V5 display projection applies to tomorrow's rows too ("6 ft").
      waveHeightRangeLabel: "5-6 ft",
    });
    expect(result?.tomorrowAsk?.tableLabel).toBe("5-6ft");
    // One query for both days.
    expect(mockApplyV51DisplayOverrideToForecasts).toHaveBeenCalledTimes(1);
  });

  it("drops tomorrow's ask inputs when the hold hides the hero's context", async () => {
    setupDatabase([forecast, tomorrowRow]);
    mockEvaluateMajorEventHoldCandidates.mockResolvedValueOnce([]);
    const { getSpotSurfReportPublic } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    const result = await getSpotSurfReportPublic(beach);

    expect(result?.forecastContext).toBeNull();
    expect(result?.tomorrowAsk).toBeNull();
  });

  it("returns a safe empty report when forecasts are absent", async () => {
    setupDatabase([]);
    const { getSpotSurfReportPublic } = await import(
      "@/lib/services/spot-surf-report-service"
    );

    const result = await getSpotSurfReportPublic(beach);

    expect(result).toMatchObject({
      isTomorrow: false,
      hourlyForecasts: [],
      hourlyForecastDay: "today",
      forecastContext: null,
      report: { recommendationAvailability: { state: "available" } },
    });
  });
});
