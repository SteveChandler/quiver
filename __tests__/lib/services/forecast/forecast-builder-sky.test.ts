/**
 * weather_condition comes from the model cloud % at the row's forecast_at
 * hour; the NWS text for the same hour is the fallback and keeps rain/fog.
 */
import { expectConsoleErrors } from "@/__tests__/setup/test-utils";
import { ForecastBuilder } from "@/lib/services/forecast/forecast-builder";
import type { ForecastInputs } from "@/lib/services/forecast/forecast-builder";
import type { CloudCoverPoint } from "@/lib/services/open-meteo-cloud-service";
import type { Beach } from "@/types/database";

jest.mock("@/lib/services/forecast/confidence-scorer", () => ({
  calculateConfidenceScore: jest.fn(() => 75),
}));

const HOUR = 3_600_000;
// 21Z = 1 PM PST and 00Z = 4 PM PST, the two stored rows inside 1-5 PM.
const BUILD_AT = new Date("2026-11-29T21:10:00Z");
const ROW_1PM = Date.parse("2026-11-29T21:00:00Z");
const ROW_4PM = ROW_1PM + 3 * HOUR;
const ROW_7PM = ROW_1PM + 6 * HOUR;

const nwsHour = (ms: number, shortForecast: string) => ({
  number: 1,
  name: "",
  startTime: new Date(ms).toISOString(),
  endTime: new Date(ms + HOUR).toISOString(),
  isDaytime: true,
  temperature: 64,
  temperatureUnit: "F",
  windSpeed: "5 mph",
  windDirection: "W",
  shortForecast,
  detailedForecast: "",
});

describe("ForecastBuilder sky condition", () => {
  afterEach(() => {
    expectConsoleErrors([/trusted_forecast_coverage_unavailable/]);
  });

  const builder = new ForecastBuilder({
    getWaveDirectionText: () => "SW",
    getTideStatusAtTime: () => "Rising",
    getTideHeightAtTime: () => 3.5,
    getNextTideFromTime: () => null,
    getDataQualityScore: () => 85,
  } as never);

  const build = (cloudCoverData: CloudCoverPoint[] | null, weatherData: unknown[]) =>
    builder.buildForecasts({
      beach: { id: "la-jolla-shores", name: "La Jolla Shores", lat: 32.857, lon: -117.257 } as Beach,
      waveData: null,
      tideData: null,
      weatherData,
      cloudCoverData,
      buoyData: null,
      cdipData: null,
      ioosWaterTempC: null,
      coopsWaterTempC: null,
      buildAnchorAt: BUILD_AT,
      feedbackCalibrationCandidate: null,
      heightOffset: null,
    } as unknown as ForecastInputs);

  const conditionAt = (rows: Awaited<ReturnType<typeof build>>, ms: number) =>
    rows.find((row) => Date.parse(row.forecast_at as string) === ms)?.weather_condition;

  it("reads Cloudy under a full marine layer that NWS calls Partly Sunny", async () => {
    const rows = await build(
      [
        { ms: ROW_1PM, coverPct: 100, isDay: true },
        { ms: ROW_4PM, coverPct: 99, isDay: true },
      ],
      [nwsHour(ROW_1PM, "Partly Sunny"), nwsHour(ROW_4PM, "Partly Sunny")],
    );
    expect(conditionAt(rows, ROW_1PM)).toBe("Cloudy");
    expect(conditionAt(rows, ROW_4PM)).toBe("Cloudy");
  });

  it("uses the NWS text for an hour with no cloud %, and null with neither", async () => {
    const rows = await build(
      [{ ms: ROW_1PM, coverPct: 100, isDay: true }],
      [nwsHour(ROW_1PM, "Partly Sunny"), nwsHour(ROW_4PM, "Partly Sunny")],
    );
    expect(conditionAt(rows, ROW_4PM)).toBe("Partly Sunny");
    // 7 PM is inside the 6 h NWS match window; the last row (day 15) is not.
    expect(conditionAt(rows, ROW_7PM)).toBe("Partly Sunny");
    expect(rows[rows.length - 1].weather_condition).toBeNull();
  });

  it("adds NWS rain words after the cloud-% sky words", async () => {
    const rows = await build(
      [{ ms: ROW_1PM, coverPct: 30, isDay: true }],
      [nwsHour(ROW_1PM, "Chance Light Rain")],
    );
    expect(conditionAt(rows, ROW_1PM)).toBe("Partly Cloudy, Chance Light Rain");
  });

  it("labels rows from cloud % alone when NWS has no coverage", async () => {
    const rows = await build([{ ms: ROW_1PM, coverPct: 20, isDay: true }], []);
    expect(conditionAt(rows, ROW_1PM)).toBe("Mostly Sunny");
    expect(conditionAt(rows, ROW_4PM)).toBeNull();
  });
});
