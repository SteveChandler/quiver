/**
 * Unit tests for Day-7 First-Session-Nudge Push Cron Job API
 *
 * Coverage:
 * - Auth gating (CRON_SECRET bearer token)
 * - Empty pipeline (no signups in window)
 * - Idempotency skip (already-logged row)
 * - Session cap (>=3 sessions filtered out)
 * - Unconfirmed email (invisible cohort) skipped
 * - Push disabled skipped
 * - No device token skipped (NOT logged)
 * - Each of the 5 cohorts resolves to the correct title/body
 * - Multi-device fan-out: one log row, N push deliveries
 * - High-confidence home cohort + failing confidence lookup falls back to free_home
 */

jest.mock("@/lib/cron/outcome", () => ({
  withCronOutcome: jest.fn(
    async (_options: unknown, handler: () => Promise<unknown>) => handler(),
  ),
}));

import { expectConsoleWarnings } from "@/__tests__/setup/test-utils";
import { GET } from "@/app/api/cron/first-session-nudge-push/route";
import { NOTIFICATION_REGISTRY } from "@/lib/notifications/registry";
import { NextRequest } from "next/server";
import { readFileSync } from "fs";

// ============================================================================
// Mocks
// ============================================================================

jest.mock("@/lib/middleware/api-wrappers", () => ({
  createSuccessResponse: jest.fn((data, status = 200) => ({
    json: jest.fn(() =>
      Promise.resolve({
        success: true,
        data,
        timestamp: new Date().toISOString(),
      }),
    ),
    status,
  })),
  createErrorResponse: jest.fn((error, details, status = 500) => ({
    json: jest.fn(() =>
      Promise.resolve({
        success: false,
        error,
        details,
        timestamp: new Date().toISOString(),
      }),
    ),
    status,
  })),
  handleApiError: jest.fn((error) => ({
    json: jest.fn(() =>
      Promise.resolve({
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
        timestamp: new Date().toISOString(),
      }),
    ),
    status: 500,
  })),
  validateCronRequest: jest.fn(() => true),
}));

// ----------------------------------------------------------------------------
// Supabase chain mock
// ----------------------------------------------------------------------------
//
// Route call order per .from():
//   1. profiles          .select().gte().lt()                          ← lt terminator (signup window)
//   2. activation_push_log  .select().in().eq()                        ← eq terminator
//   3. sessions          .select().in()                                ← in terminator
//   4. profiles          .select().in()                                ← in terminator (push prefs)
//   5. user_devices      .select().in()                                ← in terminator
//   6. user_entitlements .select().in()                                ← in terminator
//   7. beaches           .select().in()                                ← in terminator
//   8. enhanced_forecasts .select().eq().gte().lt().gte().order().limit().maybeSingle()  ← maybeSingle
//   9. activation_push_log  .insert()                                  ← insert terminator
//
// profiles is called twice — once with gte/lt (window), once with in
// (push-prefs). The builder terminates on whichever method the caller
// awaits, so we return different resolved rows based on the terminator.

interface TableRows {
  window?: unknown[]; // profiles.gte().lt() — signup window
  in?: unknown[]; // generic .in() terminator (with optional post-.eq() filtering)
  maybeSingle?: unknown | null;
  inError?: { message: string } | null;
}

const tableState: Record<
  string,
  TableRows & { insertError?: { message: string } | null }
> = {};

const mockInsert = jest.fn();

// Thenable chain builder. Every filter method returns the same builder; the
// resolved value is picked based on which "mode" the chain is in:
//   - .lt() puts the builder into WINDOW mode (resolves with `window` data)
//   - .maybeSingle() resolves with `maybeSingle` data
//   - default is IN mode (resolves with `in` data)
// Awaiting the builder at any point resolves with the current-mode data so
// terminal methods (.eq() after .in(), .in() after .eq()) work transparently.
function buildQuery(table: string) {
  const row = tableState[table] ?? {};
  const windowResolved = { data: row.window ?? [], error: null };
  const inResolved = row.inError
    ? { data: null, error: row.inError }
    : { data: row.in ?? [], error: null };
  const maybeSingleResolved = { data: row.maybeSingle ?? null, error: null };

  let mode: "window" | "in" | "maybeSingle" = "in";

  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  builder.select = jest.fn(chain);
  builder.eq = jest.fn(chain);
  builder.gte = jest.fn(chain);
  builder.lte = jest.fn(chain);
  builder.lt = jest.fn(() => {
    mode = "window";
    return builder;
  });
  builder.order = jest.fn(chain);
  builder.limit = jest.fn(chain);
  builder.in = jest.fn(chain);
  builder.is = jest.fn(chain);
  builder.maybeSingle = jest.fn(() => {
    mode = "maybeSingle";
    return builder;
  });
  builder.then = (onFulfilled: (v: unknown) => unknown) => {
    const resolved =
      mode === "window"
        ? windowResolved
        : mode === "maybeSingle"
          ? maybeSingleResolved
          : inResolved;
    return Promise.resolve(resolved).then(onFulfilled);
  };
  builder.insert = jest.fn((payload: unknown) => {
    // cron_runs comes from withObservedCron, not the handler — exclude it
    // from the spy so existing assertions about handler-level inserts hold.
    if (table !== "cron_runs") mockInsert(table, payload);
    return Promise.resolve({ error: row.insertError ?? null });
  });
  return builder;
}

const mockFrom = jest.fn((table: string) => buildQuery(table));

const mockGetUserById = jest.fn();

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(() => ({
    from: mockFrom,
    auth: {
      admin: {
        getUserById: (id: string) => mockGetUserById(id),
      },
    },
  })),
}));


const mockEnqueueNotification = jest.fn();
jest.mock("@/lib/notifications/enqueue", () => ({
  enqueueNotification: (...args: unknown[]) => mockEnqueueNotification(...args),
}));

const mockResolveNotificationMajorEventHold = jest.fn();
jest.mock(
  "@/lib/recommendations/major-event-hold/adapters/notification",
  () => ({
    resolveNotificationMajorEventHold: (...args: unknown[]) =>
      mockResolveNotificationMajorEventHold(...args),
  }),
);

// ============================================================================
// Helpers
// ============================================================================

const mockRequest = (
  headers: Record<string, string> = {},
  url = "http://localhost/api/cron/first-session-nudge-push",
) =>
  ({
    url,
    headers: { get: jest.fn((name: string) => headers[name] ?? null) },
    json: jest.fn(() => Promise.resolve({})),
  }) as unknown as NextRequest;

function reset() {
  for (const k of Object.keys(tableState)) delete tableState[k];
  mockGetUserById.mockReset();
}

function seedWindow(table: string, data: unknown[]) {
  tableState[table] = { ...(tableState[table] ?? {}), window: data };
}
function seedIn(table: string, data: unknown[]) {
  tableState[table] = { ...(tableState[table] ?? {}), in: data };
}
function seedMaybeSingle(table: string, data: unknown | null) {
  tableState[table] = { ...(tableState[table] ?? {}), maybeSingle: data };
}

/** Build a fully-confirmed auth user for getUserById mock. */
function confirmedAuthUser(id: string) {
  return {
    data: {
      user: {
        id,
        email: `${id}@example.com`,
        email_confirmed_at: new Date().toISOString(),
      },
    },
    error: null,
  };
}

function unconfirmedAuthUser(id: string) {
  return {
    data: {
      user: {
        id,
        email: `${id}@example.com`,
        email_confirmed_at: null,
      },
    },
    error: null,
  };
}

// ============================================================================
// Tests
// ============================================================================

describe("First-Session-Nudge Push Cron", () => {
  const routeSource = readFileSync(
    "app/api/cron/first-session-nudge-push/route.ts",
    "utf8",
  );
  let consoleLogSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    consoleLogSpy = jest.spyOn(console, "log").mockImplementation(() => {});
    reset();
    mockEnqueueNotification.mockResolvedValue({
      enqueued: true,
      eventId: "evt-mock",
    });
    mockResolveNotificationMajorEventHold.mockResolvedValue({
      status: "allowed",
      candidate: {
        candidateId: "notification:first-session",
        beachId: "11111111-1111-4111-8111-111111111111",
        startsAt: "2026-07-17T07:00:00.000Z",
        endsAt: "2026-07-18T07:00:00.000Z",
      },
    });
    const { validateCronRequest } = require("@/lib/middleware/api-wrappers");
    validateCronRequest.mockReturnValue(true);
  });

  afterEach(() => {
    jest.useRealTimers();
    consoleLogSpy.mockRestore();
  });

  it("uses the API wrapper barrel for response helpers and cron request validation", () => {
    expect(routeSource).not.toContain("@/lib/api-utils");
    expect(routeSource).toContain("@/lib/middleware/api-wrappers");
  });

  describe("Authentication", () => {
    it("rejects invalid cron requests with 401", async () => {
      const { validateCronRequest } = require("@/lib/middleware/api-wrappers");
      validateCronRequest.mockReturnValue(false);

      const response = await GET(mockRequest({ authorization: "Bearer bad" }));
      const data = await response.json();

      expect(data.success).toBe(false);
      expect(data.error).toBe("Unauthorized");
      expect(response.status).toBe(401);
    });

    it("accepts Bearer cron token", async () => {
      seedWindow("profiles", []);
      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();
      expect(data.success).toBe(true);
    });
  });

  describe("Empty pipeline", () => {
    it("returns empty summary when no signups are in the Day-7 window", async () => {
      seedWindow("profiles", []);
      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.success).toBe(true);
      expect(data.data.summary.total).toBe(0);
      expect(data.data.summary.sent).toBe(0);
      expect(mockInsert).not.toHaveBeenCalled();
    });
  });

  describe("Idempotency", () => {
    it("skips users that already have an activation_push_log row", async () => {
      seedWindow("profiles", [
        { id: "u-1", first_name: "Steve", home_beach_id: null },
      ]);
      seedIn("activation_push_log", [{ user_id: "u-1" }]);

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.success).toBe(true);
      expect(data.data.summary.sent).toBe(0);
      expect(data.data.summary.skipped.already_logged).toBe(1);
      expect(mockInsert).not.toHaveBeenCalled();
    });
  });

  describe("Session cap", () => {
    it("filters out users with 3+ logged sessions", async () => {
      seedWindow("profiles", [
        { id: "u-cap", first_name: null, home_beach_id: null },
      ]);
      seedIn("activation_push_log", []);
      seedIn("sessions", [
        { user_id: "u-cap" },
        { user_id: "u-cap" },
        { user_id: "u-cap" },
      ]);

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.success).toBe(true);
      expect(data.data.summary.sent).toBe(0);
      expect(data.data.summary.skipped.at_3_sessions).toBe(1);
    });

    it("keeps users with exactly 2 sessions (under threshold)", async () => {
      seedWindow("profiles", [
        { id: "u-2sess", first_name: null, home_beach_id: null },
      ]);
      seedIn("activation_push_log", []);
      seedIn("sessions", [{ user_id: "u-2sess" }, { user_id: "u-2sess" }]);
      mockGetUserById.mockImplementation((id: string) => confirmedAuthUser(id));
      seedIn("profiles", [{ id: "u-2sess", notif_push_enabled: true }]);
      seedIn("user_devices", [{ user_id: "u-2sess", device_token: "tok" }]);
      seedIn("user_entitlements", []);

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.success).toBe(true);
      expect(data.data.summary.sent).toBe(1);
      expect(data.data.summary.skipped.at_3_sessions).toBe(0);
    });
  });

  describe("Invisible cohort", () => {
    it("skips users with no email_confirmed_at", async () => {
      seedWindow("profiles", [
        { id: "u-ghost", first_name: null, home_beach_id: null },
      ]);
      seedIn("activation_push_log", []);
      seedIn("sessions", []);
      mockGetUserById.mockImplementation((id: string) =>
        unconfirmedAuthUser(id),
      );

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.success).toBe(true);
      expect(data.data.summary.sent).toBe(0);
      expect(data.data.summary.skipped.no_email_confirmed).toBe(1);
    });
  });

  describe("Push prefs / token filters", () => {
    it("skips users with push notifications disabled", async () => {
      seedWindow("profiles", [
        { id: "u-nop", first_name: null, home_beach_id: null },
      ]);
      seedIn("activation_push_log", []);
      seedIn("sessions", []);
      mockGetUserById.mockImplementation((id: string) => confirmedAuthUser(id));
      seedIn("profiles", [{ id: "u-nop", notif_push_enabled: false }]);

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.success).toBe(true);
      expect(data.data.summary.sent).toBe(0);
      expect(data.data.summary.skipped.push_disabled).toBe(1);
      expect(mockInsert).not.toHaveBeenCalled();
    });

    it("skips users with session reminders off, counts the skip and writes no log row", async () => {
      seedWindow("profiles", [
        { id: "u-rem-off", first_name: null, home_beach_id: null },
        { id: "u-rem-null", first_name: null, home_beach_id: null },
      ]);
      seedIn("activation_push_log", []);
      seedIn("sessions", []);
      mockGetUserById.mockImplementation((id: string) => confirmedAuthUser(id));
      seedIn("profiles", [
        { id: "u-rem-off", notif_push_enabled: true, notif_reminders: false },
        { id: "u-rem-null", notif_push_enabled: true, notif_reminders: null },
      ]);
      seedIn("user_devices", [
        { user_id: "u-rem-off", device_token: "tok-off" },
        { user_id: "u-rem-null", device_token: "tok-null" },
      ]);
      seedIn("user_entitlements", []);

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.success).toBe(true);
      expect(data.data.summary.skipped.reminders_disabled).toBe(1);
      expect(data.data.summary.skipped.push_disabled).toBe(0);
      expect(data.data.summary.sent).toBe(1);
      expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
      expect(mockEnqueueNotification.mock.calls[0][0].recipientUserId).toBe("u-rem-null");
      expect(mockInsert).toHaveBeenCalledTimes(1);
      expect(mockInsert.mock.calls[0][1]).toMatchObject({ user_id: "u-rem-null" });
    });

    it("skips users with no device tokens AND does NOT write a log row", async () => {
      seedWindow("profiles", [
        { id: "u-notok", first_name: null, home_beach_id: null },
      ]);
      seedIn("activation_push_log", []);
      seedIn("sessions", []);
      mockGetUserById.mockImplementation((id: string) => confirmedAuthUser(id));
      seedIn("profiles", [{ id: "u-notok", notif_push_enabled: true }]);
      seedIn("user_devices", []);
      seedIn("user_entitlements", []);

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.success).toBe(true);
      expect(data.data.summary.sent).toBe(0);
      expect(data.data.summary.skipped.no_token).toBe(1);
      expect(mockInsert).not.toHaveBeenCalled();
    });
  });

  describe("Cohort resolution", () => {
    const setupBase = (
      userId: string,
      overrides: {
        home_beach_id?: string | null;
        entitlement?: { is_pro: boolean; is_trialing: boolean; trial_ends_at?: string | null } | null;
        beachName?: string;
        beachTimezone?: string | null;
        confidenceScore?: number | null;
        confidenceForecastAt?: string | null;
      } = {},
    ) => {
      const {
        home_beach_id = null,
        entitlement = null,
        beachName,
        beachTimezone = "America/Los_Angeles",
        confidenceScore,
        confidenceForecastAt = "2026-06-20T16:00:00.000Z",
      } = overrides;
      seedWindow("profiles", [
        {
          id: userId,
          first_name: "Steve",
          home_beach_id,
          experience_level: "beginner",
        },
      ]);
      seedIn("activation_push_log", []);
      seedIn("sessions", []);
      mockGetUserById.mockImplementation((id: string) => confirmedAuthUser(id));
      seedIn("profiles", [{ id: userId, notif_push_enabled: true }]);
      seedIn("user_devices", [{ user_id: userId, device_token: "tok-1" }]);
      seedIn(
        "user_entitlements",
        entitlement ? [{ user_id: userId, ...entitlement }] : [],
      );
      if (home_beach_id && beachName) {
        seedIn("beaches", [
          { id: home_beach_id, name: beachName, timezone: beachTimezone },
        ]);
      }
      if (confidenceScore !== undefined) {
        seedMaybeSingle(
          "enhanced_forecasts",
          confidenceScore === null
            ? null
            : { confidence_score: confidenceScore, forecast_at: confidenceForecastAt },
        );
      }
    };

    it("trialing_home → names the personal match unlock + beach name in body (Phase 3e: enqueued)", async () => {
      jest.useFakeTimers().setSystemTime(new Date("2026-07-17T17:00:00.000Z"));
      setupBase("u-th", {
        home_beach_id: "beach-1",
        entitlement: { is_pro: true, is_trialing: true, trial_ends_at: "2026-07-24T17:00:00.000Z" },
        beachName: "Swami's",
      });

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.data.summary.sent).toBe(1);
      expect(data.data.summary.cohorts.trialing_home).toBe(1);

      expect(mockEnqueueNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "log_session_nudge",
          recipientUserId: "u-th",
          entityType: null,
          entityId: null,
          payload: expect.objectContaining({
            cohort: "trialing_home",
            title: "5 rated sessions unlock personal match",
            body: "Log your next session at Swami's when you paddle out — 7 days left in your trial",
            beach_id: "beach-1",
            beach_name: "Swami's",
            notification_category: "session_growth",
            trigger_source: "first_session_day7",
            relevance_confidence: "medium",
            beach_confidence: "low",
            assumed_attendance: false,
          }),
        }),
      );
    });

    it.each([
      ["12 days left", "2026-07-29T17:00:00.000Z"],
      ["6.9 days left", "2026-07-24T14:36:00.000Z"],
      ["no trial end", null],
    ])("trialing_home with %s drops the fixed 7-day clause", async (_label, trialEndsAt) => {
      jest.useFakeTimers().setSystemTime(new Date("2026-07-17T17:00:00.000Z"));
      setupBase("u-th12", {
        home_beach_id: "beach-1",
        entitlement: { is_pro: true, is_trialing: true, trial_ends_at: trialEndsAt },
        beachName: "Swami's",
      });

      await GET(mockRequest({ authorization: "Bearer test-cron-secret" }));

      const call = mockEnqueueNotification.mock.calls[0][0];
      expect(call.payload.cohort).toBe("trialing_home");
      expect(call.payload.body).toBe("Log your next session at Swami's when you paddle out.");
    });

    // 73 fixed characters plus the name: a 77-character name gives exactly 150.
    it.each([
      [77, "2026-07-24T17:00:00.000Z", `Log your next session at ${"B".repeat(77)} when you paddle out — 7 days left in your trial`],
      [78, "2026-07-24T17:00:00.000Z", "Log your next session at your home break when you paddle out — 7 days left in your trial"],
      // Without the trial clause the same name fits, so it stays.
      [78, "2026-07-29T17:00:00.000Z", `Log your next session at ${"B".repeat(78)} when you paddle out.`],
    ])("trialing_home body with a %i-character beach name stays inside 150 characters (trial ends %s)", async (nameLength, trialEndsAt, body) => {
      jest.useFakeTimers().setSystemTime(new Date("2026-07-17T17:00:00.000Z"));
      const beachName = "B".repeat(nameLength);
      setupBase("u-th-long", {
        home_beach_id: "beach-1",
        entitlement: { is_pro: true, is_trialing: true, trial_ends_at: trialEndsAt },
        beachName,
      });

      await GET(mockRequest({ authorization: "Bearer test-cron-secret" }));

      const { payload } = mockEnqueueNotification.mock.calls[0][0];
      expect(payload.body).toBe(body);
      expect([...payload.body].length).toBeLessThanOrEqual(150);
      // The tap still opens the log form on the full beach name.
      expect(payload.beach_name).toBe(beachName);
    });

    it("trialing_home keeps the beach id and name in the push data and the nudge log", async () => {
      jest.useFakeTimers().setSystemTime(new Date("2026-07-17T17:00:00.000Z"));
      setupBase("u-th-data", {
        home_beach_id: "beach-1",
        entitlement: { is_pro: true, is_trialing: true, trial_ends_at: "2026-07-24T17:00:00.000Z" },
        beachName: "Swami's",
      });

      await GET(mockRequest({ authorization: "Bearer test-cron-secret" }));

      const { payload } = mockEnqueueNotification.mock.calls[0][0];
      const push = NOTIFICATION_REGISTRY.log_session_nudge.buildPushPayload!(
        NOTIFICATION_REGISTRY.log_session_nudge.validatePayload!(payload),
      );
      expect(push.data).toMatchObject({ beach_id: "beach-1", beach_name: "Swami's" });
      expect(mockInsert).toHaveBeenCalledWith(
        "activation_push_log",
        expect.objectContaining({
          metadata: expect.objectContaining({ beach_id: "beach-1", beach_name: "Swami's" }),
        }),
      );
    });

    it("skips a user whose home beach name is blank instead of sending stand-in text", async () => {
      jest.useFakeTimers().setSystemTime(new Date("2026-07-17T17:00:00.000Z"));
      setupBase("u-blank", {
        home_beach_id: "beach-1",
        entitlement: { is_pro: true, is_trialing: true, trial_ends_at: "2026-07-24T17:00:00.000Z" },
        beachName: "   ",
      });

      const response = await GET(mockRequest({ authorization: "Bearer test-cron-secret" }));
      const data = await response.json();

      expect(data.data.summary.skipped.beach_lookup_failed).toBe(1);
      expect(mockEnqueueNotification).not.toHaveBeenCalled();
    });

    it("skips a user with a home break when the beach lookup fails", async () => {
      setupBase("u-bf", {
        home_beach_id: "beach-1",
        entitlement: { is_pro: true, is_trialing: true },
      });
      tableState.beaches = { inError: { message: "connection reset" } };

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();
      expectConsoleWarnings([/beach lookup failed: connection reset/]);

      expect(mockEnqueueNotification).not.toHaveBeenCalled();
      expect(data.data.summary.skipped.beach_lookup_failed).toBe(1);
      expect(data.data.summary.cohorts.trialing_no_home).toBe(0);
    });

    it("skips a user whose home beach row is missing, not 'Set your home break'", async () => {
      // The read succeeded but returned no row for the home break.
      setupBase("u-bm", {
        home_beach_id: "beach-1",
        entitlement: { is_pro: true, is_trialing: true },
      });

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.data.summary.skipped.beach_lookup_failed).toBe(1);
      expect(mockEnqueueNotification).not.toHaveBeenCalled();
    });

    it("trialing_no_home → 'Set your home break'", async () => {
      setupBase("u-tn", {
        home_beach_id: null,
        entitlement: { is_pro: true, is_trialing: true },
      });

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.data.summary.cohorts.trialing_no_home).toBe(1);
      const call = mockEnqueueNotification.mock.calls[0][0];
      expect(call.payload.title).toBe("Set your home break");
      expect(call.payload.body).toBe(
        "Pick a home break, then add your first session when you paddle out.",
      );
      expect(call.payload.beach_id).toBeNull();
    });

    it("high-confidence home cohort prompts session logging and preserves analytics when confidence>=70", async () => {
      jest.useFakeTimers().setSystemTime(new Date("2026-07-17T17:00:00.000Z"));
      setupBase("u-fhf", {
        home_beach_id: "11111111-1111-4111-8111-111111111111",
        entitlement: { is_pro: false, is_trialing: false },
        beachName: "Blacks",
        beachTimezone: "America/Los_Angeles",
        confidenceScore: 82,
        confidenceForecastAt: "2026-07-17T16:00:00.000Z",
      });

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.data.summary.cohorts.free_home_firing).toBe(1);
      const call = mockEnqueueNotification.mock.calls[0][0];
      expect(call.type).toBe("log_session_nudge");
      expect(call.payload.cohort).toBe("free_home_firing");
      expect(call.payload.title).toBe("Heading to Blacks?");
      expect(call.payload.body).toBe(
        "Log the session when you're back. It takes a few seconds.",
      );
      expect(call.payload.title.length).toBeLessThanOrEqual(40);
      expect(call.payload.body.length).toBeLessThanOrEqual(150);
      expect(call.payload.beach_id).toBe("11111111-1111-4111-8111-111111111111");
      expect(call.payload.beach_name).toBe("Blacks");
      expect(call.payload.policy_context).toEqual({
        kind: "positive_session_recommendation",
        beach_id: "11111111-1111-4111-8111-111111111111",
        starts_at: "2026-07-17T07:00:00.000Z",
        ends_at: "2026-07-18T07:00:00.000Z",
      });
      expect(mockResolveNotificationMajorEventHold).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "log_session_nudge",
          profileExperience: "beginner",
          payload: expect.objectContaining({
            policy_context: call.payload.policy_context,
          }),
        }),
      );
    });

    it("high-confidence title cleans the beach name and never claims the user surfed today", async () => {
      jest.useFakeTimers().setSystemTime(new Date("2026-07-17T17:00:00.000Z"));
      setupBase("u-fhf-dash", {
        home_beach_id: "11111111-1111-4111-8111-111111111111",
        entitlement: { is_pro: false, is_trialing: false },
        beachName: "Cardiff-by-the-Sea — North",
        beachTimezone: "America/Los_Angeles",
        confidenceScore: 82,
        confidenceForecastAt: "2026-07-17T16:00:00.000Z",
      });

      await GET(mockRequest({ authorization: "Bearer test-cron-secret" }));

      const call = mockEnqueueNotification.mock.calls[0][0];
      expect(call.payload.cohort).toBe("free_home_firing");
      expect(call.payload.title).toBe("Heading to Cardiff-by-the-Sea North?");
      expect(call.payload.title).not.toMatch(/today|out at/i);
      expect(call.payload.beach_name).toBe("Cardiff-by-the-Sea — North");
    });

    it.each([
      ["Andrew Molera State Beach (river mouth)", "Heading to Andrew Molera State Beach?"],
      ["Huntington Beach Pier Northside", "Heading to your home break?"],
      ["Padre Island National Seashore – South Beach", "Heading to your home break?"],
    ])("high-confidence title for %s stays inside 40 characters", async (beachName, title) => {
      jest.useFakeTimers().setSystemTime(new Date("2026-07-17T17:00:00.000Z"));
      setupBase("u-fhf-long", {
        home_beach_id: "11111111-1111-4111-8111-111111111111",
        entitlement: { is_pro: false, is_trialing: false },
        beachName,
        beachTimezone: "America/Los_Angeles",
        confidenceScore: 82,
        confidenceForecastAt: "2026-07-17T16:00:00.000Z",
      });

      await GET(mockRequest({ authorization: "Bearer test-cron-secret" }));

      const call = mockEnqueueNotification.mock.calls[0][0];
      expect(call.payload.title).toBe(title);
      expect([...call.payload.title].length).toBeLessThanOrEqual(40);
      // The tap still opens the log form on the full beach name.
      expect(call.payload.beach_name).toBe(beachName);
    });

    it("suppresses high-confidence home copy at producer time when the current hold blocks it", async () => {
      jest.useFakeTimers().setSystemTime(new Date("2026-07-17T17:00:00.000Z"));
      setupBase("u-held", {
        home_beach_id: "11111111-1111-4111-8111-111111111111",
        entitlement: { is_pro: false, is_trialing: false },
        beachName: "Blacks",
        beachTimezone: "America/Los_Angeles",
        confidenceScore: 82,
        confidenceForecastAt: "2026-07-17T16:00:00.000Z",
      });
      mockResolveNotificationMajorEventHold.mockResolvedValue({
        status: "suppressed",
        reasonCode: "major_event_hold",
        auditCode: "major_event_hold",
        candidate: null,
      });

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.data.summary.sent).toBe(0);
      expect(mockEnqueueNotification).not.toHaveBeenCalled();
      expect(mockInsert).not.toHaveBeenCalled();
    });

    it("falls back to default home copy when the beach timezone is missing", async () => {
      setupBase("u-no-tz", {
        home_beach_id: "11111111-1111-4111-8111-111111111111",
        entitlement: { is_pro: false, is_trialing: false },
        beachName: "Blacks",
        beachTimezone: null,
        confidenceScore: 82,
      });

      await GET(mockRequest({ authorization: "Bearer test-cron-secret" }));

      const call = mockEnqueueNotification.mock.calls[0][0];
      expect(call.payload.cohort).toBe("free_home");
      expect(call.payload).not.toHaveProperty("policy_context");
      expect(mockResolveNotificationMajorEventHold).not.toHaveBeenCalled();
    });

    it("free_home ignores high-confidence overnight local forecasts", async () => {
      jest.useFakeTimers().setSystemTime(new Date("2026-06-20T17:00:00.000Z"));
      setupBase("u-overnight", {
        home_beach_id: "22222222-2222-4222-8222-222222222222",
        entitlement: { is_pro: false, is_trialing: false },
        beachName: "Blacks",
        beachTimezone: "America/Los_Angeles",
        confidenceScore: 82,
        confidenceForecastAt: "2026-06-20T09:00:00.000Z",
      });

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.data.summary.cohorts.free_home_firing).toBe(0);
      expect(data.data.summary.cohorts.free_home).toBe(1);
      expect(mockFrom).toHaveBeenCalledWith("enhanced_forecasts");
      expect(mockResolveNotificationMajorEventHold).not.toHaveBeenCalled();
      const call = mockEnqueueNotification.mock.calls[0][0];
      expect(call.payload.title).toBe("Start your surf log");
      expect(call.payload.body).toBe(
        "Add your first session when you paddle out.",
      );
    });

    it("free_home (no-ent) → 'How was this week?' when no entitlement row exists", async () => {
      setupBase("u-fh", {
        home_beach_id: "beach-3",
        entitlement: null, // no row at all = free
        beachName: "Trestles",
        confidenceScore: null, // no high-confidence row
      });

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.data.summary.cohorts.free_home).toBe(1);
      const call = mockEnqueueNotification.mock.calls[0][0];
      expect(call.payload.title).toBe("Start your surf log");
      expect(call.payload.body).toBe(
        "Add your first session when you paddle out.",
      );
      expect(call.payload.beach_id).toBe("beach-3");
      expect(call.payload.beach_name).toBe("Trestles");
    });

    it("free_no_home → 'Been out this week?'", async () => {
      setupBase("u-fnh", {
        home_beach_id: null,
        entitlement: { is_pro: false, is_trialing: false },
      });

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.data.summary.cohorts.free_no_home).toBe(1);
      const call = mockEnqueueNotification.mock.calls[0][0];
      expect(call.payload.title).toBe("Been out this week?");
      expect(call.payload.body).toBe(
        "Set your home break and log a session to start",
      );
      expect(call.payload.beach_id).toBeNull();
    });
  });

  describe("Multi-device fan-out (Phase 3e: enqueue once, worker handles fan-out)", () => {
    it("logs once per user even when the user has multiple device tokens", async () => {
      seedWindow("profiles", [
        { id: "u-multi", first_name: null, home_beach_id: null },
      ]);
      seedIn("activation_push_log", []);
      seedIn("sessions", []);
      mockGetUserById.mockImplementation((id: string) => confirmedAuthUser(id));
      seedIn("profiles", [{ id: "u-multi", notif_push_enabled: true }]);
      seedIn("user_devices", [
        { user_id: "u-multi", device_token: "ios-tok" },
        { user_id: "u-multi", device_token: "android-tok" },
      ]);
      seedIn("user_entitlements", []);

      const response = await GET(
        mockRequest({ authorization: "Bearer test-cron-secret" }),
      );
      const data = await response.json();

      expect(data.success).toBe(true);
      expect(data.data.summary.sent).toBe(1);
      // Phase 3e: cron enqueues once; the worker fans out across devices.
      expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);

      expect(mockInsert).toHaveBeenCalledTimes(1);
      const [table, payload] = mockInsert.mock.calls[0];
      expect(table).toBe("activation_push_log");
      expect(payload).toMatchObject({
        user_id: "u-multi",
        nudge_type: "first_session_day7",
        metadata: expect.objectContaining({
          cohort: "free_no_home",
          device_count: 2,
          method: "enqueued_via_pipeline",
        }),
      });
    });
  });
});
