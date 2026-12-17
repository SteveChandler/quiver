/**
 * @jest-environment node
 */

import { readFileSync } from "fs";
import { GET as weeklyGet } from "@/app/api/cron/weekly-streak-reminder/route";
import { NOTIFICATION_REGISTRY } from "@/lib/notifications/registry";

const mockEnqueueNotification = jest.fn();
jest.mock("@/lib/cron/outcome", () => ({
  withCronOutcome: jest.fn(async (_options: unknown, handler: () => Promise<unknown>) => handler()),
}));

const mockInsert = jest.fn();
const mockFrom = jest.fn((table: string) => buildQuery(table));

jest.mock("@/lib/cron/observability", () => ({
  withObservedCron: jest.fn((_route: string, handler) => handler),
}));

jest.mock("@/lib/middleware/api-wrappers", () => ({
  createSuccessResponse: jest.fn((data, status = 200) => ({
    json: jest.fn(() =>
      Promise.resolve({ success: true, data, timestamp: new Date().toISOString() })
    ),
    status,
  })),
  createErrorResponse: jest.fn((error, details, status = 500) => ({
    json: jest.fn(() =>
      Promise.resolve({ success: false, error, details, timestamp: new Date().toISOString() })
    ),
    status,
  })),
  handleApiError: jest.fn((error) => ({
    json: jest.fn(() =>
      Promise.resolve({
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
        timestamp: new Date().toISOString(),
      })
    ),
    status: 500,
  })),
  validateCronRequest: jest.fn(() => true),
}));

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(() => ({
    from: mockFrom,
  })),
}));

jest.mock("@/lib/notifications/enqueue", () => ({
  enqueueNotification: (...args: unknown[]) => mockEnqueueNotification(...args),
}));

interface TableState {
  rows: Array<Record<string, unknown>>;
  selectError?: { message: string } | null;
  insertError?: { message: string } | null;
  errorOffset?: number;
}

interface Filter {
  op: "eq" | "gte" | "lt" | "in" | "is" | "or";
  column: string;
  value: unknown;
}

const tableState: Record<string, TableState> = {};
const queryReads: Array<{
  table: string;
  filters: Filter[];
  range: [number, number] | null;
  count: number;
}> = [];
let rowCap = 1000;
const originalAllowlist = process.env.STREAK_REMINDER_TEST_USER_IDS;

function applyFilters(
  rows: Array<Record<string, unknown>>,
  filters: Filter[]
): Array<Record<string, unknown>> {
  return rows.filter((row) =>
    filters.every((filter) => {
      const value = row[filter.column];
      if (filter.op === "eq") return value === filter.value;
      if (filter.op === "gte") return String(value) >= String(filter.value);
      if (filter.op === "lt") return String(value) < String(filter.value);
      if (filter.op === "in") {
        return Array.isArray(filter.value) && filter.value.includes(value);
      }
      if (filter.op === "or") {
        return String(filter.value).split(",").some((clause) => {
          const [column, operator, ...rest] = clause.split(".");
          const expected = rest.join(".");
          if (operator === "is" && expected === "null") return (row[column] ?? null) === null;
          if (operator === "neq") return row[column] !== expected;
          if (operator === "eq") return row[column] === expected;
          throw new Error(`Unsupported or clause: ${clause}`);
        });
      }
      return value === filter.value;
    })
  );
}

function buildQuery(table: string) {
  const filters: Filter[] = [];
  const builder: Record<string, unknown> = {};
  let range: [number, number] | null = null;
  const orders: string[] = [];
  builder.range = jest.fn((from: number, to: number) => {
    range = [from, to];
    return builder;
  });
  builder.select = jest.fn(() => builder);
  builder.eq = jest.fn((column: string, value: unknown) => {
    filters.push({ op: "eq", column, value });
    return builder;
  });
  builder.gte = jest.fn((column: string, value: unknown) => {
    filters.push({ op: "gte", column, value });
    return builder;
  });
  builder.lt = jest.fn((column: string, value: unknown) => {
    filters.push({ op: "lt", column, value });
    return builder;
  });
  builder.in = jest.fn((column: string, value: unknown[]) => {
    filters.push({ op: "in", column, value });
    return builder;
  });
  builder.is = jest.fn((column: string, value: unknown) => {
    filters.push({ op: "is", column, value });
    return builder;
  });
  builder.or = jest.fn((expression: string) => {
    filters.push({ op: "or", column: "", value: expression });
    return builder;
  });
  builder.order = jest.fn((column: string) => {
    orders.push(column);
    return builder;
  });
  builder.insert = jest.fn((payload: Record<string, unknown>) => {
    mockInsert(table, payload);
    const row = tableState[table] ?? { rows: [] };
    return Promise.resolve({ error: row.insertError ?? null });
  });
  builder.then = (
    onFulfilled: (value: unknown) => unknown,
    onRejected?: (reason: unknown) => unknown
  ) => {
    const row = tableState[table] ?? { rows: [] };
    const filtered = applyFilters(row.rows, filters).sort((a, b) => {
      for (const column of orders) {
        const result = String(a[column]).localeCompare(String(b[column]));
        if (result !== 0) return result;
      }
      return 0;
    });
    const offset = range?.[0] ?? 0;
    const limit = Math.min(rowCap, range ? range[1] - offset + 1 : rowCap);
    const data = filtered.slice(offset, offset + limit);
    queryReads.push({ table, filters, range, count: data.length });
    const resolved = {
      data,
      error: row.errorOffset === offset
        ? { message: "page failed" }
        : row.selectError ?? null,
    };
    return Promise.resolve(resolved).then(onFulfilled, onRejected);
  };
  return builder;
}

function seed(table: string, rows: Array<Record<string, unknown>>): void {
  tableState[table] = { rows };
}

function mockRequest(): Request {
  return {
    headers: { get: jest.fn(() => "Bearer test-cron-secret") },
  } as unknown as Request;
}

beforeEach(() => {
  jest.clearAllMocks();
  queryReads.length = 0;
  rowCap = 1000;
  for (const key of Object.keys(tableState)) delete tableState[key];
  delete process.env.STREAK_REMINDER_TEST_USER_IDS;
  jest.useFakeTimers().setSystemTime(new Date("2026-06-22T12:00:00.000Z"));
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
  mockEnqueueNotification.mockResolvedValue({
    enqueued: true,
    eventId: "evt-streak",
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  if (originalAllowlist === undefined) {
    delete process.env.STREAK_REMINDER_TEST_USER_IDS;
  } else {
    process.env.STREAK_REMINDER_TEST_USER_IDS = originalAllowlist;
  }
});

describe("streak reminder registry entries", () => {
  it("registers the weekly push type behind notif_reminders with quiet hours", () => {
    const weekly = NOTIFICATION_REGISTRY.weekly_streak_reminder;

    expect(weekly.channels).toEqual(["push"]);
    expect(weekly.prefs.master.push).toBe("notif_push_enabled");
    expect(weekly.prefs.perType.push).toBe("notif_reminders");
    expect(weekly.quietHours.mode).toBe("defer");
  });

  it("builds the weekly reminder push payload", () => {
    const payload = NOTIFICATION_REGISTRY.weekly_streak_reminder.buildPushPayload!({
      streak: 3,
    });

    expect(payload).toMatchObject({
      title: "Keep your streak alive",
      body: "Your 3-week streak ends today. Log a session to keep it going.",
      data: { type: "weekly_streak_reminder", streak: 3 },
    });
  });

  it("says tomorrow when the streak ends on the user's next local date", () => {
    const build = NOTIFICATION_REGISTRY.weekly_streak_reminder.buildPushPayload!;
    expect(build({ streak: 3, ends: "tomorrow" }).body)
      .toBe("Your 3-week streak ends tomorrow. Log a session to keep it going.");
    expect(build({ streak: 3, ends: "today" }).body)
      .toBe("Your 3-week streak ends today. Log a session to keep it going.");
  });

  it("rejects an unknown end day instead of saying today", () => {
    expect(() => NOTIFICATION_REGISTRY.weekly_streak_reminder.validatePayload({ streak: 3, ends: "monday" })).toThrow();
  });

  it("runs hourly on UTC Sunday, off minute 0, with the Sentry monitor on the same schedule", () => {
    const config = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> };
    const schedule = config.crons.find((cron) => cron.path === "/api/cron/weekly-streak-reminder")?.schedule ?? "";
    const [minute, hour, dayOfMonth, month, dayOfWeek] = schedule.split(" ");
    expect(Number(minute)).toBeGreaterThan(0);
    expect([hour, dayOfMonth, month, dayOfWeek]).toEqual(["*", "*", "*", "0"]);
    expect(readFileSync("app/api/cron/weekly-streak-reminder/route.ts", "utf8")).toContain(`schedule: "${schedule}"`);
  });
});

describe("weekly-streak-reminder cron", () => {
  it("selects only enabled users with a live previous-week streak and no session this week", async () => {
    // Pacific send hour: 2 h before the app's UTC week ends (15:00 PDT).
    jest.setSystemTime(new Date("2026-06-21T22:22:00.000Z"));
    seed("profiles", [
      { id: "u-active", notif_reminders: true },
      { id: "u-this-week", notif_reminders: true },
      { id: "u-off", notif_reminders: false },
      { id: "u-logged", notif_reminders: true },
      { id: "u-short", notif_reminders: true },
    ]);
    seed("streak_reminder_log", [
      {
        user_id: "u-logged",
        reminder_type: "weekly_streak",
        period_key: "2026-25",
      },
    ]);
    seed("sessions", [
      { user_id: "u-active", arrival_time: "2026-06-08T15:00:00.000Z", deleted_at: null },
      { user_id: "u-active", arrival_time: "2026-06-01T15:00:00.000Z", deleted_at: null },
      { user_id: "u-active", arrival_time: "2026-06-16T15:00:00.000Z", deleted_at: "2026-06-16T16:00:00.000Z" },
      { user_id: "u-this-week", arrival_time: "2026-06-16T15:00:00.000Z", deleted_at: null },
      { user_id: "u-this-week", arrival_time: "2026-06-08T15:00:00.000Z", deleted_at: null },
      { user_id: "u-off", arrival_time: "2026-06-08T15:00:00.000Z", deleted_at: null },
      { user_id: "u-logged", arrival_time: "2026-06-08T15:00:00.000Z", deleted_at: null },
      { user_id: "u-short", arrival_time: "2026-05-25T15:00:00.000Z", deleted_at: null },
    ]);

    const response = await weeklyGet(mockRequest());
    const body = await response.json();

    expect(body.success).toBe(true);
    expect(body.data.summary.periodKey).toBe("2026-25");
    expect(body.data.summary.candidates).toBe(1);
    expect(body.data.summary.sent).toBe(1);
    expect(body.data.summary.skipped).toMatchObject({
      remindersDisabled: 1,
      alreadyLogged: 1,
      alreadyLoggedThisWeek: 1,
      streakTooShort: 1,
    });
    expect(mockEnqueueNotification).toHaveBeenCalledWith({
      type: "weekly_streak_reminder",
      recipientUserId: "u-active",
      payload: {
        streak: 2,
        period_key: "2026-25",
        ends: "today",
        notification_category: "session_growth",
        trigger_source: "weekly_streak_reminder",
        relevance_confidence: "medium",
        beach_confidence: "low",
        assumed_attendance: false,
      },
      dedupeKey: "weekly_streak:u-active:2026-25",
    });
    expect(mockInsert).toHaveBeenCalledWith("streak_reminder_log", {
      user_id: "u-active",
      reminder_type: "weekly_streak",
      period_key: "2026-25",
    });
  });

  // The app's streak (get_user_streaks) counts weeks from Monday 00:00 UTC, so west of UTC
  // the visible streak ends before local midnight; the send stays 2 h ahead of that end.
  // East of UTC that end is on the next local date, so the push says "tomorrow".
  it.each([
    { zone: "America/Los_Angeles", hourStart: "2026-06-21T22:00:00.000Z", local: "15:00 PDT", ends: "today" },
    { zone: "America/Los_Angeles", hourStart: "2026-12-20T22:00:00.000Z", local: "14:00 PST", ends: "today" },
    { zone: "America/Denver", hourStart: "2026-06-21T22:00:00.000Z", local: "16:00 MDT", ends: "today" },
    { zone: "America/Chicago", hourStart: "2026-06-21T22:00:00.000Z", local: "17:00 CDT", ends: "today" },
    { zone: "America/New_York", hourStart: "2026-06-21T21:00:00.000Z", local: "17:00 EDT", ends: "today" },
    { zone: "Pacific/Honolulu", hourStart: "2026-06-21T22:00:00.000Z", local: "12:00 HST", ends: "today" },
    // At UTC+0 the streak ends at local midnight, so the last moment to log is still today.
    { zone: "Europe/London", hourStart: "2026-12-20T17:00:00.000Z", local: "17:00 GMT", ends: "today" },
    { zone: "UTC", hourStart: "2026-06-21T17:00:00.000Z", local: "17:00 UTC", ends: "today" },
    { zone: "Europe/London", hourStart: "2026-06-21T16:00:00.000Z", local: "17:00 BST", ends: "tomorrow" },
    { zone: "Asia/Kolkata", hourStart: "2026-06-21T11:30:00.000Z", local: "17:00 IST", ends: "tomorrow" },
    { zone: "Asia/Tokyo", hourStart: "2026-06-21T08:00:00.000Z", local: "17:00 JST", ends: "tomorrow" },
  ])("sends to $zone once, in the hour from $local on the last day of the week, ending $ends", async ({ zone, hourStart, ends }) => {
    const start = new Date(hourStart).getTime();
    const sunday = hourStart.slice(0, 10);
    const daysBefore = (days: number): string =>
      new Date(Date.parse(`${sunday}T12:00:00.000Z`) - days * 86_400_000).toISOString();
    seed("profiles", [{ id: "u-zone", notif_reminders: true, timezone: zone }]);
    seed("sessions", [
      { user_id: "u-zone", arrival_time: daysBefore(11), deleted_at: null },
      { user_id: "u-zone", arrival_time: daysBefore(18), deleted_at: null },
    ]);

    const skippedAt = async (offsetMinutes: number): Promise<number> => {
      jest.setSystemTime(new Date(start + offsetMinutes * 60_000));
      const response = await weeklyGet(mockRequest());
      return (await response.json()).data.summary.skipped.outsideSendHour;
    };

    // The hourly runs before, inside and after the send hour.
    expect(await skippedAt(-38)).toBe(1);
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(await skippedAt(22)).toBe(0);
    expect(await skippedAt(82)).toBe(1);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification).toHaveBeenCalledWith(expect.objectContaining({
      recipientUserId: "u-zone",
      payload: expect.objectContaining({ streak: 2, ends }),
    }));
  });

  it("does not remind a 1-week streak", async () => {
    jest.setSystemTime(new Date("2026-06-21T22:22:00.000Z"));
    seed("profiles", [
      { id: "u-one", notif_reminders: true },
      { id: "u-two", notif_reminders: true },
    ]);
    seed("sessions", [
      { user_id: "u-one", arrival_time: "2026-06-08T15:00:00.000Z", deleted_at: null },
      { user_id: "u-two", arrival_time: "2026-06-08T15:00:00.000Z", deleted_at: null },
      { user_id: "u-two", arrival_time: "2026-06-01T15:00:00.000Z", deleted_at: null },
    ]);

    const body = await (await weeklyGet(mockRequest())).json();

    expect(body.data.summary.skipped.streakTooShort).toBe(1);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification).toHaveBeenCalledWith(expect.objectContaining({
      recipientUserId: "u-two",
      payload: expect.objectContaining({ streak: 2 }),
    }));
  });
});

describe("weekly streak pagination and UTC weeks", () => {
  function session(userId: string, arrivalTime: string): Record<string, unknown> {
    return { id: `${userId}:${arrivalTime}`, user_id: userId, arrival_time: arrivalTime, deleted_at: null };
  }

  it("counts relevant sessions beyond row 1000 and paginates each bounded read", async () => {
    jest.setSystemTime(new Date("2026-06-21T22:22:00.000Z"));
    seed("profiles", [
      { id: "u-busy", notif_reminders: true },
      { id: "u-late", notif_reminders: true },
      { id: "u-off", notif_reminders: false },
      { id: "u-outside", notif_reminders: true },
    ]);
    process.env.STREAK_REMINDER_TEST_USER_IDS = "u-busy,u-late,u-off";
    seed("sessions", [
      ...Array.from({ length: 1001 }, (_, i) => ({ ...session("u-busy", "2026-06-08T15:00:00.000Z"), id: String(i).padStart(4, "0") })),
      session("u-late", "2026-06-08T15:00:00.000Z"),
      session("u-late", "2026-06-01T15:00:00.000Z"),
      session("u-off", "2026-06-08T15:00:00.000Z"),
      session("u-outside", "2026-06-08T15:00:00.000Z"),
      { ...session("u-late", "2026-06-16T15:00:00.000Z"), deleted_at: "2026-06-17T00:00:00.000Z" },
    ]);

    const response = await weeklyGet(mockRequest());
    expect(response.status).toBe(200);
    // u-busy's 1001 rows are all one week: a 1-week streak, which no longer gets a reminder.
    expect((await response.json()).data.summary.skipped.streakTooShort).toBe(1);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification).toHaveBeenCalledWith(expect.objectContaining({
      recipientUserId: "u-late", payload: expect.objectContaining({ streak: 2 }),
    }));
    const reads = queryReads.filter((read) => read.table === "sessions");
    expect(reads.reduce((count, read) => count + read.count, 0)).toBe(1003);
    expect(reads).toContainEqual(expect.objectContaining({ range: [1000, 1999], count: 3 }));
    for (const read of reads) {
      expect(read.range).not.toBeNull();
      expect(read.filters).toEqual(expect.arrayContaining([
        { op: "in", column: "user_id", value: ["u-busy", "u-late"] },
        { op: "is", column: "deleted_at", value: null },
        { op: "gte", column: "arrival_time", value: expect.any(String) },
        { op: "lt", column: "arrival_time", value: expect.any(String) },
      ]));
    }
  });

  it.each([1000, 2])("paginates profiles and logs with server cap %i", async (cap) => {
    rowCap = cap;
    jest.setSystemTime(new Date("2026-06-21T22:22:00.000Z"));
    const profileCount = cap + 1;
    const lastUser = `u-${String(cap).padStart(4, "0")}`;
    const profiles = Array.from({ length: profileCount }, (_, i) => ({ id: `u-${String(i).padStart(4, "0")}`, notif_reminders: true }));
    seed("profiles", [...profiles, { id: "z-send", notif_reminders: null }]);
    seed("streak_reminder_log", profiles.map(({ id }) => ({ user_id: id, reminder_type: "weekly_streak", period_key: "2026-25" })));
    seed("sessions", [
      session(lastUser, "2026-06-08T15:00:00.000Z"),
      session("z-send", "2026-06-08T15:00:00.000Z"),
      session("z-send", "2026-06-01T15:00:00.000Z"),
    ]);

    const response = await weeklyGet(mockRequest());
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data.summary.skipped.alreadyLogged).toBe(profileCount);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification).toHaveBeenCalledWith(expect.objectContaining({ recipientUserId: "z-send" }));
    expect(queryReads.filter((read) => read.table === "profiles" || read.table === "streak_reminder_log")
      .every((read) => read.range !== null)).toBe(true);
  });

  it("counts a Pacific Sunday 8 PM session in the UTC week it falls in, as the app streak does", async () => {
    // Sunday 9 PM Pacific is already UTC Monday, after the app's streak ended: no reminder then.
    jest.setSystemTime(new Date("2026-06-22T04:00:00.000Z"));
    seed("profiles", [{ id: "u-pacific", notif_reminders: true, timezone: "America/Los_Angeles" }]);
    seed("sessions", [session("u-pacific", "2026-06-22T03:00:00.000Z"), session("u-pacific", "2026-06-08T15:00:00.000Z")]);
    const response = await weeklyGet(mockRequest());
    expect(response.status).toBe(200);
    expect((await response.json()).data.summary.skipped.outsideSendHour).toBe(1);
    expect(mockEnqueueNotification).not.toHaveBeenCalled();

    // June 21 8 PM PDT is June 22 03:00Z, in the UTC week 2026-26: that week is already logged.
    jest.setSystemTime(new Date("2026-06-28T22:22:00.000Z"));
    const second = await weeklyGet(mockRequest());
    expect(second.status).toBe(200);
    expect((await second.json()).data.summary.skipped.alreadyLoggedThisWeek).toBe(1);
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
  });

  // get_user_streaks (migration 20261105120000) groups date_trunc('week', arrival_time) in the
  // database time zone, UTC, so a Pacific session after 16:00 PST on Sunday is in the next week.
  describe("parity with get_user_streaks at the Pacific send hour (Sunday Dec 20, 14:22 PST)", () => {
    beforeEach(() => {
      jest.setSystemTime(new Date("2026-12-20T22:22:00.000Z"));
      seed("profiles", [{ id: "u-parity", notif_reminders: true, timezone: "America/Los_Angeles" }]);
    });

    it("says the 2 weeks the app shows when Sunday-evening sessions end the run", async () => {
      // Sundays Dec 6 and Nov 29 at 17:00 PST: the UTC weeks of Dec 7 and Nov 30.
      seed("sessions", [session("u-parity", "2026-12-07T01:00:00.000Z"), session("u-parity", "2026-11-30T01:00:00.000Z")]);
      expect((await weeklyGet(mockRequest())).status).toBe(200);
      expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
      expect(mockEnqueueNotification).toHaveBeenCalledWith(expect.objectContaining({
        payload: expect.objectContaining({ streak: 2, period_key: "2026-51" }),
      }));
    });

    it("sends nothing when last Sunday's evening session is already in this UTC week", async () => {
      // Sunday Dec 13 17:00 PST is Dec 14 01:00Z, this UTC week; the app shows a safe 3-week streak.
      seed("sessions", [
        session("u-parity", "2026-12-14T01:00:00.000Z"),
        session("u-parity", "2026-12-09T20:00:00.000Z"),
        session("u-parity", "2026-12-02T20:00:00.000Z"),
      ]);
      const body = await (await weeklyGet(mockRequest())).json();
      expect(body.data.summary.skipped.alreadyLoggedThisWeek).toBe(1);
      expect(mockEnqueueNotification).not.toHaveBeenCalled();
    });
  });

  it("uses profile timezone before home beach, then home beach before Pacific fallback, for the send hour", async () => {
    seed("profiles", [
      { id: "u-default", notif_reminders: true, timezone: null, home_beach: null },
      { id: "u-home", notif_reminders: true, timezone: null, home_beach: { timezone: "Asia/Tokyo" } },
      { id: "u-profile", notif_reminders: true, timezone: "America/New_York", home_beach: { timezone: "Pacific/Honolulu" } },
    ]);
    seed("sessions", ["u-default", "u-home", "u-profile"].flatMap((userId) => [
      session(userId, "2026-06-10T12:00:00.000Z"),
      session(userId, "2026-06-03T12:00:00.000Z"),
    ]));

    // Tokyo's hour (08:00Z), New York's (21:00Z), then Los Angeles' (22:00Z).
    for (const [instant, userId] of [
      ["2026-06-21T08:22:00.000Z", "u-home"],
      ["2026-06-21T21:22:00.000Z", "u-profile"],
      ["2026-06-21T22:22:00.000Z", "u-default"],
    ]) {
      mockEnqueueNotification.mockClear();
      jest.setSystemTime(new Date(instant));
      const response = await weeklyGet(mockRequest());
      expect(response.status).toBe(200);
      expect((await response.json()).data.summary.skipped.outsideSendHour).toBe(2);
      expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
      expect(mockEnqueueNotification).toHaveBeenCalledWith(expect.objectContaining({
        recipientUserId: userId,
        payload: expect.objectContaining({ streak: 2, period_key: "2026-25" }),
        dedupeKey: `weekly_streak:${userId}:2026-25`,
      }));
    }
    // Whole UTC weeks, as date_trunc('week') in UTC: 26 weeks back to the end of this week.
    expect(queryReads.filter((read) => read.table === "sessions").map((read) => read.filters))
      .toContainEqual(expect.arrayContaining([
        { op: "in", column: "user_id", value: ["u-default"] },
        { op: "gte", column: "arrival_time", value: "2025-12-15T00:00:00.000Z" },
        { op: "lt", column: "arrival_time", value: "2026-06-22T00:00:00.000Z" },
        { op: "or", column: "", value: "source.is.null,source.neq.conditions_report" },
      ]));
  });

  // Every send hour is on both UTC Sunday and local Sunday, so the UTC week key is the one key.
  it.each([
    { zone: "America/Los_Angeles", now: "2026-06-21T22:22:00.000Z", periodKey: "2026-25" },
    { zone: "Australia/Sydney", now: "2026-06-28T07:22:00.000Z", periodKey: "2026-26" },
  ])("suppresses a $zone reminder already logged under this UTC week's key $periodKey", async ({ zone, now, periodKey }) => {
    jest.setSystemTime(new Date(now));
    seed("profiles", [{ id: "u-logged", notif_reminders: true, timezone: zone }]);
    seed("sessions", [session("u-logged", "2026-06-15T03:00:00.000Z"), session("u-logged", "2026-06-08T03:00:00.000Z")]);
    seed("streak_reminder_log", [{ user_id: "u-logged", reminder_type: "weekly_streak", period_key: periodKey, sent_at: now }]);
    const response = await weeklyGet(mockRequest());
    expect(response.status).toBe(200);
    expect((await response.json()).data.summary.skipped.alreadyLogged).toBe(1);
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
  });

  it("sends in Kolkata's half-hour send hour under this UTC week's key and reads no notification_events", async () => {
    jest.setSystemTime(new Date("2026-06-28T12:22:00.000Z"));
    seed("profiles", [{ id: "u-queued", notif_reminders: true, timezone: "Asia/Kolkata" }]);
    seed("sessions", [session("u-queued", "2026-06-17T03:00:00.000Z"), session("u-queued", "2026-06-10T03:00:00.000Z")]);
    // Last UTC week's event: it does not stand for this week's reminder.
    seed("notification_events", [{ id: "event", dedupe_key: "weekly_streak:u-queued:2026-25", created_at: "2026-06-22T03:00:00.000Z" }]);
    const response = await weeklyGet(mockRequest());
    expect(response.status).toBe(200);
    expect(queryReads.filter((read) => read.table === "notification_events")).toHaveLength(0);
    expect(mockEnqueueNotification).toHaveBeenCalledWith(expect.objectContaining({
      dedupeKey: "weekly_streak:u-queued:2026-26", payload: expect.objectContaining({ streak: 2, period_key: "2026-26" }),
    }));
  });

  // Before this change prod wrote the local week key at 17:00Z Sunday. From UTC+7 east that was
  // already Monday, so the row carries the next week's key: the log's primary key skips that user once.
  it.each([
    { table: "streak_reminder_log", alreadyLogged: 1, sends: 0 },
    { table: "notification_events", alreadyLogged: 0, sends: 1 },
  ])("handles prod's 17:00Z row under next week's key for a Tokyo user via $table", async ({ table, alreadyLogged, sends }) => {
    jest.setSystemTime(new Date("2026-06-28T08:22:00.000Z"));
    seed("profiles", [{ id: "u-tokyo", notif_reminders: true, timezone: "Asia/Tokyo" }]);
    seed("sessions", [session("u-tokyo", "2026-06-16T10:00:00.000Z"), session("u-tokyo", "2026-06-09T10:00:00.000Z")]);
    seed(table, [{ id: "event", user_id: "u-tokyo", reminder_type: "weekly_streak", period_key: "2026-26", sent_at: "2026-06-21T17:00:00.000Z", created_at: "2026-06-21T17:00:00.000Z", dedupe_key: "weekly_streak:u-tokyo:2026-26" }]);
    const response = await weeklyGet(mockRequest());
    expect(response.status).toBe(200);
    expect((await response.json()).data.summary.skipped.alreadyLogged).toBe(alreadyLogged);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(sends);
  });

  it.each(["streak_reminder_log", "notification_events"])("does not count last week's reminder for this week via %s", async (table) => {
    jest.setSystemTime(new Date("2026-06-28T08:22:00.000Z"));
    seed("profiles", [{ id: "u-tokyo", notif_reminders: true, timezone: "Asia/Tokyo" }]);
    seed("sessions", [session("u-tokyo", "2026-06-16T10:00:00.000Z"), session("u-tokyo", "2026-06-09T10:00:00.000Z")]);
    seed(table, [{ id: "event", user_id: "u-tokyo", reminder_type: "weekly_streak", period_key: "2026-25", sent_at: "2026-06-15T02:00:00.000Z", created_at: "2026-06-15T02:00:00.000Z", dedupe_key: "weekly_streak:u-tokyo:2026-25" }]);
    expect((await weeklyGet(mockRequest())).status).toBe(200);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification).toHaveBeenCalledWith(expect.objectContaining({
      dedupeKey: "weekly_streak:u-tokyo:2026-26", payload: expect.objectContaining({ streak: 2, period_key: "2026-26" }),
    }));
  });

  it("keeps the UTC week key through ISO year rollover and sends nothing after UTC Monday", async () => {
    seed("profiles", [{ id: "u-stable", notif_reminders: true }]);
    seed("sessions", [session("u-stable", "2026-12-21T15:00:00.000Z"), session("u-stable", "2026-12-14T15:00:00.000Z")]);
    const outsideSendHour: number[] = [];
    // The start and the end of the Pacific send hour, then two instants after the app's UTC week ended.
    for (const instant of ["2027-01-03T22:00:00.000Z", "2027-01-03T22:59:59.000Z", "2027-01-04T00:00:00.000Z", "2027-01-04T06:59:59.000Z"]) {
      jest.setSystemTime(new Date(instant));
      const response = await weeklyGet(mockRequest());
      expect(response.status).toBe(200);
      outsideSendHour.push((await response.json()).data.summary.skipped.outsideSendHour);
    }
    expect(outsideSendHour).toEqual([0, 0, 1, 1]);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(2);
    for (const call of mockEnqueueNotification.mock.calls) {
      expect(call[0]).toMatchObject({ dedupeKey: "weekly_streak:u-stable:2026-53", payload: { streak: 2, period_key: "2026-53" } });
    }
  });

  it("reads whole UTC weeks after the DST change and stops at the first gap", async () => {
    // 15:22 PDT, a week after DST began.
    jest.setSystemTime(new Date("2026-03-15T22:22:00.000Z"));
    seed("profiles", [{ id: "u-dst", notif_reminders: true, timezone: "America/Los_Angeles" }]);
    seed("sessions", [
      // Saturday Mar 7, 22:59 PST: the UTC week of Mar 2.
      session("u-dst", "2026-03-08T06:59:59.000Z"),
      session("u-dst", "2026-02-24T15:00:00.000Z"),
      session("u-dst", "2026-02-16T15:00:00.000Z"),
      session("u-dst", "2026-02-02T15:00:00.000Z"),
    ]);
    expect((await weeklyGet(mockRequest())).status).toBe(200);
    expect(mockEnqueueNotification).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ streak: 3 }) }));
    expect(queryReads.filter((read) => read.table === "sessions").map((read) => read.filters))
      .toContainEqual(expect.arrayContaining([
        { op: "gte", column: "arrival_time", value: "2025-09-08T00:00:00.000Z" },
        { op: "lt", column: "arrival_time", value: "2026-03-16T00:00:00.000Z" },
      ]));
  });

  it.each([
    { streakLength: 25, expectedReads: 2, pageCounts: [25] },
    { streakLength: 26, expectedReads: 3, pageCounts: [26, 0] },
    { streakLength: 27, expectedReads: 4, pageCounts: [26, 1] },
    { streakLength: 70, expectedReads: 4, pageCounts: [26, 44] },
    { streakLength: 200, expectedReads: 8, pageCounts: [26, 52, 104, 18] },
  ])("counts a $streakLength-week streak without truncation", async ({ streakLength, expectedReads, pageCounts }) => {
    jest.setSystemTime(new Date("2026-06-21T22:22:00.000Z"));
    seed("profiles", [{ id: "u-long", notif_reminders: true }]);
    seed("sessions", Array.from({ length: streakLength }, (_, i) => {
      const arrival = new Date("2026-06-08T15:00:00.000Z");
      arrival.setUTCDate(arrival.getUTCDate() - i * 7);
      return session("u-long", arrival.toISOString());
    }));
    expect((await weeklyGet(mockRequest())).status).toBe(200);
    expect(mockEnqueueNotification).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ streak: streakLength }) }));
    const reads = queryReads.filter((read) => read.table === "sessions");
    expect(reads).toHaveLength(expectedReads);
    expect(reads.filter((read) => read.range?.[0] === 0).map((read) => read.count)).toEqual(pageCounts);
  });

  it.each([[1, 2, 2], [1, 20, 2], [40, 2, 2], [40, 20, 2], [201, 2, 4], [460, 2, 6]])(
    "batches session reads for %i users with %i-week streaks into %i page calls",
    async (userCount, streakLength, expectedReads) => {
      jest.setSystemTime(new Date("2026-06-21T22:22:00.000Z"));
      const profiles = Array.from({ length: userCount }, (_, i) => ({ id: `u-${i}`, notif_reminders: true }));
      seed("profiles", profiles);
      seed("sessions", profiles.flatMap(({ id }) => Array.from({ length: streakLength }, (_, i) => {
        const arrival = new Date("2026-06-08T15:00:00.000Z");
        arrival.setUTCDate(arrival.getUTCDate() - i * 7);
        return session(id, arrival.toISOString());
      })));
      expect((await weeklyGet(mockRequest())).status).toBe(200);
      expect(mockEnqueueNotification).toHaveBeenCalledTimes(userCount);
      expect(mockEnqueueNotification.mock.calls.every(([args]) => args.payload.streak === streakLength)).toBe(true);
      expect(queryReads.filter((read) => read.table === "sessions")).toHaveLength(expectedReads);
    },
  );

  it("batches the log read across the users in their send hour under one UTC week key", async () => {
    // Adelaide's send hour starts 07:30Z and Tokyo's 08:00Z; Los Angeles waits for 22:00Z.
    jest.setSystemTime(new Date("2026-06-28T08:22:00.000Z"));
    seed("profiles", [
      { id: "u-adelaide", notif_reminders: true, timezone: "Australia/Adelaide" },
      { id: "u-pacific", notif_reminders: true, timezone: "America/Los_Angeles" },
      { id: "u-tokyo", notif_reminders: true, timezone: "Asia/Tokyo" },
    ]);
    seed("streak_reminder_log", [
      { user_id: "u-adelaide", reminder_type: "weekly_streak", period_key: "2026-26", sent_at: "2026-06-28T07:30:00.000Z" },
      { user_id: "u-tokyo", reminder_type: "weekly_streak", period_key: "2026-25", sent_at: "2026-06-21T08:22:00.000Z" },
      { user_id: "u-pacific", reminder_type: "weekly_streak", period_key: "2026-26", sent_at: "2026-06-28T07:00:00.000Z" },
    ]);
    seed("sessions", [
      session("u-adelaide", "2026-06-16T10:00:00.000Z"),
      session("u-adelaide", "2026-06-09T10:00:00.000Z"),
      session("u-tokyo", "2026-06-16T10:00:00.000Z"),
      session("u-tokyo", "2026-06-09T10:00:00.000Z"),
    ]);
    const response = await weeklyGet(mockRequest());
    expect(response.status).toBe(200);
    const { skipped } = (await response.json()).data.summary;
    expect(skipped.alreadyLogged).toBe(1);
    expect(skipped.outsideSendHour).toBe(1);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification).toHaveBeenCalledWith(expect.objectContaining({ recipientUserId: "u-tokyo" }));
    const logReads = queryReads.filter((read) => read.table === "streak_reminder_log");
    expect(logReads).toHaveLength(2);
    expect(logReads[0].count).toBe(1);
    expect(logReads[0].filters).toEqual(expect.arrayContaining([
      { op: "in", column: "user_id", value: ["u-adelaide", "u-tokyo"] },
      { op: "eq", column: "period_key", value: "2026-26" },
    ]));
    expect(queryReads.filter((read) => read.table === "notification_events")).toHaveLength(0);
  });

  it("chunks the log read by 200 users and paginates within each chunk", async () => {
    jest.setSystemTime(new Date("2026-06-28T08:22:00.000Z"));
    const profiles = Array.from({ length: 201 }, (_, i) => ({ id: `u-${i}`, notif_reminders: true, timezone: "Asia/Tokyo" }));
    seed("profiles", profiles);
    seed("streak_reminder_log", profiles.map(({ id }) => ({
      user_id: id, reminder_type: "weekly_streak", period_key: "2026-26", sent_at: "2026-06-28T08:00:00.000Z",
    })));
    const response = await weeklyGet(mockRequest());
    expect(response.status).toBe(200);
    expect((await response.json()).data.summary.skipped.alreadyLogged).toBe(201);
    expect(queryReads.filter((read) => read.table === "streak_reminder_log")).toHaveLength(4);
    expect(queryReads.filter((read) => read.table === "notification_events")).toHaveLength(0);
    expect(queryReads.filter((read) => read.table === "sessions")).toHaveLength(0);
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
  });

  it("fails closed when a later page fails", async () => {
    seed("profiles", Array.from({ length: 1001 }, (_, i) => ({ id: `u-${i}`, notif_reminders: true })));
    tableState.profiles.errorOffset = 1000;
    const response = await weeklyGet(mockRequest());
    expect(response.status).toBe(500);
    expect((await response.json()).error).toContain("page failed");
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
  });
});

describe("streak_reminder_log migration", () => {
  it("creates a composite primary-key idempotency log", () => {
    const sql = readFileSync(
      "supabase/migrations/20260622041000_create_streak_reminder_log.sql",
      "utf8"
    );

    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.streak_reminder_log");
    expect(sql).toContain("PRIMARY KEY (user_id, reminder_type, period_key)");
    expect(sql).toContain("ALTER TABLE public.streak_reminder_log ENABLE ROW LEVEL SECURITY");
  });
});
