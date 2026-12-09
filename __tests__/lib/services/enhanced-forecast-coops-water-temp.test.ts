import { EnhancedForecastService } from "@/lib/services/enhanced-forecast-service";
import type { WaterTempStationFields } from "@/types/forecast";

const mockGetStationForLocation = jest.fn();
const mockFetchWaterTemperature = jest.fn();

jest.mock("@/lib/services/noaa-coops", () => ({
  NOAACOOPSService: jest.fn().mockImplementation(() => ({
    getStationForLocation: (...args: unknown[]) => mockGetStationForLocation(...args),
  })),
}));

jest.mock("@/lib/services/noaa-coops/api-client", () => ({
  fetchWaterTemperature: (...args: unknown[]) => mockFetchWaterTemperature(...args),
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

type CoopsWaterTempService = {
  fetchCOOPSWaterTemp: (beach: unknown) => Promise<{ tempC: number; station: WaterTempStationFields } | null>;
};

function fetchWaterTemp(beach: { id: string; name: string; lat: number | null; lon: number | null }) {
  const service = new EnhancedForecastService() as unknown as CoopsWaterTempService;
  return service.fetchCOOPSWaterTemp(beach);
}

describe("EnhancedForecastService CO-OPS water temperature", () => {
  beforeEach(() => {
    mockGetStationForLocation.mockReset();
    mockFetchWaterTemperature.mockReset().mockResolvedValue({ tempC: 20, observedAt: new Date().toISOString() });
  });

  it("rejects a station on another ocean", async () => {
    // San Juan, Puerto Rico is 4,800 km from Scorpion Bay (San Juanico), Baja.
    mockGetStationForLocation.mockReturnValue("9755371");

    const temp = await fetchWaterTemp({ id: "scorpion-bay", name: "Scorpion Bay (San Juanico)", lat: 26.2424, lon: -112.475 });

    expect(temp).toBeNull();
    expect(mockFetchWaterTemperature).not.toHaveBeenCalled();
  });

  it("rejects a station beyond the cap on the same coast", async () => {
    // San Diego (Broadway) is 740 km south of Ocean Beach SF.
    mockGetStationForLocation.mockReturnValue("9410170");

    const temp = await fetchWaterTemp({ id: "ob-sf", name: "Ocean Beach SF – Middle", lat: 37.7601, lon: -122.5123 });

    expect(temp).toBeNull();
    expect(mockFetchWaterTemperature).not.toHaveBeenCalled();
  });

  it("uses a nearby sensor station", async () => {
    mockGetStationForLocation.mockReturnValue("9410230");

    const temp = await fetchWaterTemp({ id: "windansea", name: "Windansea", lat: 32.8299, lon: -117.2823 });

    expect(temp?.tempC).toBe(20);
    expect(temp?.station.water_temp_station_id).toEqual(expect.any(String));
    expect(mockFetchWaterTemperature).toHaveBeenCalledWith("9410230");
  });

  it("keeps a same-coast station past the 120 km tide rule", async () => {
    // Bob Hall Pier -> Port Isabel is 169 km; its reading tracks the nearest buoy to ~1°F,
    // where the latitude estimate that would replace it is ~13°F low in late September.
    mockGetStationForLocation.mockReturnValue("8779770");

    const temp = await fetchWaterTemp({ id: "bob-hall", name: "Bob Hall Pier", lat: 27.5821, lon: -97.2197 });

    expect(temp?.tempC).toBe(20);
    expect(temp?.station.water_temp_station_id).toEqual(expect.any(String));
    expect(mockFetchWaterTemperature).toHaveBeenCalledWith("8779770");
  });

  it("rejects a station without known coordinates", async () => {
    mockGetStationForLocation.mockReturnValue("0000000");

    const temp = await fetchWaterTemp({ id: "windansea", name: "Windansea", lat: 32.8299, lon: -117.2823 });

    expect(temp).toBeNull();
    expect(mockFetchWaterTemperature).not.toHaveBeenCalled();
  });

  it("returns null for a beach without coordinates", async () => {
    const temp = await fetchWaterTemp({ id: "no-pin", name: "Rincon De Baja", lat: null, lon: null });

    expect(temp).toBeNull();
    expect(mockGetStationForLocation).not.toHaveBeenCalled();
    expect(mockFetchWaterTemperature).not.toHaveBeenCalled();
  });

  describe("fallback stations", () => {
    const HB_PIER = { id: "hb-pier", name: "Huntington Beach Pier", lat: 33.655118, lon: -118.004126 };
    const KAMAKAHONU = { id: "kamakahonu", name: "Kamakahonu Beach", lat: 19.63934, lon: -155.99748 };
    const PORT_ARANSAS_PIER = { id: "port-aransas-pier", name: "Port Aransas – Horace Caldwell Pier", lat: 27.826, lon: -97.051 };
    const OCEAN_BEACH_SF = { id: "ob-sf", name: "Ocean Beach SF – Middle", lat: 37.7601, lon: -122.5123 };
    const originalFlag = process.env.WATER_TEMP_STATION_FALLBACK_ENABLED;

    function readingsByStation(readings: Record<string, { tempC: number; observedAt: string } | null>) {
      mockFetchWaterTemperature.mockImplementation(async (stationId: string) => readings[stationId] ?? null);
    }

    afterEach(() => {
      if (originalFlag === undefined) delete process.env.WATER_TEMP_STATION_FALLBACK_ENABLED;
      else process.env.WATER_TEMP_STATION_FALLBACK_ENABLED = originalFlag;
    });

    it("reads the next station when the tide station has no water sensor", async () => {
      // Newport Bay Entrance (9410580) has no water sensor; Huntington Beach showed a 52°F estimate.
      mockGetStationForLocation.mockReturnValue("9410580");
      readingsByStation({ "9410230": { tempC: 21.5, observedAt: new Date().toISOString() } });

      const temp = await fetchWaterTemp(HB_PIER);

      expect(mockFetchWaterTemperature.mock.calls.map(([id]) => id)).toEqual(["9410580", "9410230"]);
      expect(temp?.tempC).toBe(21.5);
      expect(temp?.station).toEqual(expect.objectContaining({
        water_temp_station_id: "9410230",
        water_temp_station_name: "La Jolla (Scripps Institution Wharf), CA",
        water_temp_station_bearing: "SE",
      }));
      expect(Number(temp?.station.water_temp_station_km)).toBeCloseTo(112, 0);
    });

    it("reads the next station when the tide station is past the cap", async () => {
      // Honolulu is 268 km from Kailua-Kona; Kawaihae is 48 km up the same coast.
      mockGetStationForLocation.mockReturnValue("1612340");
      readingsByStation({ "1617433": { tempC: 24.8, observedAt: new Date().toISOString() } });

      const temp = await fetchWaterTemp(KAMAKAHONU);

      expect(mockFetchWaterTemperature.mock.calls.map(([id]) => id)).toEqual(["1617433"]);
      expect(temp?.tempC).toBe(24.8);
      expect(temp?.station.water_temp_station_id).toBe("1617433");
    });

    it("reads the next station when the tide station reading is stale", async () => {
      mockGetStationForLocation.mockReturnValue("9410580");
      readingsByStation({
        "9410580": { tempC: 11, observedAt: new Date(Date.now() - 72 * 3_600_000).toISOString() },
        "9410230": { tempC: 21.5, observedAt: new Date().toISOString() },
      });

      const temp = await fetchWaterTemp(HB_PIER);

      expect(temp?.station.water_temp_station_id).toBe("9410230");
      expect(temp?.tempC).toBe(21.5);
    });

    it("logs which station was stale", async () => {
      const debugLog = jest.spyOn(console, "log").mockImplementation(() => undefined);
      mockGetStationForLocation.mockReturnValue("9410580");
      readingsByStation({
        "9410580": { tempC: 11, observedAt: new Date(Date.now() - 72 * 3_600_000).toISOString() },
        "9410230": { tempC: 21.5, observedAt: new Date().toISOString() },
      });

      try {
        await fetchWaterTemp(HB_PIER);

        expect(debugLog).toHaveBeenCalledWith(
          "[EnhancedForecastService]",
          "CO-OPS water temp for Huntington Beach Pier from 9410580 is stale (72h old), skipping",
        );
      } finally {
        debugLog.mockRestore();
      }
    });

    it("retries a station read that throws once before it reports", async () => {
      // withRetry makes one attempt under NODE_ENV=test; production retries.
      const env = process.env as Record<string, string | undefined>;
      const originalNodeEnv = env.NODE_ENV;
      env.NODE_ENV = "development";
      jest.useFakeTimers();
      try {
        mockGetStationForLocation.mockReturnValue("9410580");
        mockFetchWaterTemperature
          .mockRejectedValueOnce(new TypeError("socket hang up"))
          .mockResolvedValueOnce({ tempC: 21.5, observedAt: new Date().toISOString() });

        const pending = fetchWaterTemp(HB_PIER);
        const settled = pending.then(
          (temp) => ({ temp, error: null }),
          (error: unknown) => ({ temp: null, error }),
        );
        await jest.advanceTimersByTimeAsync(1000);

        expect(await settled).toEqual({ temp: expect.objectContaining({ tempC: 21.5 }), error: null });
        expect(mockFetchWaterTemperature.mock.calls.map(([id]) => id)).toEqual(["9410580", "9410580"]);
      } finally {
        jest.useRealTimers();
        env.NODE_ENV = originalNodeEnv;
      }
    });

    it("keeps the tide station when it reports", async () => {
      mockGetStationForLocation.mockReturnValue("9410580");
      readingsByStation({
        "9410580": { tempC: 20, observedAt: new Date().toISOString() },
        "9410230": { tempC: 21.5, observedAt: new Date().toISOString() },
      });

      const temp = await fetchWaterTemp(HB_PIER);

      expect(mockFetchWaterTemperature.mock.calls.map(([id]) => id)).toEqual(["9410580"]);
      expect(temp?.station.water_temp_station_id).toBe("9410580");
    });

    it("holds each fallback to the same distance cap", async () => {
      // Kēʻē Beach, Kauai: Honolulu is 205 km away and Kawaihae 459 km.
      mockGetStationForLocation.mockReturnValue("1612340");

      const temp = await fetchWaterTemp({ id: "kee", name: "Kēʻē Beach (Kee)", lat: 22.22149, lon: -159.58294 });

      expect(temp).toBeNull();
      expect(mockFetchWaterTemperature).not.toHaveBeenCalled();
    });

    it("tries no fallback for a tide station without one", async () => {
      // Every water sensor near Virginia Beach is in the bay, a harbor or a river.
      mockGetStationForLocation.mockReturnValue("8639208");
      readingsByStation({});

      const temp = await fetchWaterTemp({ id: "vb-pier", name: "Virginia Beach Pier", lat: 36.843614, lon: -75.97128 });

      expect(temp).toBeNull();
      expect(mockFetchWaterTemperature.mock.calls.map(([id]) => id)).toEqual(["8639208"]);
    });

    it("reads Port Aransas when the Aransas Pass station and Bob Hall Pier have no reading", async () => {
      // Aransas Pass (8775241) has been offline since 2026-10-24; Bob Hall Pier had a 17-day outage.
      mockGetStationForLocation.mockReturnValue("8775241");
      readingsByStation({ "8775237": { tempC: 19.4, observedAt: new Date().toISOString() } });

      const temp = await fetchWaterTemp(PORT_ARANSAS_PIER);

      expect(mockFetchWaterTemperature.mock.calls.map(([id]) => id)).toEqual(["8775241", "8775870", "8775237"]);
      expect(temp?.tempC).toBe(19.4);
      expect(temp?.station).toEqual(expect.objectContaining({
        water_temp_station_id: "8775237",
        water_temp_station_name: "Port Aransas, TX",
      }));
      expect(Number(temp?.station.water_temp_station_km)).toBeCloseTo(2.6, 0);
    });

    it("reads Bob Hall Pier before Port Aransas when both report", async () => {
      mockGetStationForLocation.mockReturnValue("8775241");
      readingsByStation({
        "8775870": { tempC: 18.9, observedAt: new Date().toISOString() },
        "8775237": { tempC: 19.4, observedAt: new Date().toISOString() },
      });

      const temp = await fetchWaterTemp(PORT_ARANSAS_PIER);

      expect(mockFetchWaterTemperature.mock.calls.map(([id]) => id)).toEqual(["8775241", "8775870"]);
      expect(temp?.tempC).toBe(18.9);
      expect(temp?.station.water_temp_station_id).toBe("8775870");
    });

    it("reads Point Reyes for Ocean Beach SF when the Golden Gate sensor is offline", async () => {
      // Golden Gate (9414290) has had no water reading since at least 2026-10-24.
      mockGetStationForLocation.mockReturnValue("9414290");
      readingsByStation({ "9415020": { tempC: 12.6, observedAt: new Date().toISOString() } });

      const temp = await fetchWaterTemp(OCEAN_BEACH_SF);

      expect(mockFetchWaterTemperature.mock.calls.map(([id]) => id)).toEqual(["9414290", "9415020"]);
      expect(temp?.tempC).toBe(12.6);
      expect(temp?.station).toEqual(expect.objectContaining({
        water_temp_station_id: "9415020",
        water_temp_station_name: "Point Reyes, CA",
      }));
      expect(Number(temp?.station.water_temp_station_km)).toBeCloseTo(48, 0);
    });

    it("reads only the tide station when the flag is off", async () => {
      process.env.WATER_TEMP_STATION_FALLBACK_ENABLED = "false";
      mockGetStationForLocation.mockReturnValue("9410580");
      readingsByStation({ "9410230": { tempC: 21.5, observedAt: new Date().toISOString() } });

      const temp = await fetchWaterTemp(HB_PIER);

      expect(temp).toBeNull();
      expect(mockFetchWaterTemperature.mock.calls.map(([id]) => id)).toEqual(["9410580"]);
    });

    it("lets a thrown fetch reject without reading a fallback", async () => {
      // A throw is not a missing reading: the caller logs it and the row takes the estimate, as before.
      mockGetStationForLocation.mockReturnValue("9410580");
      mockFetchWaterTemperature.mockImplementation(async (stationId: string) => {
        if (stationId === "9410580") throw new TypeError("boom");
        return { tempC: 21.5, observedAt: new Date().toISOString() };
      });

      await expect(fetchWaterTemp(HB_PIER)).rejects.toThrow("boom");
      expect(mockFetchWaterTemperature.mock.calls.map(([id]) => id)).toEqual(["9410580"]);
    });
  });
});
