/**
 * The +10 weather confidence bonus uses the same ±6 h rule as the sky and air
 * fields (quiver#1439). Wind keeps the unfiltered nearest NWS point.
 */
import { expectConsoleErrors } from "@/__tests__/setup/test-utils";
import { calculateConfidenceScore } from "@/lib/services/forecast/confidence-scorer";
import { ForecastBuilder } from "@/lib/services/forecast/forecast-builder";
import type { ForecastInputs } from "@/lib/services/forecast/forecast-builder";
import type { Beach } from "@/types/database";

jest.mock("@/lib/services/forecast/confidence-scorer", () => ({
  calculateConfidenceScore: jest.fn(() => 75),
}));

const scorer = calculateConfidenceScore as jest.MockedFunction<typeof calculateConfidenceScore>;

const HOUR = 3_600_000;
const BUILD_AT = new Date("2026-11-29T21:10:00Z");
// First slot is the 3 h grid mark at or before the build time.
const FIRST_SLOT = Date.parse("2026-11-29T21:00:00Z");

const nwsHour = (startTime: string, temperature: number | null = 64) => ({
  number: 1,
  name: "",
  startTime,
  endTime: startTime,
  isDaytime: true,
  temperature,
  temperatureUnit: "F",
  windSpeed: "5 mph",
  windDirection: "W",
  shortForecast: "Sunny",
  detailedForecast: "",
});

describe("ForecastBuilder weather confidence bonus", () => {
  beforeEach(() => scorer.mockClear());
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

  const build = (weatherData: unknown[]) =>
    builder.buildForecasts({
      beach: { id: "la-jolla-shores", name: "La Jolla Shores", lat: 32.857, lon: -117.257 } as Beach,
      waveData: null,
      tideData: null,
      weatherData,
      cloudCoverData: null,
      buoyData: null,
      cdipData: null,
      ioosWaterTempC: null,
      coopsWaterTempC: null,
      buildAnchorAt: BUILD_AT,
      feedbackCalibrationCandidate: null,
      heightOffset: null,
    } as unknown as ForecastInputs);

  /** hasWeatherData passed to the scorer for the slot at FIRST_SLOT + hoursAhead. */
  const weatherCreditAt = (hoursAhead: number): boolean | undefined =>
    scorer.mock.calls.find(([params]) => params.forecastHoursAhead === hoursAhead)?.[0].hasWeatherData;

  const rowAt = (rows: Awaited<ReturnType<typeof build>>, hoursAhead: number) =>
    rows.find((row) => Date.parse(row.forecast_at as string) === FIRST_SLOT + hoursAhead * HOUR);

  it("credits weather exactly six hours from the slot, in both directions", async () => {
    // One point 6 h after slot 0 (= 3 h after slot 3, 6 h before slot 12).
    await build([nwsHour(new Date(FIRST_SLOT + 6 * HOUR).toISOString())]);
    expect(weatherCreditAt(0)).toBe(true);
    expect(weatherCreditAt(3)).toBe(true);
    expect(weatherCreditAt(6)).toBe(true);
    expect(weatherCreditAt(12)).toBe(true);
    expect(weatherCreditAt(15)).toBe(false);
  });

  it("gives no credit to a slot 6 h 1 min before the point", async () => {
    await build([nwsHour(new Date(FIRST_SLOT + 9 * HOUR + 60_000).toISOString())]);
    expect(weatherCreditAt(3)).toBe(false);
    expect(weatherCreditAt(6)).toBe(true);
    expect(weatherCreditAt(15)).toBe(true);
  });

  it("gives no credit to a slot 6 h 1 min after the point", async () => {
    await build([nwsHour(new Date(FIRST_SLOT + 9 * HOUR - 60_000).toISOString())]);
    expect(weatherCreditAt(3)).toBe(true);
    expect(weatherCreditAt(12)).toBe(true);
    expect(weatherCreditAt(15)).toBe(false);
  });

  it("gives no credit past the NWS horizon but keeps the wind from the nearest point", async () => {
    const rows = await build([nwsHour(new Date(FIRST_SLOT).toISOString())]);
    const lastHours = (rows.length - 1) * 3;
    expect(weatherCreditAt(0)).toBe(true);
    expect(weatherCreditAt(lastHours)).toBe(false);
    const last = rowAt(rows, lastHours);
    expect(last?.air_temperature).toBeNull();
    expect(last?.wind_speed).not.toBeNull();
    expect(last?.wind_direction).toBe("W");
  });

  it("gives no credit when NWS has no point", async () => {
    await build([]);
    expect(scorer).toHaveBeenCalled();
    expect(scorer.mock.calls.every(([params]) => params.hasWeatherData === false)).toBe(true);
  });

  it("gives no credit for a point with an invalid timestamp", async () => {
    await build([nwsHour("not-a-time")]);
    expect(scorer).toHaveBeenCalled();
    expect(scorer.mock.calls.every(([params]) => params.hasWeatherData === false)).toBe(true);
  });

  it("credits a short-range slot whose NWS point has no temperature", async () => {
    // Availability is the hour match, not the temperature value (#1386 owns the display).
    const rows = await build([nwsHour(new Date(FIRST_SLOT).toISOString(), null)]);
    expect(weatherCreditAt(0)).toBe(true);
    expect(rowAt(rows, 0)?.air_temperature).toBeNull();
  });
});
