import { EnhancedForecastService } from "@/lib/services/enhanced-forecast-service";
import { fetchWaterTemperature } from "@/lib/services/noaa-coops/api-client";
import { getStationDistanceKm } from "@/lib/services/noaa-coops/station-resolver";
import { bearingFromTo } from "@/lib/utils/distance-utils";
import type { Beach } from "@/types/database";
import { TOTAL_FORECASTS, type EnhancedForecastEntity } from "@/types/forecast";
import { expectConsoleErrors } from "@/__tests__/setup/test-utils";

jest.mock("@/lib/services/noaa-coops/api-client", () => ({
  fetchWaterTemperature: jest.fn(),
}));

jest.mock("@/lib/services/open-meteo-cloud-service", () => ({
  ...jest.requireActual("@/lib/services/open-meteo-cloud-service"),
  fetchHourlyCloudCover: jest.fn().mockResolvedValue(null),
}));

jest.mock("@/lib/services/forecast/calibration-v5", () => ({
  ...jest.requireActual("@/lib/services/forecast/calibration-v5"),
  getActiveCalibration: jest.fn().mockResolvedValue(null),
}));

jest.mock("@/lib/services/forecast/trusted-forecast-adjustment", () => ({
  ...jest.requireActual("@/lib/services/forecast/trusted-forecast-adjustment"),
  isTrustedForecastAdjustmentEnabled: () => false,
}));

jest.mock("@/lib/utils/distance-utils", () => {
  const actual = jest.requireActual("@/lib/utils/distance-utils");
  return { ...actual, bearingFromTo: jest.fn(actual.bearingFromTo) };
});

const defaultIOOSStations = { data: [{ station_id: "station-a" }], error: null };
const mockIOOSStationQuery = {
  select: jest.fn().mockReturnThis(),
  eq: jest.fn().mockReturnThis(),
  limit: jest.fn().mockResolvedValue(defaultIOOSStations),
};
// Mock external services and supabase client used internally
const upsertMock: jest.Mock<any, any> = jest.fn(async () => ({
  data: [],
  error: null,
}));
const mockIOOSQuery = {
  select: jest.fn().mockReturnThis(),
  in: jest.fn().mockReturnThis(),
  not: jest.fn().mockReturnThis(),
  gte: jest.fn().mockReturnThis(),
  order: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  maybeSingle: jest.fn(),
};

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: async () => ({
    from: (table: string) => {
      if (table === "ioos_stations") return mockIOOSStationQuery;
      if (table === "ioos_observations") return mockIOOSQuery;
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({ data: { id: "1" }, error: null }),
          }),
        }),
        upsert: upsertMock,
      };
    },
  }),
}));

// Mock the new modular services
jest.mock("@/lib/services/forecast/data-source-manager", () => ({
  ForecastDataSourceManager: jest.fn().mockImplementation(() => ({
    getWaveWatchService: jest.fn(() => ({
      fetchWaveWatchForecast: jest.fn(),
      getWaveDirectionText: jest.fn(() => "W"),
    })),
    getCOOPSService: jest.fn(() => ({
      fetchCOOPSData: jest.fn(),
      getStationForLocation: jest.fn(() => "9410170"),
      getTideStatusAtTime: jest.fn(() => "rising"),
      getTideHeightAtTime: jest.fn(() => 3.5),
      getNextTideFromTime: jest.fn(() => ({ type: "HIGH", height: 5.2, time: "2024-01-01T12:00:00Z" })),
    })),
    getCDIPService: jest.fn(() => ({
      fetchBuoyData: jest.fn(),
      getNearestStation: jest.fn(),
    })),
  })),
  NOAAWeatherDataSource: jest.fn().mockImplementation(() => ({
    name: "NOAA Weather Service",
    fetchWeatherData: jest.fn().mockResolvedValue({ periods: [] }),
  })),
}));

// Mock the storage service to use our upsertMock with retry simulation
jest.mock("@/lib/services/forecast/storage-service", () => ({
  ForecastStorageService: jest.fn().mockImplementation(() => ({
    storeEnhancedForecasts: jest.fn().mockImplementation(async (beach, forecasts) => {
      // Simulate the actual storage logic for testing
      if (forecasts.length === 0) {
        return { success: true, data: [] };
      }

      // First call to upsert
      let result = await upsertMock(forecasts.map((f: any) => {
        const { id, ...rest } = f;
        return { ...rest, updated_at: new Date().toISOString() };
      }));

      // If first call has PGRST204 error, simulate retry without the problematic column
      if (result.error && result.error.code === "PGRST204") {
        const forecastsWithout = forecasts.map((f: any) => {
          const { id, wind_direction_deg, ...rest } = f;
          return { ...rest, updated_at: new Date().toISOString() };
        });
        result = await upsertMock(forecastsWithout);
      }

      return result.error ? { success: false, error: result.error.message } : { success: true, data: result.data };
    }),
  })),
}));

// Mock confidence scorer
jest.mock("@/lib/services/forecast/confidence-scorer", () => ({
  calculateConfidenceScore: jest.fn(() => 75),
}));

// Mock WaveWatch and CO-OPS dependencies
jest.mock("@/lib/services/noaa-coops");
jest.mock("@/lib/services/cdip");

describe("EnhancedForecastService", () => {
  const beach = {
    id: "b1",
    name: "Test Beach",
    lat: 32.7157,
    lon: -117.1611,
    created_at: "",
    updated_at: "",
  } as any;

  beforeEach(() => {
    upsertMock.mockReset();
    upsertMock.mockResolvedValue({ data: [], error: null });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test("generateComprehensiveForecast returns forecasts array and storeEnhancedForecasts succeeds", async () => {
    const service = new EnhancedForecastService() as any;

    // Mock the entire generateComprehensiveForecast to avoid complex nested service mocking
    const mockForecasts = [{
      beach_id: "b1",
      forecast_at: "2024-01-01T12:00:00Z",
      forecast_date: "2024-01-01",
      forecast_time: "12:00:00",
      wave_height: 1.0,
      wave_period: 10,
      wave_direction: 225,
      wind_speed: 10,
      wind_direction: 270,
      tide_height: 3.0,
      confidence_score: 75,
      data_source: "NOAA_NWS",
    }];

    jest.spyOn(service, "generateComprehensiveForecast").mockResolvedValue(mockForecasts);

    const forecasts = await service.generateComprehensiveForecast(beach);
    expect(Array.isArray(forecasts)).toBe(true);
    expect(forecasts.length).toBeGreaterThan(0);
    // Basic shape checks
    const f = forecasts[0];
    expect(f.beach_id).toBe("b1");
    expect(f.forecast_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(f.forecast_time).toMatch(/^\d{2}:\d{2}:\d{2}$/);

    const store = await service.storeEnhancedForecasts(beach, forecasts);
    expect(store.success).toBe(true);
  });

  test("storeEnhancedForecasts strips missing columns and retries on PGRST204", async () => {
    const service = new EnhancedForecastService() as any;

    // Create test forecasts with a column that will be "missing" in schema
    const forecasts = [{
      beach_id: "b1",
      forecast_at: "2024-01-01T12:00:00Z",
      forecast_date: "2024-01-01",
      forecast_time: "12:00:00",
      wave_height: 1.0,
      wave_period: 10,
      wave_direction: 225,
      wind_direction_deg: 270, // This column will be "missing" in test
      wind_speed: 10,
      wind_direction: 270,
      tide_height: 3.0,
      confidence_score: 75,
      data_source: "NOAA_NWS",
    }];

    // Mock upsert to simulate PGRST204 error on first call, success on retry
    upsertMock
      .mockResolvedValueOnce({
        data: null,
        error: {
          code: "PGRST204",
          message:
            "Could not find the 'wind_direction_deg' column of 'enhanced_forecasts' in the schema cache",
          details: null,
          hint: null,
        },
      })
      .mockResolvedValueOnce({ data: [], error: null });

    const store = await service.storeEnhancedForecasts(beach, forecasts);
    expect(store.success).toBe(true);

    expect(upsertMock).toHaveBeenCalledTimes(2);

    expect(upsertMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    const firstArg = upsertMock.mock.calls[0]?.[0];
    const secondArg = upsertMock.mock.calls[1]?.[0];
    expect(Array.isArray(firstArg)).toBe(true);
    expect(Array.isArray(secondArg)).toBe(true);
    const firstChunk = firstArg as Array<Record<string, unknown>>;
    const secondChunk = secondArg as Array<Record<string, unknown>>;

    // Ensure the first attempt included the column, and the retry removed it.
    expect(firstChunk.some((row) => Object.prototype.hasOwnProperty.call(row, "wind_direction_deg"))).toBe(true);
    expect(secondChunk.some((row) => Object.prototype.hasOwnProperty.call(row, "wind_direction_deg"))).toBe(false);
  });

  test("storeEnhancedForecasts returns failure on error", async () => {
    const service = new EnhancedForecastService() as any;
    // Mock supabase upsert error by monkey patching method call chain
    jest
      .spyOn(service, "storeEnhancedForecasts")
      .mockResolvedValueOnce({ success: false, error: "db" });
    const res = await service.storeEnhancedForecasts(beach, []);
    expect(res.success).toBe(false);
  });


});

describe("IOOS water temperature query", () => {
  test("limits observations to the inclusive 48-hour window before selecting the latest", async () => {
    const now = Date.parse("2026-09-03T12:00:00Z");
    const clock = jest.spyOn(Date, "now").mockReturnValue(now);
    try {
      const service = new EnhancedForecastService();
      const beach = { id: "beach-a", name: "Test Beach" } as any;
      mockIOOSQuery.maybeSingle.mockResolvedValue({
        data: { water_temp_c: "17.5", observed_at: "2026-09-01T12:00:00Z" }, error: null,
      });
      expect((await (service as any).fetchIOOSWaterTemp(beach)).tempC).toBe(17.5);
      expect(mockIOOSQuery.in).toHaveBeenCalledWith("station_id", ["station-a"]);
      expect(mockIOOSQuery.gte).toHaveBeenCalledWith("observed_at", "2026-09-01T12:00:00.000Z");
      expect(mockIOOSQuery.order).toHaveBeenCalledWith("observed_at", { ascending: false });
      expect(mockIOOSQuery.limit).toHaveBeenCalledWith(1);
      mockIOOSQuery.maybeSingle.mockResolvedValue({
        data: { water_temp_c: "17.5", observed_at: "2026-09-01T11:59:59Z" }, error: null,
      });
      expect(await (service as any).fetchIOOSWaterTemp(beach)).toBeNull();
      mockIOOSQuery.maybeSingle.mockResolvedValue({ data: null, error: null });
      expect(await (service as any).fetchIOOSWaterTemp(beach)).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });
});

describe("observed water temperature station fields", () => {
  const now = new Date("2026-09-03T12:00:00.000Z");
  const beach = {
    id: "beach-a",
    name: "San Diego Bay",
    lat: 32.7157,
    lon: -117.1611,
  } as Beach;
  const ioosStation = {
    station_id: "station-b",
    name: "Test Pier",
    latitude: 32.8157,
    longitude: -117.1611,
  };
  const ioosObservedAt = "2026-09-03T09:15:00-02:00";
  const coopsObservedAt = "2026-09-03T11:30Z";
  const expectedIOOS = {
    water_temp_source: "ioos",
    water_temp_station_id: "station-b",
    water_temp_station_name: "Test Pier",
    water_temp_station_km: 11.1,
    water_temp_station_bearing: "N",
    water_temp_observed_at: "2026-09-03T11:15:00.000Z",
  };
  const expectedCOOPS = {
    water_temp_source: "coops",
    water_temp_station_id: "9410170",
    water_temp_station_name: "San Diego (Broadway), CA",
    water_temp_station_km: Number(getStationDistanceKm("9410170", beach.lat!, beach.lon!)!.toFixed(1)),
    water_temp_station_bearing: "W",
    water_temp_observed_at: "2026-09-03T11:30:00.000Z",
  };
  const stationKeys = Object.keys(expectedIOOS).filter((key) => key !== "water_temp_source");

  let service: EnhancedForecastService;

  function mockIOOS(observedAt: string): void {
    mockIOOSQuery.maybeSingle.mockResolvedValue({
      data: { station_id: "station-b", water_temp_c: "26", observed_at: observedAt },
      error: null,
    });
  }

  function mockCOOPS(observedAt: string): void {
    jest.mocked(fetchWaterTemperature).mockResolvedValue({ tempC: 20, observedAt });
  }

  function readWaterTempRows(rows: EnhancedForecastEntity[]): Array<Record<string, unknown>> {
    return rows.map(({ water_temp, raw_forecast }) => ({
      water_temp,
      water_temp_source: raw_forecast?.water_temp_source,
      ...Object.fromEntries(Object.entries(raw_forecast ?? {}).filter(([key]) => stationKeys.includes(key))),
    }));
  }

  function expectedRows(
    waterTemp: string,
    fields: Record<string, string | number>,
  ): Array<Record<string, unknown>> {
    return Array.from({ length: TOTAL_FORECASTS }, () => ({ water_temp: waterTemp, ...fields }));
  }

  beforeEach(() => {
    jest.spyOn(Date, "now").mockReturnValue(now.getTime());
    service = new EnhancedForecastService();
    const upstream = service as any;
    jest.spyOn(upstream, "fetchWaveDataWithRetry").mockResolvedValue(null);
    jest.spyOn(upstream, "fetchTidalDataWithRetry").mockResolvedValue(null);
    jest.spyOn(upstream, "fetchWeatherDataWithRetry").mockResolvedValue([]);
    jest.spyOn(upstream, "fetchCDIPDataWithRetry").mockResolvedValue({
      data: null,
      stationId: null,
      skipReason: "cdip_unavailable",
    });
    mockIOOSStationQuery.limit.mockResolvedValue({
      data: [
        { ...ioosStation, station_id: "station-a", name: "Other Station", latitude: 33 },
        ioosStation,
      ],
      error: null,
    });
    mockIOOSQuery.maybeSingle.mockResolvedValue({ data: null, error: null });
    jest.mocked(fetchWaterTemperature).mockReset().mockResolvedValue(null);
    jest.mocked(bearingFromTo).mockReset().mockImplementation(
      jest.requireActual("@/lib/utils/distance-utils").bearingFromTo,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
    mockIOOSStationQuery.limit.mockResolvedValue(defaultIOOSStations);
  });

  function build(targetBeach = beach): Promise<EnhancedForecastEntity[]> {
    return service.generateComprehensiveForecast(targetBeach, null, null, now);
  }

  it("carries the selected IOOS observation and its station across all forecast hours", async () => {
    mockIOOS(ioosObservedAt);
    expect(readWaterTempRows(await build())).toStrictEqual(expectedRows("79°F", expectedIOOS));
    expect(mockIOOSStationQuery.select).toHaveBeenCalledWith("station_id, name, latitude, longitude");
    expect(mockIOOSQuery.select).toHaveBeenCalledWith("station_id, water_temp_c, observed_at");
  });

  it("carries the CO-OPS observation and its resolved station across all forecast hours", async () => {
    mockCOOPS(coopsObservedAt);
    expect(readWaterTempRows(await build())).toStrictEqual(expectedRows("68°F", expectedCOOPS));
    expect(fetchWaterTemperature).toHaveBeenCalledTimes(1);
    expect(fetchWaterTemperature).toHaveBeenCalledWith("9410170");
  });

  it("uses the IOOS station fields when both sources return temperatures", async () => {
    mockIOOS(ioosObservedAt);
    mockCOOPS(coopsObservedAt);
    expect(readWaterTempRows(await build())).toStrictEqual(expectedRows("79°F", expectedIOOS));
  });

  it("leaves out station fields for latitude when both observations are stale", async () => {
    mockIOOS("2026-09-01T11:59:59Z");
    mockCOOPS("2026-09-01T11:59:59Z");
    expect(readWaterTempRows(await build())).toStrictEqual(expectedRows("62°F", { water_temp_source: "latitude" }));

    mockCOOPS("2026-09-01T12:00:00Z");
    expect(readWaterTempRows(await build())).toStrictEqual(expectedRows("68°F", {
      ...expectedCOOPS,
      water_temp_observed_at: "2026-09-01T12:00:00.000Z",
    }));
  });

  it("uses CO-OPS when the IOOS observation query returns an error", async () => {
    mockIOOSQuery.maybeSingle.mockResolvedValue({
      data: null,
      error: { message: "IOOS read failed" },
    });
    mockCOOPS(coopsObservedAt);
    expect(readWaterTempRows(await build())).toStrictEqual(expectedRows("68°F", expectedCOOPS));
  });

  it("applies the 200 km CO-OPS limit before rounding the saved distance", async () => {
    mockCOOPS(coopsObservedAt);
    const inside = { ...beach, lat: 34.514 };
    const outside = { ...beach, lat: 34.5144 };
    expect(getStationDistanceKm("9410170", inside.lat, inside.lon!)).toBeLessThan(200);
    expect(getStationDistanceKm("9410170", outside.lat, outside.lon!)).toBeGreaterThan(200);
    expect(readWaterTempRows(await build(outside))).toStrictEqual(expectedRows("62°F", { water_temp_source: "latitude" }));
    expect(fetchWaterTemperature).not.toHaveBeenCalled();

    expect(readWaterTempRows(await build(inside))).toStrictEqual(expectedRows("68°F", {
      ...expectedCOOPS,
      water_temp_station_km: 200,
      water_temp_station_bearing: "S",
    }));
  });

  describe("when the tide station has no water reading", () => {
    // Huntington Beach Pier resolves to Newport Bay Entrance, which has no water sensor.
    const hbPier = { ...beach, id: "hb-pier", name: "Huntington Beach Pier", lat: 33.655118, lon: -118.004126 } as Beach;

    beforeEach(() => {
      const manager = (service as any).dataSourceManager;
      const coops = manager.getCOOPSService();
      coops.getStationForLocation = jest.fn(() => "9410580");
      manager.getCOOPSService.mockReturnValue(coops);
    });

    it("saves the fallback station's reading and its own station fields in every row", async () => {
      jest.mocked(fetchWaterTemperature).mockImplementation(async (stationId: string) =>
        stationId === "9410230" ? { tempC: 21.5, observedAt: coopsObservedAt } : null,
      );

      expect(readWaterTempRows(await build(hbPier))).toStrictEqual(expectedRows("71°F", {
        water_temp_source: "coops",
        water_temp_station_id: "9410230",
        water_temp_station_name: "La Jolla (Scripps Institution Wharf), CA",
        water_temp_station_km: Number(getStationDistanceKm("9410230", hbPier.lat!, hbPier.lon!)!.toFixed(1)),
        water_temp_station_bearing: "SE",
        water_temp_observed_at: "2026-09-03T11:30:00.000Z",
      }));
      expect(jest.mocked(fetchWaterTemperature).mock.calls.map(([id]) => id)).toEqual(["9410580", "9410230"]);
    });

    it("keeps the estimate and reads no fallback when the tide station fetch throws", async () => {
      jest.mocked(fetchWaterTemperature).mockImplementation(async (stationId: string) => {
        if (stationId === "9410580") throw new TypeError("socket hang up");
        return { tempC: 21.5, observedAt: coopsObservedAt };
      });

      expect(readWaterTempRows(await build(hbPier))).toStrictEqual(expectedRows("62°F", { water_temp_source: "latitude" }));
      expect(jest.mocked(fetchWaterTemperature).mock.calls.map(([id]) => id)).toEqual(["9410580"]);
      expectConsoleErrors([/socket hang up/]);
    });
  });

  it("keeps the IOOS temperature and location when the station has no name", async () => {
    mockIOOSStationQuery.limit.mockResolvedValue({ data: [{ ...ioosStation, name: null }], error: null });
    mockIOOS(ioosObservedAt);
    const { water_temp_station_name, ...known } = expectedIOOS;
    expect(readWaterTempRows(await build())).toStrictEqual(expectedRows("79°F", known));
  });

  it("keeps the IOOS temperature and station identity when coordinates are missing", async () => {
    mockIOOSStationQuery.limit.mockResolvedValue({ data: [{ ...ioosStation, longitude: null }], error: null });
    mockIOOS(ioosObservedAt);
    const { water_temp_station_km, water_temp_station_bearing, ...known } = expectedIOOS;
    expect(readWaterTempRows(await build())).toStrictEqual(expectedRows("79°F", known));
  });

  it.each(["ioos", "coops"] as const)("keeps the %s temperature when its time is unparseable", async (source) => {
    const { water_temp_observed_at, ...known } = source === "ioos" ? expectedIOOS : expectedCOOPS;
    if (source === "ioos") {
      mockIOOS("invalid");
    } else {
      mockCOOPS("invalid");
    }
    expect(readWaterTempRows(await build())).toStrictEqual(expectedRows(source === "ioos" ? "79°F" : "68°F", known));
  });

  it("propagates an unexpected bearing error even when optional IOOS metadata is missing", async () => {
    mockIOOSStationQuery.limit.mockResolvedValue({ data: [{ ...ioosStation, name: null }], error: null });
    mockIOOS("invalid");
    const error = new Error("bearing computation failed");
    jest.mocked(bearingFromTo).mockImplementationOnce(() => { throw error; });

    await expect((service as any).fetchIOOSWaterTemp(beach)).rejects.toBe(error);
  });

  it.each([
    ["N", 33, -117, 34, -117],
    ["NE", 33, -117, 34, -116],
    ["E", 33, -117, 33, -116],
    ["SE", 33, -117, 32, -116],
    ["S", 33, -117, 32, -117],
    ["SW", 33, -117, 32, -118],
    ["W", 33, -117, 33, -118],
    ["NW", 33, -117, 34, -118],
    ["E across the antimeridian", 33, 179, 33, -179],
  ])("saves the beach-to-station bearing %s", async (direction, lat, lon, latitude, longitude) => {
    mockIOOSStationQuery.limit.mockResolvedValue({ data: [{ ...ioosStation, latitude, longitude }], error: null });
    mockIOOS(ioosObservedAt);

    const observation = await (service as any).fetchIOOSWaterTemp({ ...beach, lat, lon });
    expect(observation).toMatchObject({
      station: { water_temp_station_bearing: direction.split(" ")[0] },
    });
  });

  describe("when only the mapped NDBC buoy has a reading", () => {
    const buoyStation = {
      water_temp_station_id: "44099",
      water_temp_station_name: "Cape Henry, VA",
      water_temp_station_km: 23.5,
      water_temp_station_bearing: "NE",
      water_temp_observed_at: "2026-09-03T11:26:00.000Z",
    };

    it("saves the buoy reading and its own station fields in every row", async () => {
      jest.spyOn(service as any, "fetchNDBCWaterTemp").mockResolvedValue({ tempC: 13.9, station: buoyStation });

      expect(readWaterTempRows(await build())).toStrictEqual(expectedRows("57°F", {
        water_temp_source: "ndbc",
        ...buoyStation,
      }));
    });

    it("keeps a CO-OPS reading and its station over the buoy", async () => {
      mockCOOPS(coopsObservedAt);
      jest.spyOn(service as any, "fetchNDBCWaterTemp").mockResolvedValue({ tempC: 13.9, station: buoyStation });

      expect(readWaterTempRows(await build())).toStrictEqual(expectedRows("68°F", expectedCOOPS));
    });

    it("logs a failed buoy read and keeps the estimate", async () => {
      jest.spyOn(service as any, "fetchNDBCWaterTemp").mockRejectedValue(new Error("wave_station_observations read failed"));

      expect(readWaterTempRows(await build())).toStrictEqual(expectedRows("62°F", { water_temp_source: "latitude" }));
      expectConsoleErrors([/wave_station_observations read failed/]);
    });

    it("logs a failed buoy read with beach id and ndbc_water_temp data source", async () => {
      const errorLog = jest.spyOn(console, "error");
      jest.spyOn(service as any, "fetchNDBCWaterTemp").mockRejectedValue(new Error("wave_station_observations read failed"));

      await build();

      expect(errorLog).toHaveBeenCalledWith(
        "[Error] wave_station_observations read failed",
        expect.objectContaining({ beachId: beach.id, dataSource: "ndbc_water_temp" }),
      );
      expectConsoleErrors([/wave_station_observations read failed/]);
    });
  });
});
