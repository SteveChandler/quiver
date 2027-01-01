/**
 * @jest-environment node
 */

import type { AuthoritativeWindow } from "@/lib/services/discovery";

const mockFrom = jest.fn();
const mockGetBatchSunTimes = jest.fn();
const mockSelectBeachDayWindows = jest.fn();
const mockLoadTideSeriesByBeach = jest.fn();

jest.mock("@/lib/services/tide-series-loader", () => ({
  loadTideSeriesByBeach: (...args: unknown[]) => mockLoadTideSeriesByBeach(...args),
}));

jest.mock("@supabase/supabase-js", () => ({
  createClient: jest.fn(() => ({ from: mockFrom })),
}));

jest.mock("@/lib/services/discovery", () => ({
  getBatchSunTimes: (...args: unknown[]) => mockGetBatchSunTimes(...args),
  selectBeachDayWindows: (...args: unknown[]) =>
    mockSelectBeachDayWindows(...args),
}));

jest.mock("@/lib/analyzers/wind-analyzer", () => ({
  isWindUnknown: jest.requireActual("@/lib/analyzers/wind-analyzer").isWindUnknown,
  calculateOnOffshore: jest.fn(() => false),
  analyzeWindConditions: jest.fn(() => ({
    status: "optimal",
    emoji: "✅",
    message: "light winds",
  })),
  windAt: jest.fn(() => ({
    speed: 3,
    direction: 270,
    cardinal: "W",
    offshore: false,
    description: "light winds",
    relation: null,
  })),
}));

import { scoreWindowConditionScore } from "@/lib/services/discovery/window-selector/window-scorer";
import { IntelGenerationService } from "@/lib/services/intel-generation-service";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

interface MockQueryBuilder {
  select: jest.Mock<MockQueryBuilder, [string]>;
  eq: jest.Mock<MockQueryBuilder, [string, unknown]>;
  gte: jest.Mock<MockQueryBuilder, [string, string]>;
  lt: jest.Mock<MockQueryBuilder, [string, string]>;
  order: jest.Mock<Promise<unknown>, [string, { ascending: boolean }]>;
  single: jest.Mock<Promise<unknown>, []>;
  maybeSingle: jest.Mock<Promise<unknown>, []>;
  upsert: jest.Mock<Promise<unknown>, [unknown, unknown]>;
}

function queryBuilder(result: unknown): MockQueryBuilder {
  const builder = {} as MockQueryBuilder;
  builder.select = jest.fn<MockQueryBuilder, [string]>(() => builder);
  builder.eq = jest.fn<MockQueryBuilder, [string, unknown]>(() => builder);
  builder.gte = jest.fn<MockQueryBuilder, [string, string]>(() => builder);
  builder.lt = jest.fn<MockQueryBuilder, [string, string]>(() => builder);
  builder.order = jest.fn<
    Promise<unknown>,
    [string, { ascending: boolean }]
  >(() => Promise.resolve(result));
  builder.single = jest.fn(() => Promise.resolve(result));
  builder.maybeSingle = jest.fn(() => Promise.resolve(result));
  builder.upsert = jest.fn<Promise<unknown>, [unknown, unknown]>(() =>
    Promise.resolve(result)
  );
  return builder;
}

const beachRow = {
  id: "beach-1",
  name: "Pacific Test Beach",
  timezone: "America/Los_Angeles",
  swell_window_min_deg: null,
  swell_window_max_deg: null,
  wind_offshore_deg: null,
  wind_offshore_tol_deg: null,
  preferred_tide_ft_min: null,
  preferred_tide_ft_max: null,
  hazards: null,
  skill_level: null,
  break_type: "beach",
  aspect_deg: 270,
};

function forecastRow(
  id: string,
  forecastAt: string,
  waveHeight: string
): Record<string, unknown> {
  return {
    id,
    beach_id: "beach-1",
    forecast_at: forecastAt,
    forecast_date: "2026-06-20",
    forecast_time: forecastAt.slice(11, 19),
    wave_height: waveHeight,
    wave_period: "14s",
    wave_direction: "W",
    wind_speed: "3 mph",
    wind_direction: "W",
    tide_height: "3 ft",
    tide_status: "rising",
    swell_1_height: waveHeight,
    swell_1_period: "14s",
    swell_1_direction: "W",
    swell_2_height: null,
    swell_2_period: null,
    swell_2_direction: null,
    confidence_score: 85,
  };
}

function authorityResult(bestDayWindow: AuthoritativeWindow | null) {
  return {
    bestDayWindow,
    dayparts: { morning: null, midday: null, evening: bestDayWindow },
  };
}

describe("IntelGenerationService", () => {
  let forecastQuery: MockQueryBuilder;
  let intelQuery: MockQueryBuilder;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date("2026-06-20T13:00:00.000Z"));
    jest.clearAllMocks();

    forecastQuery = queryBuilder({
      data: [
        forecastRow("morning", "2026-06-20T13:00:00.000Z", "3 ft"),
        forecastRow("afternoon", "2026-06-20T22:00:00.000Z", "9 ft"),
      ],
      error: null,
    });
    intelQuery = queryBuilder({ error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === "beaches") {
        return queryBuilder({ data: beachRow, error: null });
      }
      if (table === "enhanced_forecasts") return forecastQuery;
      if (table === "beach_water_quality") {
        return queryBuilder({ data: null, error: null });
      }
      if (table === "beach_daily_intel") return intelQuery;
      throw new Error(`Unexpected table ${table}`);
    });
    mockGetBatchSunTimes.mockResolvedValue(new Map());
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("reads the calibrated beach's tide series alongside the forecast for the same local day", async () => {
    mockFrom.mockReturnValueOnce(queryBuilder({
      data: { ...beachRow, preferred_tide_ft_min: 1, preferred_tide_ft_max: 5 }, error: null,
    }));
    const series = [{ ts: "2026-06-20T22:00:00.000Z", heightFt: 0.4 }];
    mockLoadTideSeriesByBeach.mockResolvedValueOnce(new Map([["beach-1", series]]));
    mockSelectBeachDayWindows.mockReturnValue(authorityResult(null));
    let finish!: (value: unknown) => void;
    forecastQuery.order.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const service = new IntelGenerationService("https://example.supabase.co", "test-key");
    const pending = service.generateIntel("beach-1");
    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(forecastQuery.order).toHaveBeenCalledTimes(1);
      expect(mockLoadTideSeriesByBeach).toHaveBeenCalledWith(
        expect.anything(), ["beach-1"], "2026-06-20T07:00:00.000Z", "2026-06-21T07:00:00.000Z",
      );
    } finally {
      finish({ data: [forecastRow("morning", "2026-06-20T13:00:00.000Z", "3 ft")], error: null });
      await pending;
    }
    expect(mockLoadTideSeriesByBeach).toHaveBeenCalledTimes(1);
    expect(mockSelectBeachDayWindows).toHaveBeenCalledWith(expect.objectContaining({
      tideSeries: series, prioritizeActiveWindow: true,
    }));
  });

  it("keeps the forecast rows when the tide series read fails", async () => {
    mockFrom.mockReturnValueOnce(queryBuilder({
      data: { ...beachRow, preferred_tide_ft_min: 1, preferred_tide_ft_max: 5 }, error: null,
    }));
    mockLoadTideSeriesByBeach.mockRejectedValueOnce(new Error("tide unavailable"));
    mockSelectBeachDayWindows.mockReturnValue(authorityResult(null));
    const service = new IntelGenerationService("https://example.supabase.co", "test-key");
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await service.generateIntel("beach-1");
      expect(mockLoadTideSeriesByBeach).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("Tide series unavailable"), expect.objectContaining({ beachId: "beach-1" }));
      expect(mockSelectBeachDayWindows).toHaveBeenCalledWith(expect.objectContaining({
        forecasts: expect.arrayContaining([expect.objectContaining({ id: "morning" })]),
        tideSeries: undefined,
      }));
    } finally {
      warn.mockRestore();
    }
  });

  it.each([
    ["3 ft", "3 mph", "W"],
    ["3 ft", "17 mph", "S"],
  ])("saves the shared rating of the report's hour for %s with %s %s wind", async (wave, wind, direction) => {
    const atSix = { ...forecastRow("six", "2026-06-20T13:00:00.000Z", wave), wind_speed: wind, wind_direction: direction };
    forecastQuery.order.mockResolvedValueOnce({
      data: [atSix, forecastRow("nine", "2026-06-20T16:00:00.000Z", "9 ft")], error: null,
    });
    mockSelectBeachDayWindows.mockReturnValue(authorityResult(null));
    const service = new IntelGenerationService("https://example.supabase.co", "test-key");
    const intel = await service.generateIntel("beach-1", "06:00", "America/Los_Angeles");
    await service.saveIntel("beach-1", intel, "06:00", "America/Los_Angeles");

    const shared = scoreWindowConditionScore(
      atSix as unknown as EnhancedForecastEntity, beachRow as unknown as Beach, "beginner");
    expect(intelQuery.upsert.mock.calls[0][0]).toMatchObject({ conditions_score: shared });
    expect(intel.payload.recommendation.decision).toBe(shared >= 70 ? "worth_it" : shared >= 40 ? "maybe" : "skip");
  });

  it("names the selector's afternoon display window and saves its bounds", async () => {
    const bestDayWindow = {
      start: new Date("2026-06-20T21:00:00.000Z"),
      end: new Date("2026-06-21T01:00:00.000Z"),
      peakTime: new Date("2026-06-20T23:00:00.000Z"),
      displayWindowStart: new Date("2026-06-20T21:30:00.000Z"),
      displayWindowEnd: new Date("2026-06-21T00:00:00.000Z"),
      timezone: "America/Los_Angeles",
    } as AuthoritativeWindow;
    mockSelectBeachDayWindows.mockReturnValue(authorityResult(bestDayWindow));

    const service = new IntelGenerationService(
      "https://example.supabase.co",
      "test-key"
    );
    const intel = await service.generateIntel(
      "beach-1",
      "06:00",
      "America/Los_Angeles"
    );

    expect(mockLoadTideSeriesByBeach).not.toHaveBeenCalled();
    expect(forecastQuery.select).toHaveBeenCalledWith("*");
    expect(forecastQuery.gte).toHaveBeenCalledWith(
      "forecast_at",
      "2026-06-20T07:00:00.000Z"
    );
    expect(forecastQuery.lt).toHaveBeenCalledWith(
      "forecast_at",
      "2026-06-21T07:00:00.000Z"
    );
    expect(mockGetBatchSunTimes).toHaveBeenCalledWith(
      ["beach-1"],
      ["2026-06-20"]
    );
    expect(mockSelectBeachDayWindows).toHaveBeenCalledWith(
      expect.objectContaining({
        forecasts: expect.arrayContaining([
          expect.objectContaining({ id: "morning" }),
          expect.objectContaining({ id: "afternoon" }),
        ]),
        localDate: "2026-06-20",
        now: new Date("2026-06-20T13:00:00.000Z"),
        userPrefs: null,
      })
    );
    expect(intel.surf.max).toBe(3);
    expect(intel.bestWindow).toBe("14:30–17:00");
    expect(intel.payload).toMatchObject({
      bestWindow: "14:30–17:00",
      bestWindowStart: "2026-06-20T21:30:00.000Z",
      bestWindowEnd: "2026-06-21T00:00:00.000Z",
    });

    await service.saveIntel(
      "beach-1",
      intel,
      "06:00",
      "America/Los_Angeles"
    );

    expect(intelQuery.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        best_window_start: "14:30",
        best_window_end: "17:00",
        best_window_description: null,
        raw_intel_data: intel,
      }),
      {
        onConflict: "beach_id,forecast_date,generation_time",
        ignoreDuplicates: false,
      }
    );
  });

  it("stores no wind speed, relation or words when the wind is unknown", async () => {
    const { windAt } = jest.requireMock("@/lib/analyzers/wind-analyzer") as { windAt: jest.Mock };
    windAt.mockReturnValueOnce({
      speed: 0, direction: 0, cardinal: "N/A", offshore: false, description: "N/A", relation: null,
    });
    mockSelectBeachDayWindows.mockReturnValue(authorityResult(null));
    const service = new IntelGenerationService(
      "https://example.supabase.co",
      "service-role-key"
    );
    const intel = await service.generateIntel("beach-1", "06:00", "America/Los_Angeles");
    await service.saveIntel("beach-1", intel!, "06:00", "America/Los_Angeles");

    expect(intelQuery.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        wind_speed_mph: null,
        wind_direction_deg: null,
        wind_direction_text: null,
        wind_quality: null,
        wind_description: null,
      }),
      expect.anything()
    );
  });

  it("uses the existing fallback when the selector finds no window", async () => {
    mockSelectBeachDayWindows.mockReturnValue(authorityResult(null));
    const service = new IntelGenerationService(
      "https://example.supabase.co",
      "test-key"
    );

    const intel = await service.generateIntel(
      "beach-1",
      "06:00",
      "America/Los_Angeles"
    );

    expect(intel.bestWindow).toBe(
      "Variable conditions; check throughout the morning"
    );
    expect(intel.payload.bestWindowStart).toBeUndefined();
    expect(intel.payload.bestWindowEnd).toBeUndefined();
  });

  describe("read errors", () => {
    const timeout = {
      code: "57014",
      message: "canceling statement due to statement timeout",
    };

    function mockTables(overrides: Record<string, unknown>): void {
      mockFrom.mockImplementation((table: string) => {
        if (table in overrides) return queryBuilder(overrides[table]);
        if (table === "beaches") return queryBuilder({ data: beachRow, error: null });
        if (table === "enhanced_forecasts") return forecastQuery;
        if (table === "beach_water_quality") return queryBuilder({ data: null, error: null });
        if (table === "beach_daily_intel") return intelQuery;
        throw new Error(`Unexpected table ${table}`);
      });
    }

    beforeEach(() => {
      mockSelectBeachDayWindows.mockReturnValue(authorityResult(null));
    });

    it("fails generation when the beach read errors", async () => {
      mockTables({ beaches: { data: null, error: timeout } });
      const service = new IntelGenerationService("https://example.supabase.co", "test-key");

      await expect(
        service.generateIntel("beach-1", "06:00", "America/Los_Angeles")
      ).rejects.toThrow("canceling statement due to statement timeout");
    });

    it("still generates when the beach row is missing (PGRST116)", async () => {
      mockTables({
        beaches: { data: null, error: { code: "PGRST116", message: "0 rows" } },
      });
      const service = new IntelGenerationService("https://example.supabase.co", "test-key");

      const intel = await service.generateIntel("beach-1", "06:00", "America/Los_Angeles");

      expect(intel.spotName).toBe("Beach");
      expect(intel.beachPreferences).toBeUndefined();
    });

    it("fails generation when the water quality read errors", async () => {
      mockTables({ beach_water_quality: { data: null, error: timeout } });
      const service = new IntelGenerationService("https://example.supabase.co", "test-key");

      await expect(
        service.generateIntel("beach-1", "06:00", "America/Los_Angeles")
      ).rejects.toThrow("canceling statement due to statement timeout");
      expect(intelQuery.upsert).not.toHaveBeenCalled();
    });

    it("generates with no advisory when the water quality row is missing", async () => {
      mockTables({});
      const service = new IntelGenerationService("https://example.supabase.co", "test-key");

      const intel = await service.generateIntel("beach-1", "06:00", "America/Los_Angeles");

      expect(intel.spotName).toBe("Pacific Test Beach");
      expect(intel.payload.waterQuality).toBeUndefined();
    });
  });
});
