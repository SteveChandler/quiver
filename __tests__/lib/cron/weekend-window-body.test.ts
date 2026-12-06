/**
 * @jest-environment node
 */

import type { DailyCallBodyV2Deps } from "@/lib/cron/daily-call-runner";
import {
  localDateOf,
  moreSpotsSentence,
  weekendWindowTitle,
  windowPartOfDay,
  withMoreSpots,
  writeWeekendWindowBody,
  type WeekendWindowBodyRequest,
} from "@/lib/cron/weekend-window-body";
import { conditionsParts } from "@/lib/notifications/copy/daily-call-body";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

const timezone = "America/Los_Angeles";
// Friday noon PST; the lead window is Sunday 10 AM to 12:30 PM.
const now = new Date("2026-12-04T20:00:00.000Z");
const window = { start: "2026-12-06T18:00:00.000Z", end: "2026-12-06T20:30:00.000Z" };

const scripps = {
  id: "20000000-0000-4000-8000-000000000001",
  name: "Scripps Pier",
  short_name: "Scripps",
  slug: "scripps",
  timezone,
  skill_level: "intermediate",
  break_type: "beach",
  lat: 32.87,
  lon: -117.25,
  wind_offshore_deg: 90,
  wind_offshore_tol_deg: 45,
  aspect_deg: 270,
} as unknown as Beach;

function row(at: string, overrides: Partial<EnhancedForecastEntity> = {}): EnhancedForecastEntity {
  return {
    id: `forecast-${at}`,
    beach_id: scripps.id,
    forecast_at: at,
    forecast_date: "2026-12-06",
    forecast_time: "00:00:00",
    wave_height: "3.5",
    wave_period: "12",
    wave_direction: "W",
    wind_speed: "3",
    wind_direction: "E",
    wind_direction_deg: 90,
    tide_height: "3",
    tide_status: "Rising",
    water_temp: "60",
    confidence_score: 90,
    data_source: "NOAA_NWS",
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
    ...overrides,
  };
}

const dayRows = [
  row("2026-12-06T15:00:00.000Z"),
  row("2026-12-06T18:00:00.000Z"),
  row("2026-12-06T21:00:00.000Z"),
];

function deps(overrides: Partial<Required<DailyCallBodyV2Deps>> = {}): Required<DailyCallBodyV2Deps> {
  return {
    loadBeachDay: jest.fn(async () => ({ forecasts: dayRows, tideSamples: null })),
    loadHazard: jest.fn(async () => null),
    loadBoardsForPicks: jest.fn(async () => []),
    // The station table: low at 8 AM, high at 2:30 PM, so the tide rises through the window.
    loadStationTideTurns: jest.fn(async () => [
      { at: "2026-12-06T16:00:00.000Z", type: "low" as const },
      { at: "2026-12-06T22:30:00.000Z", type: "high" as const },
    ]),
    ...overrides,
  };
}

function request(overrides: Partial<WeekendWindowBodyRequest> = {}): WeekendWindowBodyRequest {
  return {
    profile: { id: "user-1", experienceLevel: "intermediate" },
    beach: scripps,
    window,
    peakTime: "2026-12-06T18:30:00.000Z",
    shown: { waveHeight: "3.5", period: "12", windSpeed: "3" },
    timezone,
    qualifyingCount: 3,
    now,
    ...overrides,
  };
}

function summary(): { skippedCounts: Record<string, number> } {
  return { skippedCounts: {} };
}

describe("writeWeekendWindowBody", () => {
  it("writes the mock's title, the Daily Call conditions and tide sentences, then the more-spots sentence", async () => {
    const reads = deps();
    const result = await writeWeekendWindowBody(request(), reads, summary());

    const parts = conditionsParts({
      sourceForecast: dayRows[1], servingForecasts: null, dayForecasts: null, daylight: null, beach: scripps as never,
      window: { ...window, drivers: [] }, timezone, comparison: null, boardClass: null, hazardSentence: null,
      stationTideTurns: null, tideSamples: null,
    });
    expect(parts?.size).toBe("Chest high, 3–4 ft at 12s");
    expect(result).toEqual({
      status: "written",
      copy: {
        title: "Sunday midday. Scripps 10 AM to 12:30 PM",
        body: `${parts!.size}, with light offshore wind. Rising tide the whole window, high at 2:30 PM. Two more spots look good this weekend.`,
      },
    });
    // The lead window's own day, not the Friday of the send.
    expect(reads.loadBeachDay).toHaveBeenCalledWith({ beach: scripps, timezone, localDate: "2026-12-06" });
    expect(reads.loadHazard).toHaveBeenCalledWith(expect.objectContaining({
      beachId: scripps.id, span: { startsAt: window.start, endsAt: window.end },
    }));
  });

  it("adds the NWS hazard sentence when one is in effect for the window", async () => {
    const result = await writeWeekendWindowBody(request({ qualifyingCount: 1 }), deps({
      loadHazard: jest.fn(async () => "high_rip_current" as const),
    }), summary());
    expect(result.status === "written" && result.copy.body).toMatch(
      /Rising tide the whole window, high at 2:30 PM\. NWS beach hazards statement out for rip currents\.$/,
    );
  });

  it("sends no body when the row it would describe disagrees with the lead result", async () => {
    for (const shown of [
      { waveHeight: "4.5", period: "12", windSpeed: "3" },
      { waveHeight: "3.5", period: "15", windSpeed: "3" },
      { waveHeight: "3.5", period: "12", windSpeed: "9" },
    ]) {
      expect(await writeWeekendWindowBody(request({ shown }), deps(), summary())).toEqual({ status: "source_mismatch" });
    }
  });

  it("sends no body without rows, or when the writer has no wind to describe", async () => {
    expect(await writeWeekendWindowBody(request(), deps({
      loadBeachDay: jest.fn(async () => ({ forecasts: [], tideSamples: null })),
    }), summary())).toEqual({ status: "no_rows" });
    const noWind = dayRows.map((value) => ({ ...value, wind_speed: null }));
    expect(await writeWeekendWindowBody(request({ shown: { waveHeight: "3.5", period: "12", windSpeed: null } }), deps({
      loadBeachDay: jest.fn(async () => ({ forecasts: noWind, tideSamples: null })),
    }), summary())).toEqual({ status: "no_body" });
  });

  it("costs only the tide time when the station read fails, and counts it", async () => {
    const counts = summary();
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const result = await writeWeekendWindowBody(request({ qualifyingCount: 1 }), deps({
      loadBeachDay: jest.fn(async () => ({
        forecasts: dayRows,
        tideSamples: [15, 16, 17, 18, 19, 20, 21, 22].map((hour, index) => ({
          at: `2026-12-06T${hour}:00:00.000Z`, heightFt: 1 + index * 0.5,
        })),
      })),
      loadStationTideTurns: jest.fn(async () => { throw new Error("station table unavailable"); }),
    }), counts);
    warn.mockRestore();
    // The day's tide samples still give the tide's way through the window, with no turn time.
    expect(result.status === "written" && result.copy.body).toMatch(/Rising tide the whole window\.$/);
    expect(counts.skippedCounts.tide_turns_load_failed).toBe(1);
  });
});

describe("weekend window copy parts", () => {
  it("names the part of day from the whole window", () => {
    const at = (start: string, end: string) => windowPartOfDay({ start, end }, timezone);
    expect(at("2026-12-06T15:00:00.000Z", "2026-12-06T19:30:00.000Z")).toBe("morning");
    expect(at("2026-12-06T18:00:00.000Z", "2026-12-06T20:30:00.000Z")).toBe("midday");
    expect(at("2026-12-06T20:00:00.000Z", "2026-12-06T23:00:00.000Z")).toBe("afternoon");
    expect(at("2026-12-07T01:00:00.000Z", "2026-12-07T02:00:00.000Z")).toBe("evening");
  });

  it("drops the part of day before the day when the title passes 40 characters", () => {
    const shores = { ...scripps, name: "La Jolla Shores", short_name: null } as unknown as Beach;
    const late = { start: "2026-12-07T00:00:00.000Z", end: "2026-12-07T02:00:00.000Z" };
    expect(weekendWindowTitle(shores, late, timezone)).toBe("Sunday. La Jolla Shores 4 to 6 PM");
    expect(weekendWindowTitle(scripps, window, timezone)).toBe("Sunday midday. Scripps 10 AM to 12:30 PM");
  });

  it("keeps the title within 40 characters with the Daily Call's short form", () => {
    const long = { ...scripps, name: "Torrey Pines State Beach North", short_name: null } as unknown as Beach;
    const title = weekendWindowTitle(long, window, timezone);
    expect(title).toBe("Torrey Pines State… 10 AM to 12:30 PM");
    expect([...title].length).toBeLessThanOrEqual(40);
  });

  it("spells the other qualifying results, and drops that sentence first past 240 characters", () => {
    expect(moreSpotsSentence(1)).toBe("");
    expect(moreSpotsSentence(2)).toBe("One more spot looks good this weekend.");
    expect(moreSpotsSentence(3)).toBe("Two more spots look good this weekend.");
    const fits = "x".repeat(200);
    expect(withMoreSpots(fits, 3)).toBe(`${fits} Two more spots look good this weekend.`);
    const tooLong = "x".repeat(210);
    expect(withMoreSpots(tooLong, 3)).toBe(tooLong);
  });

  it("dates the send in the origin timezone", () => {
    expect(localDateOf(now, timezone)).toBe("2026-12-04");
    expect(localDateOf(new Date("2026-12-05T07:30:00.000Z"), timezone)).toBe("2026-12-04");
  });
});
