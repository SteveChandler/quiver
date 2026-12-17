/** @jest-environment node */

import { DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS, resolveLocationAnchor } from "@/lib/alerts/location-freshness";
import { calculateDistanceInMiles } from "@/lib/utils/distance-utils";
import { compareWeekScoutWindows } from "@/lib/services/discovery/week-scout";
import type { WeekScoutDayResponse, WeekScoutWindowResponse } from "@/lib/services/discovery/week-scout";
import {
  cronRunInstant, describeAnchor, describeCandidateCall, describeDayCandidates, describeDaySession, describeForecastInputs,
  describeSentDecision, HOME_REPLAY_LABELS, homeReplayUserLocation, missingParityEnv, parseParityArgs, rankDayAt,
  readCandidateInputs, redactIds, redactStream,
} from "@/scripts/check-call-parity";

const USER_ID = "00000000-0000-4000-8000-000000000001";

describe("parseParityArgs", () => {
  it("accepts a UUID and an optional local date in either flag order", () => {
    expect(parseParityArgs(["--user", USER_ID])).toEqual({ userId: USER_ID });
    expect(parseParityArgs(["--date", "2024-02-29", "--user", USER_ID])).toEqual({ userId: USER_ID, date: "2024-02-29" });
  });

  it("requires --user", () => {
    expect(() => parseParityArgs([])).toThrow("--user is required");
    expect(() => parseParityArgs(["--date", "2026-10-11"])).toThrow("--user is required");
    expect(() => parseParityArgs(["--user"])).toThrow("Missing value for --user");
  });

  it("rejects a bad UUID", () => {
    expect(() => parseParityArgs(["--user", "nope"])).toThrow("--user must be a UUID");
    expect(() => parseParityArgs(["--user", `${USER_ID}x`])).toThrow("--user must be a UUID");
  });

  it.each(["2026-02-29", "2026-04-31", "2026-13-01", "2026-00-01", "2026-10-00", "2026-1-01", "tomorrow"])("rejects invalid date %s", (date) => {
    expect(() => parseParityArgs(["--user", USER_ID, "--date", date])).toThrow("--date must be a valid YYYY-MM-DD");
  });

  it("rejects missing dates, unknown flags and duplicate flags", () => {
    expect(() => parseParityArgs(["--user", USER_ID, "--date"])).toThrow("Missing value for --date");
    expect(() => parseParityArgs(["--user", USER_ID, "--other", "value"])).toThrow("Unknown flag: --other");
    expect(() => parseParityArgs(["--user", "--date", "2026-10-11"])).toThrow("Missing value for --user");
    expect(() => parseParityArgs(["--user", USER_ID, "--user", USER_ID])).toThrow("Duplicate flag: --user");
  });

  it("accepts --candidates from 1 to 50 in any flag order", () => {
    expect(parseParityArgs(["--user", USER_ID, "--candidates", "5"])).toEqual({ userId: USER_ID, candidates: 5 });
    expect(parseParityArgs(["--candidates", "50", "--date", "2026-12-09", "--user", USER_ID]))
      .toEqual({ userId: USER_ID, date: "2026-12-09", candidates: 50 });
    expect(parseParityArgs(["--user", USER_ID, "--candidates", "1"])).toEqual({ userId: USER_ID, candidates: 1 });
  });

  it.each(["0", "51", "2.5", "abc", "-1", "5x", " 5"])("rejects --candidates %p", (value) => {
    expect(() => parseParityArgs(["--user", USER_ID, "--candidates", value])).toThrow("--candidates must be an integer from 1 to 50");
  });

  it("rejects a missing or duplicate --candidates", () => {
    expect(() => parseParityArgs(["--user", USER_ID, "--candidates"])).toThrow("Missing value for --candidates");
    expect(() => parseParityArgs(["--user", USER_ID, "--candidates", "3", "--candidates", "4"])).toThrow("Duplicate flag: --candidates");
  });
});

describe("describeDayCandidates", () => {
  const NOW = new Date("2026-12-09T14:00:00.000Z");
  const OPEN = { start: "2026-12-09T18:00:00.000Z", end: "2026-12-09T20:30:00.000Z" };
  // Synthetic beaches only: FAR is 20 miles from the anchor, NEAR 5.
  const BEACHES: Record<string, { name: string; miles: number }> = {
    "aaaaaaaa-0000-4000-8000-000000000001": { name: "Far Point", miles: 20 },
    "bbbbbbbb-0000-4000-8000-000000000002": { name: "Near Reef", miles: 5 },
    "cccccccc-0000-4000-8000-000000000003": { name: "Mid Jetty", miles: 12 },
  };
  const [FAR, NEAR, MID] = Object.keys(BEACHES);

  function windowOf(id: string, beachId: string, score: number, overrides: Record<string, unknown> = {}): WeekScoutWindowResponse {
    return {
      id, beachId, conditionScore: score, rankingScore: score,
      start: OPEN.start, end: OPEN.end, displayWindowStart: OPEN.start, displayWindowEnd: OPEN.end, peakTime: OPEN.start,
      isBeachDayBest: true, verdict: "worth_it", personalVerdict: "go", personalLabel: "GOOD", safe: true, rideable: true,
      bucket: "midday", confidence: null, takeaway: null, rankedSpots: [],
      forecast: { waveHeight: null, period: null, swellDirection: null, windSpeed: null, windDirection: null, tideHeightFt: null, tidePhase: null, freshnessAt: "2026-12-09T13:50:00.000Z" },
      ...overrides,
    } as unknown as WeekScoutWindowResponse;
  }

  function dayOf(windows: WeekScoutWindowResponse[], bestWindowId: string | null): WeekScoutDayResponse {
    return { localDate: "2026-12-09", windows, bestWindowId, bestDayWindow: null, exclusionReasons: [] } as unknown as WeekScoutDayResponse;
  }

  function run(day: WeekScoutDayResponse, options: { limit?: number; sessionCandidateId?: string | null; anchor?: boolean } = {}) {
    return describeDayCandidates({
      day,
      sessionCandidateId: options.sessionCandidateId ?? null,
      now: NOW,
      closeBufferMs: 0,
      limit: options.limit ?? 10,
      beachName: (beachId) => BEACHES[beachId]?.name,
      distanceMiles: (beachId) => (options.anchor === false ? undefined : BEACHES[beachId]?.miles),
      compareWindows: compareWeekScoutWindows,
    });
  }

  it("ranks a 72.0 far window over a 71.9 near window: a band edge, gap 0.1", () => {
    const rows = run(dayOf([windowOf("w-near", NEAR, 71.9), windowOf("w-far", FAR, 72.0)], "w-far"));
    expect(rows.map((row) => [row.windowId, row.rank, row.band])).toEqual([["w-far", 1, 24], ["w-near", 2, 23]]);
    expect(rows[0].gapToFirst).toBe(0);
    expect(rows[1].gapToFirst).toBe(0.1);
  });

  it("ranks the nearer beach first inside one band, and shows a negative gap for the higher score", () => {
    const rows = run(dayOf([windowOf("w-far", FAR, 73.4), windowOf("w-near", NEAR, 72.1)], "w-near"));
    expect(rows.map((row) => row.windowId)).toEqual(["w-near", "w-far"]);
    expect(rows[0].band).toBe(rows[1].band);
    expect(rows[1].gapToFirst).toBe(-1.3);
    expect(rows.map((row) => row.distanceMiles)).toEqual([5, 20]);
  });

  it("orders by the raw ranking score with no anchor, and reports no distance", () => {
    const rows = run(dayOf([windowOf("w-near", NEAR, 72.1), windowOf("w-far", FAR, 73.4)], "w-far"), { anchor: false });
    expect(rows.map((row) => row.windowId)).toEqual(["w-far", "w-near"]);
    expect(rows.every((row) => row.distanceMiles === null)).toBe(true);
  });

  it("separates the nominated window from the day call when the nominated window has closed", () => {
    const closed = windowOf("w-closed", FAR, 80, {
      start: "2026-12-09T11:00:00.000Z", end: "2026-12-09T13:30:00.000Z",
      displayWindowStart: "2026-12-09T11:00:00.000Z", displayWindowEnd: "2026-12-09T13:30:00.000Z",
    });
    const rows = run(dayOf([closed, windowOf("w-open", NEAR, 70)], "w-closed"), { sessionCandidateId: "w-open" });
    const byId = new Map(rows.map((row) => [row.windowId, row]));
    expect(byId.get("w-closed")).toMatchObject({ isNominated: true, isDayCall: false, open: false, isSessionPick: false });
    expect(byId.get("w-open")).toMatchObject({ isNominated: false, isDayCall: true, open: true, isSessionPick: true });
  });

  it("keeps the nominated window past the limit at its true rank", () => {
    const day = dayOf([windowOf("w-1", FAR, 90), windowOf("w-2", MID, 80), windowOf("w-3", NEAR, 60)], "w-3");
    const rows = run(day, { limit: 1 });
    expect(rows.map((row) => [row.windowId, row.rank, row.isNominated, row.isDayCall])).toEqual([
      ["w-1", 1, false, false],
      ["w-3", 3, true, true],
    ]);
  });

  it("reports the raw window when the display pair is not valid", () => {
    const rows = run(dayOf([windowOf("w-raw", NEAR, 70, { displayWindowStart: "", displayWindowEnd: "" })], "w-raw"));
    expect(rows[0]).toMatchObject({ start: OPEN.start, end: OPEN.end });
  });

  it("does not change the input order", () => {
    const windows = [windowOf("w-near", NEAR, 71.9), windowOf("w-far", FAR, 72.0)];
    run(dayOf(windows, null));
    expect(windows.map((window) => window.id)).toEqual(["w-near", "w-far"]);
  });

  it("returns short ids and no user, latitude or longitude fields", () => {
    const [row] = run(dayOf([windowOf("w-1", FAR, 70)], "w-1"));
    expect(Object.keys(row).sort()).toEqual([
      "band", "beach", "beachId", "conditionScore", "distanceMiles", "end", "gapToFirst", "isBeachDayBest", "isDayCall",
      "isNominated", "isPreSessionBest", "isSessionPick", "open", "personalLabel", "personalVerdict", "rank", "rankingScore", "rideable",
      "rowFreshnessAt", "safe", "start", "verdict", "windowId",
    ]);
    expect(row.beachId).toBe("aaaaaaaa");
    expect(row.beach).toBe("Far Point");
    expect(Object.keys(row).filter((key) => /lat|lon|user/i.test(key))).toEqual([]);
  });

  it("reports a session-aligned day, and leaves the rule unknown on a response without the pre-session best", () => {
    const day = dayOf([windowOf("w-1", FAR, 90), windowOf("w-2", NEAR, 70)], "w-2");
    expect(describeDaySession(day, "w-2")).toEqual({
      windowCount: 2, bestWindowId: "w-2", preSessionBestWindowId: null, preSessionInWindows: null, sessionOverrode: null,
      sessionOnDayD: true, sessionAligned: true, exclusionReasons: [],
    });
    expect(describeDaySession(day, "w-other-day")).toMatchObject({ sessionOnDayD: false, sessionAligned: false });
    expect(describeDaySession(dayOf([windowOf("w-1", FAR, 90), windowOf("w-2", NEAR, 70)], "w-1"), "w-2"))
      .toMatchObject({ sessionOnDayD: true, sessionAligned: false });
    expect(describeDaySession(undefined, null)).toEqual({
      windowCount: 0, bestWindowId: null, preSessionBestWindowId: null, preSessionInWindows: null, sessionOverrode: null,
      sessionOnDayD: false, sessionAligned: false, exclusionReasons: [],
    });
  });

  it("says whether the pre-session window is still in the compacted windows", () => {
    const windows = [windowOf("w-1", FAR, 90), windowOf("w-2", NEAR, 70)];
    const kept = { ...dayOf(windows, "w-2"), preSessionBestWindowId: "w-1" } as WeekScoutDayResponse;
    const dropped = { ...dayOf(windows, "w-2"), preSessionBestWindowId: "w-compacted" } as WeekScoutDayResponse;
    expect(describeDaySession(kept, "w-2").preSessionInWindows).toBe(true);
    expect(describeDaySession(dropped, "w-2")).toMatchObject({ preSessionInWindows: false, sessionOverrode: true });
    expect(describeDaySession({ ...dayOf([], null), preSessionBestWindowId: null } as WeekScoutDayResponse, null).preSessionInWindows).toBeNull();
  });

  it("tells a session override from a day best that the day rank kept", () => {
    const windows = [windowOf("w-1", FAR, 90), windowOf("w-2", MID, 80), windowOf("w-3", NEAR, 60)];
    const overridden = { ...dayOf(windows, "w-3"), preSessionBestWindowId: "w-2" } as WeekScoutDayResponse;
    expect(describeDaySession(overridden, "w-3")).toMatchObject({ preSessionBestWindowId: "w-2", sessionOverrode: true, sessionAligned: true });
    const kept = { ...dayOf(windows, "w-1"), preSessionBestWindowId: "w-1" } as WeekScoutDayResponse;
    expect(describeDaySession(kept, "w-1")).toMatchObject({ preSessionBestWindowId: "w-1", sessionOverrode: false });
    const rows = run(overridden, { limit: 1, sessionCandidateId: "w-3" });
    expect(rows.map((row) => [row.windowId, row.rank, row.isPreSessionBest, row.isNominated, row.isSessionPick])).toEqual([
      ["w-1", 1, false, false, false],
      ["w-2", 2, true, false, false],
      ["w-3", 3, false, true, true],
    ]);
  });
});

describe("describeForecastInputs", () => {
  const rows = [
    { forecast_at: "2026-12-09T18:00:00Z", updated_at: "2026-12-09T13:50:00Z", wave_height: "3-4", wind_speed: "5" },
    { forecast_at: "2026-12-09T19:00:00Z", updated_at: "2026-12-09T13:50:00Z", wave_height: "3-4", wind_speed: "6" },
  ];

  it("changes the digest when a row other than the representative one changes", () => {
    const before = describeForecastInputs(rows);
    const after = describeForecastInputs([rows[0], { ...rows[1], wind_speed: "14" }]);
    expect(after.digest).not.toBe(before.digest);
    expect(after.newestUpdatedAt).toBe(before.newestUpdatedAt);
  });

  it("changes the digest and the newest write when a row is rewritten", () => {
    const after = describeForecastInputs([rows[0], { ...rows[1], updated_at: "2026-12-09T14:51:00Z" }]);
    expect(after.digest).not.toBe(describeForecastInputs(rows).digest);
    expect(after.newestUpdatedAt).toBe("2026-12-09T14:51:00Z");
  });

  it("does not depend on the row order and ignores fields outside the inputs", () => {
    const reordered = describeForecastInputs([{ ...rows[1], raw_forecast: { big: true } }, rows[0]]);
    expect(reordered).toEqual(describeForecastInputs(rows));
    expect(reordered.rows).toBe(2);
    expect(reordered.digest).toMatch(/^[0-9a-f]{12}$/);
  });

  it("gives no newest write for no rows or invalid times", () => {
    expect(describeForecastInputs([])).toMatchObject({ rows: 0, newestUpdatedAt: null });
    expect(describeForecastInputs([{ forecast_at: "x", updated_at: "not a time" }]).newestUpdatedAt).toBeNull();
  });
});

describe("cronRunInstant", () => {
  it.each([
    ["2026-12-09T14:00:00.000Z", "2026-12-09T14:08:00.000Z"],
    ["2026-12-09T14:08:00.000Z", "2026-12-09T14:08:00.000Z"],
    ["2026-12-09T14:08:00.001Z", "2026-12-09T15:08:00.000Z"],
    ["2026-12-09T14:30:00.000Z", "2026-12-09T15:08:00.000Z"],
    ["2026-12-09T23:30:00.000Z", "2026-12-10T00:08:00.000Z"],
  ])("serves a send instant of %s in the %s run", (send, run) => {
    expect(cronRunInstant(new Date(send)).toISOString()).toBe(run);
  });

  it("closes a window that ends 35 minutes after a 06:00 send before the 06:08 run", () => {
    const send = new Date("2026-12-09T14:00:00.000Z");
    const end = new Date("2026-12-09T14:35:00.000Z").getTime();
    const bufferMs = 30 * 60 * 1000;
    expect(end - send.getTime() >= bufferMs).toBe(true);
    expect(end - cronRunInstant(send).getTime() >= bufferMs).toBe(false);
  });
});

describe("log redaction", () => {
  const BEACH_ID = "bbbbbbbb-0000-4000-8000-000000000002";

  it("keeps the first 8 characters of every UUID and changes nothing else", () => {
    expect(redactIds(`No active profile found for ${USER_ID}`)).toBe("No active profile found for 00000000");
    expect(redactIds(`{"userId":"${USER_ID}","beachId":"${BEACH_ID.toUpperCase()}"}`)).toBe('{"userId":"00000000","beachId":"BBBBBBBB"}');
    expect(redactIds(`daily-call:${BEACH_ID}:2026-12-09T20:00:00.000Z`)).toBe("daily-call:bbbbbbbb:2026-12-09T20:00:00.000Z");
    expect(redactIds("window 1ac719a6d39baf34df03224b at 33.79")).toBe("window 1ac719a6d39baf34df03224b at 33.79");
  });

  it("redacts string and byte chunks written to a stream", () => {
    const written: unknown[] = [];
    const stream = { write: (chunk: unknown): boolean => { written.push(chunk); return true; } };
    redactStream(stream as never);
    stream.write(`[daily-call] ranking_verdict_mismatch {"userId":"${USER_ID}"}\n`);
    stream.write(Buffer.from(`Call parity failed: No active profile found for ${USER_ID}\n`));
    expect(written).toEqual([
      '[daily-call] ranking_verdict_mismatch {"userId":"00000000"}\n',
      "Call parity failed: No active profile found for 00000000\n",
    ]);
  });

  it("drops an encoding given for bytes once they are UTF-8 text, and keeps the callback", () => {
    const calls: unknown[][] = [];
    const stream = { write: (...args: unknown[]): boolean => { calls.push(args); return true; } };
    redactStream(stream as never);
    const done = (): void => undefined;
    (stream.write as (...args: unknown[]) => boolean)(Buffer.from(`id ${USER_ID}`), "base64", done);
    (stream.write as (...args: unknown[]) => boolean)(`id ${USER_ID}`, "utf8", done);
    expect(calls).toEqual([["id 00000000", done], ["id 00000000", "utf8", done]]);
  });
});

describe("readCandidateInputs", () => {
  const ROWS = [{ forecast_at: "2026-12-09T18:00:00Z", updated_at: "2026-12-09T13:50:00Z", wave_height: "3-4" }];
  const FROM_CRON = new Map([["beach-cron", { rows: 1, newestUpdatedAt: "2026-12-09T13:50:00Z", digest: "aaaaaaaaaaaa" }]]);

  it("keeps the cron's own read, reads the other beaches, and records a failed read on its beach", async () => {
    const loadRows = jest.fn(async (beachId: string) => {
      if (beachId === "beach-504") throw new Error("Failed to load daily-call forecasts: 504");
      return beachId === "beach-unknown" ? null : ROWS;
    });
    const inputs = await readCandidateInputs({
      beachIds: ["beach-cron", "beach-after", "beach-504", "beach-unknown"], fromCron: FROM_CRON, loadRows, isFatal: () => false,
    });
    expect(loadRows).not.toHaveBeenCalledWith("beach-cron");
    expect(inputs.get("beach-cron")).toEqual({ ...FROM_CRON.get("beach-cron"), readBy: "cron" });
    expect(inputs.get("beach-after")).toMatchObject({ rows: 1, newestUpdatedAt: "2026-12-09T13:50:00Z", readBy: "after" });
    expect(inputs.get("beach-504")).toEqual({ readBy: "after", error: "Failed to load daily-call forecasts: 504" });
    expect(inputs.has("beach-unknown")).toBe(false);
  });

  it("stops on a fatal error instead of recording it", async () => {
    const fatal = new Error("ReadOnlyViolation: POST /rest/v1/profiles");
    await expect(readCandidateInputs({
      beachIds: ["beach-after"], fromCron: new Map(), loadRows: async () => { throw fatal; }, isFatal: (error) => error === fatal,
    })).rejects.toBe(fatal);
  });
});

describe("candidate call line", () => {
  const PAYLOAD = {
    beach_name: "Near Reef", beach_id: "bbbbbbbb-0000-4000-8000-000000000002", window_local: "12–2:30 PM",
    window_start: "2026-12-09T20:00:00.000Z", window_end: "2026-12-09T22:30:00.000Z",
    session_decision: { verdict: "go", selection: { evidence: { conditionScore: 84 } } },
  };

  it("reads the cron row score and verdict, and nothing from a malformed decision", () => {
    expect(describeSentDecision(PAYLOAD.session_decision)).toEqual({ cronRowScore: 84, verdict: "go" });
    expect(describeSentDecision(null)).toEqual({ cronRowScore: null, verdict: null });
    expect(describeSentDecision("go")).toEqual({ cronRowScore: null, verdict: null });
    expect(describeSentDecision({ verdict: 1, selection: { evidence: { conditionScore: "84" } } })).toEqual({ cronRowScore: null, verdict: null });
  });

  it("shortens the user and beach ids", () => {
    expect(describeCandidateCall(USER_ID, PAYLOAD, "no enqueue")).toEqual({
      user: "00000000", sent: true, beach: "Near Reef", beachId: "bbbbbbbb", windowLocal: "12–2:30 PM",
      windowStart: PAYLOAD.window_start, windowEnd: PAYLOAD.window_end, cronRowScore: 84, verdict: "go",
    });
    expect(describeCandidateCall(USER_ID, undefined, "no_go_window=1; errors=0")).toEqual({
      user: "00000000", sent: false, reason: "no_go_window=1; errors=0",
    });
  });
});

describe("missingParityEnv", () => {
  it("names both missing variables", () => {
    expect(missingParityEnv({})).toEqual(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  });

  it("names only the missing variable", () => {
    expect(missingParityEnv({ NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9" })).toEqual(["SUPABASE_SERVICE_ROLE_KEY"]);
    expect(missingParityEnv({ SUPABASE_SERVICE_ROLE_KEY: "placeholder" })).toEqual(["NEXT_PUBLIC_SUPABASE_URL"]);
  });

  it("accepts both variables and ignores unrelated variables", () => {
    expect(missingParityEnv({ NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9", SUPABASE_SERVICE_ROLE_KEY: "placeholder", OTHER: "value" })).toEqual([]);
  });

  it("treats empty and whitespace-only values as missing", () => {
    expect(missingParityEnv({ NEXT_PUBLIC_SUPABASE_URL: " ", SUPABASE_SERVICE_ROLE_KEY: "" })).toEqual(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  });
});

it("imports without fetching, installing guards or running main", () => {
  const fetchSpy = jest.spyOn(globalThis, "fetch");
  const errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
  const originalExitCode = process.exitCode;
  const originalLogLevel = process.env.LOG_LEVEL;
  try {
    jest.isolateModules(() => {
      const imported = require("@/scripts/check-call-parity") as typeof import("@/scripts/check-call-parity");
      expect(imported.parseParityArgs(["--user", USER_ID])).toEqual({ userId: USER_ID });
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(globalThis.fetch).toBe(fetchSpy);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(originalExitCode);
    expect(process.env.LOG_LEVEL).toBe(originalLogLevel);
  } finally {
    fetchSpy.mockRestore();
    errorSpy.mockRestore();
  }
});

describe("rankDayAt", () => {
  it("passes the replay instant to every ranking call, over any clock the caller gives", async () => {
    const at = new Date("2026-11-16T14:00:00.000Z");
    const rankDay = jest.fn(async () => ({ days: [] }) as never);
    const args = {
      userId: USER_ID, poolBeachIds: ["a"], driveRadiusMiles: 10, timezone: "America/Los_Angeles",
      localDate: "2026-11-16", sessionTime: null, anchor: null,
    };
    await rankDayAt(rankDay, at)(args);
    await rankDayAt(rankDay, at)({ ...args, now: new Date("2026-11-16T15:43:00.000Z") });
    expect(rankDay).toHaveBeenNthCalledWith(1, { ...args, now: at });
    expect(rankDay).toHaveBeenNthCalledWith(2, { ...args, now: at });
  });
});

describe("Home replay anchor", () => {
  const home = { lat: 32.75, lon: -117.25 };
  const fix = { lat: 32.8, lon: -117.21, captured_at: "2026-11-14T11:00:00Z" };
  const at = new Date("2026-11-14T14:00:00Z");

  it("gives Home the cron's anchor for a 3 h old fix 4 mi from home", () => {
    expect(calculateDistanceInMiles(fix, home)).toBeCloseTo(4, 0);
    const cron = resolveLocationAnchor(fix, at, home, DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS);
    expect(cron).toEqual({ source: "location", anchor: { lat: 32.8, lon: -117.21 } });
    expect(homeReplayUserLocation("cron-anchor", fix, at, cron)).toEqual(cron.anchor);
    expect(describeAnchor("location", homeReplayUserLocation("cron-anchor", fix, at, cron)!, fix.captured_at, at))
      .toBe(describeAnchor(cron.source, cron.anchor, fix.captured_at, at));
  });

  it("keeps the no-fix model on the home beach when the fix is past Home's 15 minutes", () => {
    const cron = resolveLocationAnchor(fix, at, home, DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS);
    expect(homeReplayUserLocation("no-fix", fix, at, cron)).toBeUndefined();
    expect(homeReplayUserLocation("no-fix", fix, new Date("2026-11-14T11:10:00Z"), cron)).toEqual({ lat: 32.8, lon: -117.21 });
    expect(HOME_REPLAY_LABELS["no-fix"]).toBe("Home with no fix (home anchor)");
  });

  it("uses the home beach on both models when the cron used the home beach", () => {
    const cron = resolveLocationAnchor(fix, new Date("2026-11-15T11:00:01Z"), home, DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS);
    expect(cron.source).toBe("home");
    expect(homeReplayUserLocation("cron-anchor", fix, at, cron)).toBeUndefined();
  });

  it("states source, coordinates to 2 decimals and the snapshot age", () => {
    expect(describeAnchor("location", { lat: 32.8049, lon: -117.2051 }, fix.captured_at, at)).toBe("location (32.80, -117.21); snapshot age 3.00 h");
    expect(describeAnchor("none", null, null, at)).toBe("none (none); snapshot age none");
  });
});
