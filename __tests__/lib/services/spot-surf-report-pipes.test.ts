/** @jest-environment node */

import { resolveMajorEventHolds } from "@/lib/recommendations/major-event-hold/repository";
import { getBatchSunTimes } from "@/lib/services/discovery";
import { getSpotSurfReportPublic, type SpotSurfReportResult } from "@/lib/services/spot-surf-report-service";
import { selectPublicDecisionWindow } from "@/lib/utils/public-forecast-facts";
import type { EnhancedForecastEntity } from "@/types/forecast";
import { at, beach, forecasts, sunTimes, tideSeries } from "./discovery/__fixtures__/pipes-window";

jest.mock("server-only", () => ({}));
jest.mock("next/server", () => ({ connection: jest.fn() }));
jest.mock("@/lib/services/discovery", () => ({ getBatchSunTimes: jest.fn() }));
jest.mock("@/lib/services/forecast/v5-display-gate", () => ({
  applyV51DisplayOverrideToForecasts: async (rows: EnhancedForecastEntity[]) => rows,
}));
jest.mock("@/lib/recommendations/major-event-hold/config", () => ({ MAJOR_EVENT_HOLD_MODE: "enforce" }));
jest.mock("@/lib/recommendations/major-event-hold/repository", () => ({ resolveMajorEventHolds: jest.fn() }));

const mockFrom = jest.fn();
jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: () => ({ from: mockFrom }),
}));

// Real hold validation requires a UUID. The fixture uses the name of the break.
const pipes = { ...beach, id: "11111111-1111-4111-8111-111111111111" };
const rows = forecasts.map((row) => ({ ...row, beach_id: pipes.id }));
const iso = (time: string): string => at(time).toISOString();

async function readAt(time: string, includeTomorrow = false, tideFailure = false): Promise<SpotSurfReportResult> {
  jest.setSystemTime(at(time));
  const nextDay = (value: string): string => new Date(Date.parse(value) + 86_400_000).toISOString();
  const grid = [...rows];
  const tides = [...tideSeries];
  if (includeTomorrow) {
    grid.push(...rows.map((row) => ({
      ...row, id: `tomorrow-${row.id}`, forecast_at: nextDay(row.forecast_at),
      tide_height: "2 ft", wave_height: "3 ft", wind_speed: "3 mph", wind_direction: "E",
    })));
    tides.push(...tideSeries.map(({ ts }) => ({ ts: nextDay(ts), heightFt: 2 })));
  }
  const tideRows = tides.map(({ ts, heightFt }) => ({
    beach_id: pipes.id, ts, tide_ft: heightFt, source: "noaa", station_id: "test", created_at: ts,
  }));
  mockFrom.mockImplementation((table: string) => {
    const query = {
      select: () => query, eq: () => query, in: () => query,
      gte: () => query, lt: () => query, order: () => query,
    };
    if (table === "enhanced_forecasts") Object.assign(query, { limit: async () => ({ data: grid, error: null }) });
    else if (table === "tide_forecasts") Object.assign(query, { range: async () => tideFailure
      ? { data: null, error: { message: "No hourly tides" } } : { data: tideRows, error: null } });
    else throw new Error(`Unexpected table ${table}`);
    return query;
  });
  const result = await getSpotSurfReportPublic(pipes);
  if (!result) throw new Error("Expected the public Pipes report");
  expect(JSON.stringify(result)).not.toContain('"sourceForecast"');
  expect(result.hourlyForecastDay).toBe("today");
  expect(result.hourlyForecasts?.map((row) => row.forecast_at)).toEqual(rows.map((row) => row.forecast_at));
  return result;
}

describe("Pipes public spot report on December 24 PST", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.mocked(getBatchSunTimes).mockResolvedValue(new Map([[pipes.id, sunTimes]]));
    jest.mocked(resolveMajorEventHolds).mockResolvedValue({ state: "resolved", holds: [] });
  });

  afterEach(() => jest.useRealTimers());

  it("keeps the 1 PM sample and names the 1:30 PM tide cutoff at 1:04 PM", async () => {
    const result = await readAt("13:04");
    expect(result.isTomorrow).toBe(false);
    expect(result.forecastContext).toMatchObject({
      contextType: "best_window", selectedRowTime: iso("13:00"), displayWindowStart: iso("12:15"),
      displayWindowEnd: iso("13:30"), displayEndReason: "tide", windSpeed: "5 mph", windDirection: "W",
    });
    expect(result.report).toMatchObject({
      verdict: "MAYBE", score: 41, tideHeight: "1.7ft", tidePhase: "falling", windSpeed: "5 mph",
      recommendationAvailability: { state: "available" },
    });
    expect(result.presentCall).toEqual({ verdict: "MAYBE", score: 57 });
    expect(selectPublicDecisionWindow(result.forecastContext, result.report)).toEqual({
      start: iso("12:15"), end: iso("13:30"),
    });
    expect(resolveMajorEventHolds).toHaveBeenCalledTimes(1);
  });

  it("removes the active band and the present call when a hold covers the session", async () => {
    jest.mocked(resolveMajorEventHolds).mockResolvedValueOnce({
      state: "resolved",
      holds: [{
        recordId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        holdId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        version: 1, status: "active", action: "suppress_positive", affectedCohorts: ["unknown"],
        scopeBeachIds: [pipes.id], validFrom: iso("13:00"), validUntil: iso("13:30"), expiresAt: iso("13:30"),
      }],
    });
    const result = await readAt("13:04");
    expect(result.report).toMatchObject({
      verdict: "NO", bestWindowStart: null, bestWindowEnd: null,
      recommendationAvailability: { state: "none", reasonCode: "major_event_hold" },
    });
    expect(result.presentCall).toBeUndefined();
    expect(result.forecastContext).toBeNull();
  });

  it.each(["11:57", "12:14", "12:15", "12:30", "12:59"])("keeps the full tide pass today at %s with tomorrow available", async (time) => {
    const result = await readAt(time, true);
    expect(result.isTomorrow).toBe(false);
    if (time === "11:57") expect(result.presentCall?.verdict).toBe("NO");
    expect(selectPublicDecisionWindow(result.forecastContext, result.report)).toEqual({
      start: iso("12:15"), end: iso("13:30"),
    });
  });

  it("preserves the rating but names no end on a failed hourly read", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const result = await readAt("13:04", true, true);
      expect(result.isTomorrow).toBe(false);
      expect(result.report.verdict).toBe("MAYBE");
      expect(result.forecastContext?.currentConditionsEndStatus).toBe("unknown");
      expect(selectPublicDecisionWindow(result.forecastContext, result.report)).toEqual({ start: null, end: null });
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it.each(["13:30", "14:37"])("offers no window after the cut at %s without a tomorrow forecast", async (time) => {
    const result = await readAt(time);
    expect(result.isTomorrow).toBe(false);
    expect(result.report).toMatchObject({
      verdict: "NO", score: null, bestWindowStart: null, bestWindowEnd: null,
      recommendationAvailability: { state: "available", holdEpoch: "no-positive-surf-call" },
    });
    expect(result.forecastContext).toMatchObject({
      contextType: "now", selectedRowTime: iso("13:00"), selectedWindowStart: null, selectedWindowEnd: null,
    });
    expect(selectPublicDecisionWindow(result.forecastContext, result.report)).toEqual({ start: null, end: null });
    expect(result.forecastContext).not.toHaveProperty("displayWindowEnd");
    expect(result.forecastContext).not.toHaveProperty("displayEndReason");
    expect(result.presentCall).toBeUndefined();
  });

  it.each(["13:30", "14:37"])("offers a valid tomorrow and keeps today's hourly forecasts at %s", async (time) => {
    const result = await readAt(time, true);
    expect(result.isTomorrow).toBe(true);
    expect(result.forecastContext).toMatchObject({
      localDate: "2026-12-25", contextType: "best_window",
      selectedRowTime: "2026-12-25T18:00:00.000Z", displayWindowStart: "2026-12-25T18:00:00.000Z",
      displayWindowEnd: "2026-12-25T20:30:00.000Z",
    });
    expect(result.report).toMatchObject({ verdict: "MAYBE", recommendationAvailability: { state: "available" } });
    expect(result.presentCall).toBeUndefined();
  });
});
