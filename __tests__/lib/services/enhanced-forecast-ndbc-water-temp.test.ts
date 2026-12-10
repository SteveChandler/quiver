import { EnhancedForecastService } from "@/lib/services/enhanced-forecast-service";
import { NDBC_WATER_TEMP_BUOYS } from "@/lib/services/noaa-coops/constants/water-temp-buoys";
import { getStationForLocation } from "@/lib/services/noaa-coops/station-resolver";
import type { WaterTempStationFields } from "@/types/forecast";

const mockGetStationForLocation = jest.fn();
const mockFrom = jest.fn();

jest.mock("@/lib/services/noaa-coops", () => ({
  NOAACOOPSService: jest.fn().mockImplementation(() => ({
    getStationForLocation: (...args: unknown[]) => mockGetStationForLocation(...args),
  })),
}));

jest.mock("@/lib/services/cdip", () => ({
  CDIPService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock("@/lib/services/noaa-wavewatch", () => ({
  NOAAWaveWatchService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock("@/lib/services/forecast/storage-service", () => ({
  ForecastStorageService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: async () => ({ from: (table: string) => mockFrom(table) }),
}));

type NdbcWaterTempService = {
  fetchNDBCWaterTemp: (beach: unknown) => Promise<{ tempC: number; station: WaterTempStationFields } | null>;
};

type QueryResult = { data: unknown; error: { message: string } | null };

function query(result: QueryResult) {
  const chain: Record<string, jest.Mock> = {};
  for (const method of ["select", "eq", "not", "gte", "order", "limit"]) {
    chain[method] = jest.fn(() => chain);
  }
  chain.maybeSingle = jest.fn(async () => result);
  return chain;
}

const NOW = new Date("2026-12-08T17:00:00Z");
const capeHenry = { name: "Cape Henry, VA", lat: 36.915, lon: -75.722 };
const canaveral = { name: "Cape Canaveral Nearshore, FL", lat: 28.4, lon: -80.533 };
const vbOceanfront = { id: "vb", name: "Virginia Beach Oceanfront", lat: 36.853333, lon: -75.97474 };
const cherieDown = { id: "cherie", name: "Cherie Down Park Beach", lat: 28.39179, lon: -80.59513 };
const spanishHouse = { id: "spanish-house", name: "Spanish House", lat: 27.8763, lon: -80.4559 };
const bethune = { id: "bethune", name: "Bethune Beach", lat: 28.95125, lon: -80.83837 };

function mockTables(station: QueryResult, observation: QueryResult) {
  const tables: Record<string, ReturnType<typeof query>> = {
    wave_stations: query(station),
    wave_station_observations: query(observation),
  };
  mockFrom.mockImplementation((table: string) => tables[table]);
  return tables;
}

function fetchWaterTemp(beach: { id: string; name: string; lat: number | null; lon: number | null }) {
  const service = new EnhancedForecastService() as unknown as NdbcWaterTempService;
  return service.fetchNDBCWaterTemp(beach);
}

type GuardTestBeach = {
  id: string;
  name: string;
  lat: number | null;
  lon: number | null;
  country?: string | null;
};

function fetchWaterTempForBeach(
  beach: GuardTestBeach,
): Promise<{ tempC: number; station: WaterTempStationFields } | null> {
  const service = new EnhancedForecastService() as unknown as NdbcWaterTempService;
  return service.fetchNDBCWaterTemp(beach);
}

const capeHenryReading: QueryResult = {
  data: { water_temp_c: 13.9, observed_at: "2026-12-08T16:26:00Z" },
  error: null,
};

describe("EnhancedForecastService NDBC buoy water temperature", () => {
  const originalFlag = process.env.WATER_TEMP_NDBC_BUOY_ENABLED;

  beforeEach(() => {
    jest.spyOn(Date, "now").mockReturnValue(NOW.getTime());
    mockFrom.mockReset();
    mockGetStationForLocation.mockReset().mockImplementation(
      (name: string, lat: number, lon: number) => getStationForLocation(name, lat, lon),
    );
    delete process.env.WATER_TEMP_NDBC_BUOY_ENABLED;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalFlag === undefined) delete process.env.WATER_TEMP_NDBC_BUOY_ENABLED;
    else process.env.WATER_TEMP_NDBC_BUOY_ENABLED = originalFlag;
  });

  it("maps Virginia Beach and Port Canaveral tide stations to their nearshore buoys", () => {
    expect(NDBC_WATER_TEMP_BUOYS[getStationForLocation(vbOceanfront.name, vbOceanfront.lat, vbOceanfront.lon)])
      .toMatchObject({ stationId: "44099" });
    expect(NDBC_WATER_TEMP_BUOYS[getStationForLocation(cherieDown.name, cherieDown.lat, cherieDown.lon)])
      .toMatchObject({ stationId: "41113" });
  });

  it("saves the buoy reading with its own name, place and time", async () => {
    const tables = mockTables(
      { data: capeHenry, error: null },
      { data: { water_temp_c: 13.9, observed_at: "2026-12-08T16:26:00+00:00" }, error: null },
    );

    const temp = await fetchWaterTemp(vbOceanfront);

    expect(temp).toEqual({
      tempC: 13.9,
      station: {
        water_temp_station_id: "44099",
        water_temp_station_name: "Cape Henry, VA",
        water_temp_station_km: expect.closeTo(23.5, 0),
        water_temp_station_bearing: "E",
        water_temp_observed_at: "2026-12-08T16:26:00.000Z",
      },
    });
    expect(tables.wave_stations.eq).toHaveBeenCalledWith("id", "ndbc:44099");
    expect(tables.wave_station_observations.eq).toHaveBeenCalledWith("station_id", "ndbc:44099");
    expect(tables.wave_station_observations.not).toHaveBeenCalledWith("water_temp_c", "is", null);
    expect(tables.wave_station_observations.gte).toHaveBeenCalledWith("observed_at", "2026-12-06T17:00:00.000Z");
  });

  it("asks for the newest buoy row", async () => {
    const tables = mockTables({ data: capeHenry, error: null }, capeHenryReading);

    await expect(fetchWaterTemp(vbOceanfront)).resolves.toMatchObject({ tempC: 13.9 });
    expect(tables.wave_station_observations.order).toHaveBeenCalledWith("observed_at", { ascending: false });
  });

  it("limits the buoy query to the single latest row", async () => {
    // maybeSingle() errors when PostgREST returns more than one row.
    const tables = mockTables({ data: capeHenry, error: null }, capeHenryReading);

    await expect(fetchWaterTemp(vbOceanfront)).resolves.toMatchObject({ tempC: 13.9 });
    expect(tables.wave_station_observations.limit).toHaveBeenCalledWith(1);
  });

  it("keeps Spanish House, 59 km south of the buoy, inside the Port Canaveral cap", async () => {
    mockTables(
      { data: canaveral, error: null },
      { data: { water_temp_c: 24.1, observed_at: "2026-12-08T16:26:00Z" }, error: null },
    );

    await expect(fetchWaterTemp(spanishHouse)).resolves.toMatchObject({
      tempC: 24.1,
      station: { water_temp_station_id: "41113", water_temp_station_km: expect.closeTo(58.7, 0) },
    });
  });

  it("leaves a beach north of the Cape on its other sources", async () => {
    // Bethune Beach resolves to Port Canaveral but is 68 km from 41113, across the Cape.
    expect(NDBC_WATER_TEMP_BUOYS[getStationForLocation(bethune.name, bethune.lat, bethune.lon)])
      .toMatchObject({ stationId: "41113" });
    mockTables(
      { data: canaveral, error: null },
      { data: { water_temp_c: 24.1, observed_at: "2026-12-08T16:26:00Z" }, error: null },
    );

    await expect(fetchWaterTemp(bethune)).resolves.toBeNull();
  });

  it("names the buoy station in the over-cap debug log", async () => {
    const debugLog = jest.spyOn(console, "log").mockImplementation(() => undefined);
    mockTables(
      { data: canaveral, error: null },
      { data: { water_temp_c: 24.1, observed_at: "2026-12-08T16:26:00Z" }, error: null },
    );

    await expect(fetchWaterTemp(bethune)).resolves.toBeNull();
    expect(debugLog).toHaveBeenCalledWith(
      "[EnhancedForecastService]",
      "NDBC buoy 41113 is 68 km from Bethune Beach, past its 63 km cap",
    );
  });

  it("reads no buoy for a beach whose tide station has none mapped", async () => {
    await expect(fetchWaterTemp({ id: "windansea", name: "Windansea", lat: 32.8299, lon: -117.2823 })).resolves.toBeNull();
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("reads no buoy when the flag is the literal false", async () => {
    process.env.WATER_TEMP_NDBC_BUOY_ENABLED = "false";

    await expect(fetchWaterTemp(vbOceanfront)).resolves.toBeNull();
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("gives no reading when the buoy has no water temperature in 48 hours", async () => {
    mockTables({ data: capeHenry, error: null }, { data: null, error: null });

    await expect(fetchWaterTemp(vbOceanfront)).resolves.toBeNull();
  });

  it("rejects on a failed read instead of reporting no buoy reading", async () => {
    mockTables(
      { data: capeHenry, error: null },
      { data: null, error: { message: "canceling statement due to statement timeout" } },
    );

    await expect(fetchWaterTemp(vbOceanfront)).rejects.toThrow(/statement timeout/);
  });

  it("rejects on a failed station read instead of reporting no buoy reading", async () => {
    mockTables({ data: null, error: { message: "connection reset" } }, capeHenryReading);

    await expect(fetchWaterTemp(vbOceanfront)).rejects.toThrow("wave_stations read failed: connection reset");
  });

  it("reads no buoy for a beach with no latitude or longitude, even when its tide station has one", async () => {
    // Pin the resolver to Virginia Beach so only the coordinate guard can stop the read.
    mockGetStationForLocation.mockReturnValue("8639208");
    mockTables({ data: capeHenry, error: null }, capeHenryReading);

    await expect(fetchWaterTempForBeach({ ...vbOceanfront, id: "no-lat", lat: null })).resolves.toBeNull();
    await expect(fetchWaterTempForBeach({ ...vbOceanfront, id: "no-lon", lon: null })).resolves.toBeNull();
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("reads no buoy for a Canadian beach outside NOAA tide coverage", async () => {
    mockTables({ data: capeHenry, error: null }, capeHenryReading);
    const canadianBeach: GuardTestBeach = { ...vbOceanfront, id: "vb-canada", country: "Canada" };

    await expect(fetchWaterTempForBeach(canadianBeach)).resolves.toBeNull();
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("gives no reading when the buoy station row is missing", async () => {
    mockTables({ data: null, error: null }, capeHenryReading);

    await expect(fetchWaterTemp(vbOceanfront)).resolves.toBeNull();
  });

  it("gives no reading when the buoy water temperature is not a number", async () => {
    mockTables(
      { data: capeHenry, error: null },
      { data: { water_temp_c: "MM", observed_at: "2026-12-08T16:26:00Z" }, error: null },
    );

    await expect(fetchWaterTemp(vbOceanfront)).resolves.toBeNull();
  });

  it("gives no reading when the buoy observation time is not a date", async () => {
    mockTables(
      { data: capeHenry, error: null },
      { data: { water_temp_c: 13.9, observed_at: "not a date" }, error: null },
    );

    await expect(fetchWaterTemp(vbOceanfront)).resolves.toBeNull();
  });

  it("gives no reading when the buoy station coordinates give no distance", async () => {
    mockTables(
      { data: { name: "Cape Henry, VA", lat: "unknown", lon: -75.722 }, error: null },
      capeHenryReading,
    );

    await expect(fetchWaterTemp(vbOceanfront)).resolves.toBeNull();
  });
});
