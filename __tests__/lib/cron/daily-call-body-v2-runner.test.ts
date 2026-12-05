/**
 * @jest-environment node
 */

jest.mock("@/lib/scoring/personal-board", () => {
  const actual = jest.requireActual("@/lib/scoring/personal-board");
  return { ...actual, recommendBoard: jest.fn(actual.recommendBoard) };
});

import type { SupabaseClient } from "@supabase/supabase-js";
import type { PoolBeach } from "@/lib/alerts/user-pool";
import {
  createDailyCallNwsLoader,
  DAILY_CALL_HAZARD_BUDGET_MS,
  runDailyCallCron,
  type DailyCallCandidate,
  type DailyCallDeps,
  type DailyCallProfile,
  type DailyCallRankingDeps,
} from "@/lib/cron/daily-call-runner";
import { DAILY_CALL_BODY_V2_ENABLED_FLAG } from "@/lib/flags/daily-call";
import { parseDailyCallPayload } from "@/lib/notifications/types/daily-call";
import { recommendBoard, type PersonalBoard } from "@/lib/scoring/personal-board";
import type { Database } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

const now = new Date("2026-09-16T13:00:00.000Z");
const userId = "10000000-0000-4000-8000-000000000001";
const blacksId = "20000000-0000-4000-8000-000000000001";
const supabase = {} as SupabaseClient<Database>;

const blacks: PoolBeach = {
  beach: {
    id: blacksId,
    name: "Blacks",
    short_name: "Blacks",
    slug: "blacks",
    timezone: "America/Los_Angeles",
    skill_level: "intermediate",
    break_type: "beach",
    lat: 32.88,
    lon: -117.25,
    wind_offshore_deg: 90,
    wind_offshore_tol_deg: 45,
    aspect_deg: 270,
  } as PoolBeach["beach"],
  relation: "home",
  distanceMiles: null,
};

const profile: DailyCallProfile = {
  id: userId,
  homeBeachId: blacksId,
  timezone: "America/Los_Angeles",
  dailyCallTime: "06:00",
  notifPushEnabled: true,
  notifForecastAlerts: true,
  experienceLevel: "advanced",
  maxDriveMinutes: null,
  location: null,
  homeBeach: blacks.beach,
};

function row(overrides: Partial<EnhancedForecastEntity> = {}): EnhancedForecastEntity {
  return {
    id: "forecast-1",
    beach_id: blacksId,
    forecast_at: "2026-09-16T15:00:00.000Z",
    forecast_date: "2026-09-16",
    forecast_time: "08:00:00",
    wave_height: "3.5",
    wave_period: "12",
    wave_direction: "SW",
    wind_speed: "3",
    wind_direction: "E",
    wind_direction_deg: 90,
    tide_height: "3",
    tide_status: "Rising",
    water_temp: "66",
    confidence_score: 90,
    data_source: "NOAA_NWS",
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
    ...overrides,
  };
}

// 8:00 to 9:40 AM PDT, closed by the wind.
function winner(): DailyCallCandidate & {
  sourceForecast: EnhancedForecastEntity;
  timezone: string;
  servingForecasts: EnhancedForecastEntity[];
  tideSamples: Array<{ at: string; heightFt: number }> | null;
  dayForecasts: EnhancedForecastEntity[];
  daylight: { sunrise: string; sunset: string };
} {
  const source = row();
  return {
    pool: blacks,
    window: {
      start: "2026-09-16T15:00:00.000Z",
      end: "2026-09-16T16:40:00.000Z",
      minutes: 100,
      drivers: [{ kind: "wind", edge: "end", at: "2026-09-16T16:40:00.000Z", approximate: true, label: "wind reaches 10mph" }],
    },
    physicalScore: 82,
    personalFit: 0,
    verdict: "go",
    decisionId: "decision-1",
    sessionDecision: { verdict: "go" },
    sourceForecast: source,
    timezone: "America/Los_Angeles",
    servingForecasts: [source, row({ id: "forecast-2", forecast_at: "2026-09-16T16:00:00.000Z", wind_speed: "4" })],
    // Hourly from 6 AM PDT, rising to an 11 AM high.
    tideSamples: [1, 1.5, 2, 2.5, 3, 3.3, 3].map((heightFt, hour) => ({
      at: new Date(Date.parse("2026-09-16T13:00:00.000Z") + hour * 3_600_000).toISOString(), heightFt,
    })),
    // Light offshore every hour from 6 AM to 6 PM PDT.
    dayForecasts: Array.from({ length: 13 }, (_, hour) => row({
      id: `day-${hour}`, forecast_at: new Date(Date.parse("2026-09-16T13:00:00.000Z") + hour * 3_600_000).toISOString(),
    })),
    daylight: { sunrise: "2026-09-16T13:41:00.000Z", sunset: "2026-09-17T02:03:00.000Z" },
  };
}

const TEMPLATE_BODY = "Offshore through ~9:40, then it turns.";

function deps(overrides: Partial<DailyCallDeps & DailyCallRankingDeps> = {}): Partial<DailyCallDeps & DailyCallRankingDeps> {
  return {
    isEnabled: () => true,
    isUserAllowed: () => true,
    usesSharedRanking: () => false,
    loadProfiles: jest.fn(async () => [profile]),
    resolveTimezone: () => "America/Los_Angeles",
    getSunrise: () => null,
    loadPool: jest.fn(async () => [blacks]),
    buildCandidates: jest.fn(async () => ({ candidates: [winner()], hadForecasts: true, noInWindowRowCount: 0 })),
    resolveHeldBeaches: jest.fn(async () => new Map()),
    alreadySentToday: jest.fn(async () => false),
    loadSwellEventKey: jest.fn(async () => null),
    loadRecentTitleIds: jest.fn(async () => []),
    selectTitle: jest.fn(() => ({ id: "d05", title: "Wind stays polite. Blacks 8 to 9:40", body: TEMPLATE_BODY, fallback: false })),
    enqueue: jest.fn(async () => ({ enqueued: true as const, eventId: "event-1" })),
    loadHazard: jest.fn(async () => null),
    loadBoardsForPicks: jest.fn(async () => []),
    loadStationTideTurns: jest.fn(async () => null),
    ...overrides,
  };
}

async function run(overrides: Partial<DailyCallDeps & DailyCallRankingDeps> = {}) {
  const mocked = deps(overrides);
  const summary = await runDailyCallCron({ now, supabase, deps: mocked });
  const calls = (mocked.enqueue as jest.Mock).mock.calls;
  return { summary, mocked, payload: calls[0]?.[0].payload as Record<string, unknown> | undefined };
}

const V2_BODY = "Chest high, 3–4 ft at 12s, with light offshore wind all morning. "
  + "Best before the wind picks up around 9:40 AM. Rising tide the whole window.";

describe("Daily Call v2 body flag", () => {
  const saved = process.env[DAILY_CALL_BODY_V2_ENABLED_FLAG];
  afterEach(() => {
    if (saved === undefined) delete process.env[DAILY_CALL_BODY_V2_ENABLED_FLAG];
    else process.env[DAILY_CALL_BODY_V2_ENABLED_FLAG] = saved;
  });

  it.each([undefined, "false", "1", "TRUE"])("sends the template body, without body_version or loads, when the flag is %p", async (value) => {
    if (value === undefined) delete process.env[DAILY_CALL_BODY_V2_ENABLED_FLAG];
    else process.env[DAILY_CALL_BODY_V2_ENABLED_FLAG] = value;
    // Without an injected switch the runner reads the real env flag.
    const { payload, mocked } = await run();
    expect(payload?.reason).toBe(TEMPLATE_BODY);
    expect(payload).not.toHaveProperty("body_version");
    expect(mocked.loadHazard).not.toHaveBeenCalled();
    expect(mocked.loadBoardsForPicks).not.toHaveBeenCalled();
    expect(mocked.loadStationTideTurns).not.toHaveBeenCalled();
  });

  it("writes the v2 body and tags the payload when the flag is on", async () => {
    process.env[DAILY_CALL_BODY_V2_ENABLED_FLAG] = "true";
    const { payload, mocked } = await run();
    expect(payload?.reason).toBe(V2_BODY);
    expect(payload?.body_version).toBe("v2");
    expect(payload?.title).toBe("Wind stays polite. Blacks 8 to 9:40");
    expect(parseDailyCallPayload(payload)).toMatchObject({ reason: V2_BODY, body_version: "v2" });
    expect(mocked.loadHazard).toHaveBeenCalledWith({
      beachId: blacksId,
      timezone: "America/Los_Angeles",
      now,
      span: { startsAt: "2026-09-16T15:00:00.000Z", endsAt: "2026-09-16T16:40:00.000Z" },
    });
    expect(mocked.loadBoardsForPicks).toHaveBeenCalledWith(userId);
  });

  it("adds the hazard sentence the loader returns", async () => {
    const { payload } = await run({ isBodyV2Enabled: () => true, loadHazard: jest.fn(async () => "high_rip_current" as const) });
    expect(payload?.reason).toBe(`${V2_BODY} NWS beach hazards statement out for rip currents.`);
  });

  it("names the board Beach Detail picks only when the size sits in its ideal band", async () => {
    const thruster: PersonalBoard = { id: "b1", name: "Thruster", board_type: "thruster" };
    const { payload } = await run({ isBodyV2Enabled: () => true, loadBoardsForPicks: jest.fn(async () => [thruster]) });
    expect(payload?.reason).toBe(`${V2_BODY} Good size for your shortboard.`);

    const tiny = { ...winner(), sourceForecast: row({ wave_height: "0.8" }) };
    tiny.servingForecasts = [tiny.sourceForecast];
    const small = await run({
      isBodyV2Enabled: () => true,
      loadBoardsForPicks: jest.fn(async () => [thruster]),
      buildCandidates: jest.fn(async () => ({ candidates: [tiny], hadForecasts: true, noInWindowRowCount: 0 })),
    });
    expect(small.payload?.reason).not.toContain("Good size");
  });

  it("withholds the board sentence when the row serving the window's start disagrees with the source row", async () => {
    const thruster: PersonalBoard = { id: "b1", name: "Thruster", board_type: "thruster" };
    const withStartRow = (startRow: EnhancedForecastEntity) => {
      const candidate = winner();
      candidate.servingForecasts = [startRow, candidate.sourceForecast];
      candidate.dayForecasts = candidate.dayForecasts.map((value) =>
        value.forecast_at === startRow.forecast_at ? startRow : value);
      return run({
        isBodyV2Enabled: () => true,
        loadBoardsForPicks: jest.fn(async () => [thruster]),
        buildCandidates: jest.fn(async () => ({ candidates: [candidate], hadForecasts: true, noInWindowRowCount: 0 })),
      });
    };
    // The window opens on a row too small for the board.
    const small = await withStartRow(row({ id: "start", wave_height: "0.8" }));
    expect(small.payload?.reason).toBe(V2_BODY);

    // The window opens on a row whose pick is another class.
    const actual = jest.requireActual<typeof import("@/lib/scoring/personal-board")>("@/lib/scoring/personal-board");
    jest.mocked(recommendBoard).mockImplementation((boards, forecast, beach, experience) => {
      const pick = actual.recommendBoard(boards, forecast, beach, experience);
      return pick && forecast.id === "start" ? { ...pick, boardClass: "fish" } : pick;
    });
    try {
      const otherClass = await withStartRow(row({ id: "start" }));
      expect(otherClass.payload?.reason).toBe(V2_BODY);
    } finally {
      jest.mocked(recommendBoard).mockImplementation(actual.recommendBoard);
    }
  });

  it("reads the board for the window's start from the day's rows when the push goes out inside the window", async () => {
    const thruster: PersonalBoard = { id: "b1", name: "Thruster", board_type: "thruster" };
    // Sent at 9 AM, inside the 8:00 to 9:40 window: the serving rows start at 9 AM, the window at 8 AM.
    const candidate = winner();
    const nine = candidate.servingForecasts[1];
    candidate.servingForecasts = [nine];
    candidate.sourceForecast = nine;
    candidate.dayForecasts = candidate.dayForecasts.map((value) =>
      value.forecast_at === "2026-09-16T15:00:00.000Z" ? row({ id: "eight", wave_height: "0.8" }) : value);
    const { payload } = await run({
      isBodyV2Enabled: () => true,
      loadBoardsForPicks: jest.fn(async () => [thruster]),
      buildCandidates: jest.fn(async () => ({ candidates: [candidate], hadForecasts: true, noInWindowRowCount: 0 })),
    });
    expect(payload?.reason).not.toContain("Good size");
  });

  it("prints the station table's turn time the tide-station route serves", async () => {
    const noDrivers = winner();
    noDrivers.window = { ...noDrivers.window, drivers: [] };
    const loadStationTideTurns = jest.fn(async () => [
      { at: "2026-09-16T13:20:00.000Z", type: "low" as const },
      { at: "2026-09-16T18:04:00.000Z", type: "high" as const },
    ]);
    const { payload } = await run({
      isBodyV2Enabled: () => true,
      loadStationTideTurns,
      buildCandidates: jest.fn(async () => ({ candidates: [noDrivers], hadForecasts: true, noInWindowRowCount: 0 })),
    });
    expect(loadStationTideTurns).toHaveBeenCalledWith({ beachId: blacksId, timezone: "America/Los_Angeles", now });
    expect(payload?.reason).toBe("Chest high, 3–4 ft at 12s, with light offshore wind all morning. Rising tide the whole window, high at 11:04 AM.");
  });

  it("keeps the tide sentence without a time when the station read fails, and counts it", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const { payload, summary } = await run({
      isBodyV2Enabled: () => true,
      loadStationTideTurns: jest.fn(async () => { throw new Error("db down"); }),
    });
    expect(summary.sent).toBe(1);
    expect(summary.skippedCounts.tide_turns_load_failed).toBe(1);
    expect(payload?.reason).toBe(V2_BODY);
    warn.mockRestore();
  });

  it("reads the hazard and the boards at once", async () => {
    const boardsRead = jest.fn(async () => []);
    let boardsStartedFirst = false;
    await run({
      isBodyV2Enabled: () => true,
      loadHazard: jest.fn(async () => {
        await Promise.resolve();
        boardsStartedFirst = boardsRead.mock.calls.length === 1;
        return null;
      }),
      loadBoardsForPicks: boardsRead,
    });
    expect(boardsStartedFirst).toBe(true);
  });

  it("abandons a hazard read that never answers after its budget and still sends", async () => {
    jest.useFakeTimers({ now });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const mocked = deps({ isBodyV2Enabled: () => true, loadHazard: jest.fn(() => new Promise<never>(() => undefined)) });
      const running = runDailyCallCron({ now, supabase, deps: mocked });
      await jest.advanceTimersByTimeAsync(DAILY_CALL_HAZARD_BUDGET_MS - 1);
      expect(mocked.enqueue).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(mocked.enqueue).toHaveBeenCalledTimes(1);
      const summary = await running;
      expect(summary.sent).toBe(1);
      expect(summary.skippedCounts.hazard_load_failed).toBe(1);
      expect((mocked.enqueue as jest.Mock).mock.calls[0][0].payload.reason).toBe(V2_BODY);
    } finally {
      warn.mockRestore();
      jest.useRealTimers();
    }
  });

  it("still sends, without the hazard sentence, when the hazard read fails, and counts it", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const { payload, summary } = await run({
      isBodyV2Enabled: () => true,
      loadHazard: jest.fn(async () => { throw new Error("NWS down"); }),
    });
    expect(summary.sent).toBe(1);
    expect(summary.errors).toBe(0);
    expect(summary.skippedCounts.hazard_load_failed).toBe(1);
    expect(payload?.reason).toBe(V2_BODY);
    expect(payload?.body_version).toBe("v2");
    warn.mockRestore();
  });

  it("still sends, without the board sentence, when the board read fails, and counts it", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const { payload, summary } = await run({
      isBodyV2Enabled: () => true,
      loadBoardsForPicks: jest.fn(async () => { throw new Error("boards down"); }),
    });
    expect(summary.sent).toBe(1);
    expect(summary.skippedCounts.board_load_failed).toBe(1);
    expect(payload?.reason).toBe(V2_BODY);
    warn.mockRestore();
  });

  it("does not swallow an unrelated failure in the hazard or board catch", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const { summary } = await run({
      isBodyV2Enabled: () => true,
      enqueue: jest.fn(async () => { throw new Error("queue down"); }),
    });
    expect(summary.sent).toBe(0);
    expect(summary.errors).toBe(1);
    expect(summary.skippedCounts.hazard_load_failed).toBeUndefined();
    expect(summary.skippedCounts.board_load_failed).toBeUndefined();
    error.mockRestore();
  });

  it("does not swallow a board-scoring fault that sits outside the two read catches", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const scoring = jest.mocked(recommendBoard).mockImplementationOnce(() => { throw new Error("scoring bug"); });
    const { summary, mocked } = await run({
      isBodyV2Enabled: () => true,
      loadBoardsForPicks: jest.fn(async () => [{ id: "b1", name: "Thruster", board_type: "thruster" }]),
    });
    expect(scoring).toHaveBeenCalled();
    expect(mocked.enqueue).not.toHaveBeenCalled();
    expect(summary.errors).toBe(1);
    expect(summary.skippedCounts.board_load_failed).toBeUndefined();
    expect(summary.skippedCounts.hazard_load_failed).toBeUndefined();
    error.mockRestore();
  });

  it("writes no Good-until for a window with no end driver, only the tide", async () => {
    const noDrivers = { ...winner() };
    noDrivers.window = { ...noDrivers.window, drivers: [] };
    const { payload, summary } = await run({
      isBodyV2Enabled: () => true,
      buildCandidates: jest.fn(async () => ({ candidates: [noDrivers], hadForecasts: true, noInWindowRowCount: 0 })),
    });
    expect(payload?.reason).toBe("Chest high, 3–4 ft at 12s, with light offshore wind all morning. Rising tide the whole window.");
    expect(summary.skippedCounts.tide_copy_missing).toBeUndefined();
  });

  it("leaves the tide out and counts it when neither samples nor rows can say it", async () => {
    const noTide = { ...winner(), tideSamples: null };
    noTide.window = { ...noTide.window, drivers: [] };
    noTide.servingForecasts = [row({ tide_status: "Rising" }), row({ id: "forecast-2", tide_status: "Falling" })];
    const { payload, summary } = await run({
      isBodyV2Enabled: () => true,
      buildCandidates: jest.fn(async () => ({ candidates: [noTide], hadForecasts: true, noInWindowRowCount: 0 })),
    });
    expect(payload?.reason).toBe("Chest high, 3–4 ft at 12s, with light offshore wind all morning.");
    expect(summary.sent).toBe(1);
    expect(summary.skippedCounts.tide_copy_missing).toBe(1);
  });

  it("falls back to the template when the source row has no wind", async () => {
    const calmUnknown = { ...winner(), sourceForecast: row({ wind_speed: null }) };
    const { payload } = await run({
      isBodyV2Enabled: () => true,
      buildCandidates: jest.fn(async () => ({ candidates: [calmUnknown], hadForecasts: true, noInWindowRowCount: 0 })),
    });
    expect(payload?.reason).toBe(TEMPLATE_BODY);
    expect(payload).not.toHaveProperty("body_version");
  });
});

describe("createDailyCallNwsLoader", () => {
  const read = (zone: string, beachId = blacksId) => ({ zone, beachId, now });

  it("does not retry, and a failed zone fails at once for the rest of the run", async () => {
    const load = jest.fn(async () => { throw new Error("NWS down"); });
    const loader = createDailyCallNwsLoader(load);
    await expect(loader(read("caz043"))).rejects.toThrow("NWS down");
    expect(load).toHaveBeenCalledTimes(1);
    // A second profile at another beach in the same zone.
    await expect(loader(read("CAZ043", "20000000-0000-4000-8000-000000000002"))).rejects.toThrow("NWS down");
    expect(load).toHaveBeenCalledTimes(1);
    // Another zone is still read.
    await expect(loader(read("CAZ552"))).rejects.toThrow("NWS down");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("abandons a zone that never answers after the budget and remembers it", async () => {
    jest.useFakeTimers({ now });
    try {
      const load = jest.fn(() => new Promise<never>(() => undefined));
      const loader = createDailyCallNwsLoader(load);
      const first = loader(read("CAZ043")).catch((error: unknown) => error);
      await jest.advanceTimersByTimeAsync(DAILY_CALL_HAZARD_BUDGET_MS);
      expect(await first).toEqual(expect.objectContaining({ message: `read over ${DAILY_CALL_HAZARD_BUDGET_MS} ms` }));
      await expect(loader(read("CAZ043", "20000000-0000-4000-8000-000000000002"))).rejects.toThrow();
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it("reads the zone again after a success", async () => {
    const load = jest.fn(async () => []);
    const loader = createDailyCallNwsLoader(load);
    await expect(loader(read("CAZ043"))).resolves.toEqual([]);
    await expect(loader(read("CAZ043"))).resolves.toEqual([]);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
