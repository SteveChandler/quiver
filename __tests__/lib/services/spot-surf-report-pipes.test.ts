/** @jest-environment node */

import { resolveMajorEventHolds } from "@/lib/recommendations/major-event-hold/repository";
import { getBatchSunTimes } from "@/lib/services/discovery";
import { getSpotSurfReportPublic, type SpotSurfReportResult } from "@/lib/services/spot-surf-report-service";
import { selectPublicDecisionWindow, selectPublicForecastReportFacts } from "@/lib/utils/public-forecast-facts";
import { withCurrentTide } from "@/lib/services/discovery/current-tide";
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

async function readAt(
  time: string, includeTomorrow = false, tideFailure = false, forecastRows = rows, spot = pipes,
): Promise<SpotSurfReportResult> {
  jest.setSystemTime(at(time));
  const nextDay = (value: string): string => new Date(Date.parse(value) + 86_400_000).toISOString();
  const grid = [...forecastRows];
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
  const result = await getSpotSurfReportPublic(spot);
  if (!result) throw new Error("Expected the public Pipes report");
  expect(JSON.stringify(result)).not.toContain('"sourceForecast"');
  expect(result.hourlyForecastDay).toBe("today");
  expect(result.hourlyForecasts?.map((row) => row.forecast_at)).toEqual(forecastRows.map((row) => row.forecast_at));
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
      verdict: "MAYBE", score: 57, tideHeight: "1.7ft", tidePhase: "falling", windSpeed: "5 mph",
      recommendationAvailability: { state: "available" },
    });
    expect(result.presentCall).toEqual({ verdict: "MAYBE", score: 57 });
    expect(result.report.whySentence).toBe("Small for this break — 1.2 ft with manageable wind.");
    expect(selectPublicForecastReportFacts(result.report)?.currentConditionsEnd)
      .toEqual(expect.stringMatching(/^2026-12-24T21:40:/));
    expect(selectPublicDecisionWindow(result.forecastContext, result.report)).toEqual({
      start: iso("12:15"), end: iso("13:30"),
    });
    expect(resolveMajorEventHolds).toHaveBeenCalledTimes(1);
  });

  it("uses the forecast bearing in the 1 PM row for the onshore explanation", async () => {
    const grid = rows.map((row) => row.id === "13:00" ? { ...row, wind_direction_deg: 270 } : row);
    expect(pipes.aspect_deg).toBe(248);
    const result = await readAt("13:04", false, false, grid);
    expect(result.report).toMatchObject({
      verdict: "MAYBE", score: 57, windType: "onshore",
      whySentence: "Small for this break — 1.2 ft with onshore wind.",
    });
  });

  it("does not promote a 4 ft row to guests when the same conditions rate a skip now", async () => {
    const larger = rows.map((row) => ({ ...row, wave_height: "4 ft" }));
    const result = await readAt("13:00", false, false, larger);
    expect(result.forecastContext?.selectedRowTime).toBe(iso("13:00"));
    expect(result.report.verdict).toBe("NO");
    expect(result.report.score).toBeLessThan(40);
    // Four feet is the upper edge of the range. Only a larger wave trips the size gate.
    expect(result.report.whySentence).toBe("Not worth paddling out right now.");
    expect(result.report.tiers?.beginner.trail).toBe("SKIP THIS ONE");
    expect(result.presentCall).toBeUndefined();
  });

  it("keeps a strong call through a wind shift while the score stays at 70 or more", async () => {
    const point = {
      ...pipes, name: "Stoners Point (San Blas)", lat: 21.5122, lon: -105.2642, timezone: "America/Mazatlan",
      break_type: "point", skill_level: "advanced", aspect_deg: 165, wind_offshore_deg: 345, wind_offshore_tol_deg: 30,
      preferred_tide_ft_min: null, preferred_tide_ft_max: null, preferred_tide_direction: null,
      max_wind_onshore_mph: null, max_wind_any_mph: null,
    };
    const swell = {
      ...rows[0], wave_height: "2.5 ft", wave_period: "12s", wave_direction: "W",
      swell_1_height: "1.8 ft", swell_1_period: "12s", swell_1_direction: "W",
      swell_2_height: "1.2 ft", swell_2_period: "5s", swell_2_direction: "WNW",
    };
    const grid = [
      { ...swell, forecast_at: iso("10:00"), wind_speed: "3 mph", wind_direction: "NW", wind_direction_deg: 315, tide_height: "2.5 ft", tide_status: "Rising" },
      { ...swell, id: "13:00", forecast_at: iso("13:00"), wind_speed: "5 mph", wind_direction: "W", wind_direction_deg: 281, tide_height: "2.3 ft", tide_status: "Falling" },
    ];
    const before = await readAt("11:59", false, false, grid, point);
    expect(before.report.verdict).toBe("YES");
    expect(before.forecastContext?.displayWindowEnd).toBe(iso("12:30"));
    const after = await readAt("12:15", false, false, grid, point);
    expect(after.presentCall?.score).toBeGreaterThanOrEqual(70);
    expect(after.presentCall?.verdict).toBe("YES");
    expect(after.report.verdict).toBe("YES");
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
      verdict: "NO", bestWindowStart: null, bestWindowEnd: null, currentConditionsEnd: null,
      recommendationAvailability: { state: "none", reasonCode: "major_event_hold" },
    });
    expect(result.presentCall).toBeUndefined();
    expect(result.forecastContext).toBeNull();
  });

  it("withholds a timed recommendation when only three-hour winds suggest a wind cutoff", async () => {
    const gusty = rows.map((row) => row.id === "16:00" ? { ...row, wind_speed: "44 mph", wind_direction: "W" } : row);
    const result = await readAt("13:04", false, false, gusty);
    expect(result.report.verdict).toBe("MAYBE");
    expect(result.forecastContext?.currentConditionsEndStatus).toBe("unknown");
    expect(selectPublicDecisionWindow(result.forecastContext, result.report)).toEqual({ start: null, end: null });
    const after = await readAt("13:31", true, false, gusty);
    expect(after.isTomorrow).toBe(true);
    expect(after.presentCall).toBeUndefined();
  });

  it("keeps the beach aspect when deciding whether strengthening wind is onshore", async () => {
    const nw = rows.map((row) => ({ ...row, wind_speed: row.id === "16:00" ? "44 mph" : "5 mph", wind_direction: "NW" }));
    const facing = await readAt("13:04", false, false, nw, { ...pipes, aspect_deg: 315 });
    const sheltered = await readAt("13:04", false, false, nw, { ...pipes, aspect_deg: 225 });
    expect(facing.forecastContext?.currentConditionsEndStatus).toBe("unknown");
    expect(sheltered.forecastContext?.displayEndReason).toBe("tide");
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
      expect(result.report.currentConditionsEnd).toBeUndefined();
      expect(result.forecastContext?.currentConditionsEndStatus).toBe("unknown");
      expect(selectPublicDecisionWindow(result.forecastContext, result.report)).toEqual({ start: null, end: null });
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("expires the present rating at the unrounded exit, even after the session closes", () => {
    const before = withCurrentTide(rows, pipes, tideSeries, at("13:30"));
    expect(before.skip).toBeNull();
    expect(before.tideExitAt?.getTime()).toBeGreaterThan(at("13:40").getTime());
    expect(before.tideExitAt?.getTime()).toBeLessThan(at("13:41").getTime());
    const after = withCurrentTide(rows, pipes, tideSeries, new Date(before.tideExitAt!.getTime() + 1));
    expect(after.skip?.message).toMatch(/too low/);
    expect(after.tideExitAt).toBeNull();
    expect(rows.find((row) => row.id === "13:00")?.tide_height).toBe("1.8 ft");
  });

  it("never promises the next crossing past a missing hour", () => {
    const gap = tideSeries.filter(({ ts }) => ts !== iso("14:00"));
    const before = withCurrentTide(rows, pipes, gap, at("12:45"));
    expect(before.tideExitAt).toBeNull();
    const during = withCurrentTide(rows, pipes, gap, at("13:30"));
    expect(during.forecasts.find((row) => row.id === "13:00")?.tide_height).toBeNull();
    expect(during.skip).toBeNull();
    expect(during.tideExitAt).toBeNull();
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
    expect(result.report).toMatchObject({ verdict: "YES", recommendationAvailability: { state: "available" } });
    expect(result.report.score).toBeGreaterThanOrEqual(70);
    expect(result.presentCall).toBeUndefined();
  });
});
