/** @jest-environment node */

// NextResponse.json relies on the static Response.json() helper (available in newer runtimes).
// Jest's jsdom environment may not provide it, so we polyfill it for route handler tests.
if (typeof (globalThis as any).Response?.json !== "function") {
  (globalThis as any).Response.json = (data: any, init?: ResponseInit) =>
    new Response(JSON.stringify(data), {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(init?.headers || {}),
      },
    });
}

/**
 * Unit tests for condition-alert-deliver cron worker hardening (Task 4).
 *
 * Verifies:
 * - FORECAST_ALERT_DELIVERY_ENABLED=false reaches the send boundary and writes one
 *   alert_delivery_attempts row per (queue_id, channel) with status
 *   "shadow_withheld" — but still marks queue rows sent.
 * - ALERTS_DELIVERY_USER_ALLOWLIST set + user not in list writes
 *   "skipped_allowlist" attempt rows and skips providers.
 * - Healthy state with empty allowlist + ENABLED=true writes a "sent"
 *   attempt row alongside the existing alert_deliveries dedup row.
 *
 * Strategy: mocked Supabase via per-table chain factory. Local `supabase
 * db reset` is broken on this branch (4 unrelated migration defects); the
 * plan was amended 2026-04-26 to use mocks instead of integration tests.
 */

import { GET } from "@/app/api/cron/condition-alert-deliver/route";
import { withCronOutcome } from "@/lib/cron/outcome";
import { ConsolidatedAlertEmail } from "@/lib/mailer/templates/ConsolidatedAlertEmail";
import { expectConsoleErrors, expectConsoleWarnings } from "@/__tests__/setup/test-utils";
import { readFileSync, readdirSync } from "fs";

// ---- Mock API wrappers ----
jest.mock("@/lib/middleware/api-wrappers", () => ({
  validateCronRequest: jest.fn(() => true),
}));

jest.mock("@/lib/cron/outcome", () => ({
  withCronOutcome: jest.fn(
    async (_options: unknown, handler: () => Promise<unknown>) => handler(),
  ),
}));

// ---- Mock mailer client ----
const mockEmailsSend = jest.fn();
jest.mock("@/lib/mailer/client", () => ({
  sendEmail: (...args: any[]) => mockEmailsSend(...args),
  MAIL_FROM: "Quiver <test@quiversurf.app>",
  MAIL_REPLY_TO: "Quiver <test@quiversurf.app>",
  getBaseUrl: () => "https://quiversurf.app",
}));

// ---- Mock email template (avoid React rendering in jsdom) ----
jest.mock("@/lib/mailer/templates/ConsolidatedAlertEmail", () => ({
  ConsolidatedAlertEmail: jest.fn(() => "ConsolidatedAlertEmail"),
  buildConditionsLine: jest.fn(() => "wave summary"),
}));

// ---- Mock email logging + rate limiter ----
const mockLogDelivery = jest.fn();
jest.mock("@/lib/services/email-logging-service", () => ({
  logEmailDelivery: (...args: unknown[]) => mockLogDelivery(...args),
}));
jest.mock("@/lib/utils/email-rate-limiter", () => ({
  createResendRateLimiter: jest.fn(() => ({
    throttle: jest.fn().mockResolvedValue(undefined),
  })),
}));

// ---- Mock push service ----

// ---- Mock notifications enqueue (Phase 3d push branch) ----
const mockEnqueueNotification = jest.fn();
jest.mock("@/lib/notifications/enqueue", () => ({
  enqueueNotification: (...args: any[]) => mockEnqueueNotification(...args),
}));

const mockResolveNotificationMajorEventHold = jest.fn();
jest.mock(
  "@/lib/recommendations/major-event-hold/adapters/notification",
  () => ({
    resolveNotificationMajorEventHold: (...args: unknown[]) =>
      mockResolveNotificationMajorEventHold(...args),
  }),
);

// ---- Mock email-token (deterministic) ----
jest.mock("@/lib/alerts/email-token", () => ({
  generateDisableToken: jest.fn(() => "test-disable-token"),
  generateEmailUnsubscribeToken: jest.fn(() => "test-unsubscribe-token"),
}));

// ---- Mock Supabase via per-table store ----
type AttemptRow = {
  queue_id: string;
  rule_id: string;
  user_id: string;
  channel: string;
  status: string;
  skip_reason: string | null;
  message_instance_id?: string;
};
type SeededAttemptRow = {
  queue_id: string;
  rule_id: string;
  user_id: string;
  channel: string;
  status: string;
  skip_reason?: string | null;
  attempted_at: string; // ISO
};
type DeliveryRow = {
  user_id: string;
  alert_date: string;
  channel: string;
  payload: unknown;
};
type QueueUpdate = { ids: string[]; sent: boolean };

interface MockStore {
  alertQueueRows: any[];
  alertQueueSelects: string[];
  profileRows: any[];
  existingDeliveries: DeliveryRow[];
  deliverySelectError: Error | null;
  deliveryInsertError: Error | null;
  deviceRows: { user_id: string; device_token: string }[];
  // Newest first, as the route orders by sent_at desc.
  alertEmailLogRows: { user_id: string; email_type: string; local_date: string; sent_at: string; opened_at: string | null; clicked_at: string | null }[];
  alertEmailLogError: { message: string } | null;
  attemptInserts: AttemptRow[];
  attemptInsertThrow: Error | null;
  recentAttemptsError: Error | null;
  deliveryInserts: DeliveryRow[];
  queueUpdates: QueueUpdate[];
  queueRefreshUpdates: Array<{ id: string; values: any }>;
  queueRefreshErrors: Record<string, { code: string; message: string }>;
  queueConsumeError: { message: string } | null;
  // Pre-existing attempt rows (for cooldown/cap throttle queries).
  // Worker reads these via SELECT on alert_delivery_attempts where status='sent'
  // and attempted_at >= sinceWeek. Inserts during the run land in attemptInserts.
  seededAttempts: SeededAttemptRow[];
  forecastRows: any[];
}

const store: MockStore = {
  alertQueueRows: [],
  alertQueueSelects: [],
  profileRows: [],
  existingDeliveries: [],
  deliverySelectError: null,
  deliveryInsertError: null,
  deviceRows: [],
  alertEmailLogRows: [],
  alertEmailLogError: null,
  attemptInserts: [],
  attemptInsertThrow: null,
  recentAttemptsError: null,
  deliveryInserts: [],
  queueUpdates: [],
  queueRefreshUpdates: [],
  queueRefreshErrors: {},
  queueConsumeError: null,
  seededAttempts: [],
  forecastRows: [],
};

function makeChain(rowsResolver: () => any[], onTerminal?: () => void) {
  const chain: any = {
    _filters: {} as Record<string, any>,
    select: jest.fn(() => chain),
    eq: jest.fn((_col: string, _val: any) => {
      chain._filters[_col] = _val;
      return chain;
    }),
    in: jest.fn((_col: string, vals: any[]) => {
      chain._filters[_col] = { in: vals };
      return chain;
    }),
    lte: jest.fn(() => chain),
    gte: jest.fn((_col: string, _val: any) => {
      chain._filters[`${_col}__gte`] = _val;
      return chain;
    }),
    lt: jest.fn(() => chain),
    is: jest.fn(() => chain),
    not: jest.fn(() => chain),
    or: jest.fn(() => chain),
    order: jest.fn(() => chain),
    limit: jest.fn(() => chain),
    range: jest.fn(() => chain),
    single: jest.fn(() =>
      Promise.resolve({ data: rowsResolver()[0] ?? null, error: null }),
    ),
    maybeSingle: jest.fn(() =>
      Promise.resolve({ data: rowsResolver()[0] ?? null, error: null }),
    ),
    then: jest.fn((resolve: any) => {
      onTerminal?.();
      return resolve({ data: rowsResolver(), error: null });
    }),
  };
  return chain;
}

function mockFrom(table: string) {
  if (table === "alert_queue") {
    const queueChain: any = makeChain(() => store.alertQueueRows);
    queueChain.select = jest.fn((columns: string) => {
      store.alertQueueSelects.push(columns);
      return queueChain;
    });
    queueChain.update = jest.fn((vals: any) => {
      const updateChain: any = {
        in: jest.fn((_col: string, ids: string[]) => {
          store.queueUpdates.push({ ids, sent: vals.sent === true });
          return Promise.resolve({ error: store.queueConsumeError });
        }),
        eq: jest.fn((_col: string, id: string) => {
          store.queueRefreshUpdates.push({ id, values: vals });
          return Promise.resolve({ error: store.queueRefreshErrors[id] ?? null });
        }),
      };
      return updateChain;
    });
    return queueChain;
  }
  if (table === "profiles") {
    return makeChain(() => store.profileRows);
  }
  if (table === "alert_deliveries") {
    const chain: any = makeChain(() => {
      if (store.deliverySelectError) return [];
      const f = chain._filters;
      return store.existingDeliveries.filter(
        (d) =>
          (f.user_id == null || d.user_id === f.user_id) &&
          (f.alert_date == null || d.alert_date === f.alert_date) &&
          (f.channel == null || d.channel === f.channel),
      );
    });
    chain.then = jest.fn((resolve: any) =>
      resolve({
        data: store.deliverySelectError
          ? null
          : chain._filters &&
            store.existingDeliveries.filter(
              (d) =>
                (chain._filters.user_id == null ||
                  d.user_id === chain._filters.user_id) &&
                (chain._filters.alert_date == null ||
                  d.alert_date === chain._filters.alert_date) &&
                (chain._filters.channel == null ||
                  d.channel === chain._filters.channel),
            ),
        error: store.deliverySelectError,
      }),
    );
    chain.insert = jest.fn((row: DeliveryRow) => {
      store.deliveryInserts.push(row);
      return Promise.resolve({ error: store.deliveryInsertError });
    });
    return chain;
  }
  if (table === "user_devices") {
    const chain: any = makeChain(() =>
      store.deviceRows
        .filter(
          (d) =>
            !chain._filters.user_id?.in ||
            chain._filters.user_id.in.includes(d.user_id),
        )
        .map((d) => ({ user_id: d.user_id, device_token: d.device_token })),
    );
    return chain;
  }
  if (table === "email_send_log") {
    const chain: any = makeChain(() =>
      store.alertEmailLogRows.filter(
        (row) =>
          (!chain._filters.user_id?.in ||
            chain._filters.user_id.in.includes(row.user_id)) &&
          (chain._filters.email_type == null ||
            row.email_type === chain._filters.email_type),
      ),
    );
    if (store.alertEmailLogError) {
      chain.then = jest.fn((resolve: any) =>
        resolve({ data: null, error: store.alertEmailLogError }),
      );
    }
    return chain;
  }
  if (table === "alert_delivery_attempts") {
    // Reads on this table are the throttle's recent-sent fetch:
    //   .select("rule_id, user_id, attempted_at")
    //   .eq("status", "sent")
    //   .gte("attempted_at", sinceWeek)
    // Filter the seeded rows accordingly so the worker exercises its real query intent.
    const chain: any = makeChain(() => {
      if (store.recentAttemptsError) return [];
      const f = chain._filters;
      return store.seededAttempts.filter((a) => {
        if (f.queue_id?.in && !f.queue_id.in.includes(a.queue_id)) return false;
        if (f.status != null && a.status !== f.status) return false;
        if (f.skip_reason != null && a.skip_reason !== f.skip_reason)
          return false;
        if (f.attempted_at__gte != null && a.attempted_at < f.attempted_at__gte)
          return false;
        return true;
      });
    });
    chain.then = jest.fn((resolve: any) =>
      resolve({
        data: store.recentAttemptsError
          ? null
          : store.seededAttempts.filter((a) => {
              const f = chain._filters;
              if (f.queue_id?.in && !f.queue_id.in.includes(a.queue_id))
                return false;
              if (f.status != null && a.status !== f.status) return false;
              if (f.skip_reason != null && a.skip_reason !== f.skip_reason)
                return false;
              if (
                f.attempted_at__gte != null &&
                a.attempted_at < f.attempted_at__gte
              )
                return false;
              return true;
            }),
        error: store.recentAttemptsError,
      }),
    );
    chain.insert = jest.fn((row: AttemptRow) => {
      if (store.attemptInsertThrow) return Promise.reject(store.attemptInsertThrow);
      store.attemptInserts.push(row);
      return Promise.resolve({ error: null });
    });
    return chain;
  }
  if (table === "enhanced_forecasts") {
    return makeChain(() => store.forecastRows);
  }
  return makeChain(() => []);
}

const mockSupabase = { from: jest.fn(mockFrom) };
let consoleLogSpy: jest.SpyInstance;

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(() => Promise.resolve(mockSupabase)),
}));

// ---- Test helpers ----
const USER_A = "00000000-0000-0000-0000-000000000001";
const USER_B = "00000000-0000-0000-0000-000000000002";
const RULE_1 = "00000000-0000-0000-0000-0000000000a1";
const BEACH_1 = "00000000-0000-0000-0000-0000000000b1";
const BEACH_2 = "00000000-0000-0000-0000-0000000000b2";
const QUEUE_1 = "00000000-0000-0000-0000-0000000000c1";
const mockConsolidatedAlertEmail = ConsolidatedAlertEmail as jest.Mock;

function seedQueueRow(overrides: Partial<any> = {}) {
  store.alertQueueRows.push({
    id: QUEUE_1,
    user_id: USER_A,
    rule_id: RULE_1,
    beach_id: BEACH_1,
    alert_date: "2026-04-26",
    send_at: "2026-04-26T05:00:00Z",
    window_start: "2026-04-26T13:00:00Z",
    window_end: "2026-04-26T20:00:00Z",
    best_hour: "2026-04-26T14:00:00Z",
    best_score: 0.8,
    conditions_snapshot: {
      wave_height: 3,
      forecast_id: "enhanced-forecast-queued",
    },
    sent: false,
    alert_rules: {
      name: "Test rule",
      preset_type: "mellow_session",
      notify_email: true,
      notify_push: true,
    },
    beaches: {
      name: "Test Beach",
      timezone: "America/Los_Angeles",
      skill_level: "beginner",
    },
    ...overrides,
  });
}

function seedProfile(overrides: Partial<any> = {}) {
  store.profileRows.push({
    id: USER_A,
    email: "tester@example.com",
    display_name: "Tester",
    notif_email_enabled: true,
    notif_push_enabled: true,
    experience_level: "beginner",
    ...overrides,
  });
}

function seedWatchedQueueRow(
  category: "still_on" | "call_changed" | "better_nearby" | "post_window" = "call_changed",
) {
  seedQueueRow({
    conditions_snapshot: {
      alert_type: "watched_call_update",
      dedupe_key: `watched-call.v1:${category}:rule-1`,
      payload: {
        category,
        cause: category === "call_changed" ? "forecast_materially_changed" : "forecast_refreshed",
        alert_rule_id: RULE_1,
        beach_id: BEACH_1,
        beach_name: "Test Beach",
        recommendation_id: "recommendation-2",
        prior_recommendation_id: "recommendation-1",
        window_start: "2026-04-26T13:00:00.000Z",
        window_end: "2026-04-26T15:00:00.000Z",
        forecast_at: "2026-04-26T14:00:00.000Z",
        title: "Call changed at Test Beach",
        body: "The strongest useful window changed.",
      },
    },
    alert_rules: {
      name: "Watch Test Beach",
      preset_type: "watched_call",
      notify_email: false,
      notify_push: true,
      conditions: { max_frequency_per_week: 3 },
    },
  });
}

function makeRequest(): Request {
  return new Request(
    "https://quiversurf.app/api/cron/condition-alert-deliver",
    {
      method: "GET",
      headers: { authorization: "Bearer dummy" },
    },
  );
}

function expectQueueReasonTotals(body: {
  queueMarked: number;
  queue_marked_by_reason: Record<string, number>;
}): void {
  expect(Object.keys(body.queue_marked_by_reason).sort()).toEqual(
    [
      "delivered",
      "stale",
      "below_score_floor",
      "major_event_hold",
      "contact_policy_hold",
      "canonical_safety_rejected",
      "canonical_decision:verdict_no",
      "shadow_withheld",
      "delivery_disabled",
      "allowlist_excluded",
      "cooldown",
      "user_cap",
      "channel_disabled",
      "missing_destination",
      "deduplicated",
      "no_enabled_channels",
      "mixed_deliberate_skip",
      "orphaned_profile",
      "failed_delivery",
      "invalid_payload",
      "unrecorded_consumption",
      "hold_state_unavailable_retry_exhausted",
    ].sort(),
  );
  const reasonTotal = Object.values(body.queue_marked_by_reason).reduce(
    (sum, count) => sum + count,
    0,
  );
  expect(reasonTotal).toBe(body.queueMarked);
}

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date("2026-04-26T17:00:00Z"));
  jest.clearAllMocks();
  consoleLogSpy = jest.spyOn(console, "log").mockImplementation(() => {});
  store.alertQueueRows = [];
  store.alertQueueSelects = [];
  store.profileRows = [];
  store.existingDeliveries = [];
  store.deliverySelectError = null;
  store.deliveryInsertError = null;
  store.deviceRows = [];
  store.alertEmailLogRows = [];
  store.alertEmailLogError = null;
  store.attemptInserts = [];
  store.attemptInsertThrow = null;
  store.recentAttemptsError = null;
  store.deliveryInserts = [];
  store.queueUpdates = [];
  store.queueRefreshUpdates = [];
  store.queueRefreshErrors = {};
  store.queueConsumeError = null;
  store.seededAttempts = [];
  store.forecastRows = [];
  mockLogDelivery.mockReset().mockResolvedValue({ success: true });
  mockEmailsSend.mockResolvedValue({ data: { id: "msg-1" }, error: null });
  mockEnqueueNotification.mockResolvedValue({
    enqueued: true,
    eventId: "evt-mock",
  });
  mockResolveNotificationMajorEventHold.mockResolvedValue({
    status: "allowed",
    candidate: null,
  });
  process.env.FORECAST_ALERT_DELIVERY_ENABLED = "true";
  process.env.ALERT_EMAIL_GATE_ENABLED = "true";
  delete process.env.ALERTS_DELIVERY_USER_ALLOWLIST;
});

afterAll(() => {
  process.env = ORIGINAL_ENV;
});

afterEach(() => {
  consoleLogSpy.mockRestore();
  jest.useRealTimers();
});

describe("condition-alert-deliver — kill switch + allowlist + per-attempt rows", () => {
  it("consumes a refreshed-window duplicate and still delivers the surviving queue item", async () => {
    seedQueueRow();
    const survivor = "00000000-0000-0000-0000-0000000000c2";
    seedQueueRow({ id: survivor });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });
    store.queueRefreshErrors[QUEUE_1] = {
      code: "23505",
      message: 'duplicate key value violates unique constraint "idx_alert_queue_rule_dedup"',
    };

    const response = await GET(makeRequest());
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.queue_marked_by_reason.deduplicated).toBe(1);
    expect(body.queue_marked_by_reason.delivered).toBe(1);
    expect(body.emailSent).toBe(1);
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(store.attemptInserts.filter((row) => row.queue_id === QUEUE_1)).toEqual([
      expect.objectContaining({ channel: "email", status: "skipped_dedup_collision" }),
      expect.objectContaining({ channel: "push", status: "skipped_dedup_collision" }),
    ]);
    expect(store.attemptInserts.filter((row) => row.status === "sent")).toEqual([
      expect.objectContaining({ queue_id: survivor, channel: "email" }),
    ]);
    expectQueueReasonTotals(body);
  });

  it.each([
    { code: "23505", message: 'duplicate key value violates unique constraint "another_constraint"' },
    { code: "42501", message: "permission denied" },
  ])("preserves fatal queue refresh errors: $code $message", async (error) => {
    seedQueueRow();
    store.queueRefreshErrors[QUEUE_1] = error;
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await GET(makeRequest())).status).toBe(500);
      expect(store.queueUpdates).toEqual([]);
      expect(store.attemptInserts).toEqual([]);
      expect(mockEmailsSend).not.toHaveBeenCalled();
      expect(mockEnqueueNotification).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("accepts accounted-for skips as zero output while rejecting errors and unexplained consumption", async () => {
    seedQueueRow({ best_score: 0.09 });
    const response = await GET(makeRequest());
    const body = await response.json();
    const options = jest.mocked(withCronOutcome).mock.calls[0][0];
    expect(options.legitimatelyZero?.(body)).toEqual({
      reason: "All consumed alert queue items had deliberate skip outcomes",
    });
    for (const reason of ["allowlist_excluded", "stale", "deduplicated"]) {
      expect(options.legitimatelyZero?.({
        ...body,
        queue_marked_by_reason: { ...body.queue_marked_by_reason, below_score_floor: 0, [reason]: 1 },
      })).toEqual({ reason: "All consumed alert queue items had deliberate skip outcomes" });
    }
    expect(options.legitimatelyZero?.({ ...body, errors: 1 })).toBeUndefined();
    expect(options.legitimatelyZero?.({ ...body, status: "degraded" })).toBeUndefined();
    expect(options.legitimatelyZero?.({ ...body, holdStateUnavailableDeferred: 1 })).toBeUndefined();
    expect(options.legitimatelyZero?.({ ...body, queueMarked: 2 })).toBeUndefined();
    expect(options.legitimatelyZero?.({
      ...body,
      queue_marked_by_reason: { ...body.queue_marked_by_reason, below_score_floor: 0, failed_delivery: 1 },
    })).toBeUndefined();
    expect(options.legitimatelyZero?.({
      ...body, queueMarked: 0, processed: 1, emailQuietHoursSkipped: 1,
      queue_marked_by_reason: { ...body.queue_marked_by_reason, below_score_floor: 0 },
    })).toEqual({ reason: "Alert emails deferred during recipient quiet hours" });
  });

  it("returns a failure when consuming a duplicate cannot be persisted", async () => {
    seedQueueRow();
    store.queueRefreshErrors[QUEUE_1] = {
      code: "23505",
      message: 'duplicate key value violates unique constraint "idx_alert_queue_rule_dedup"',
    };
    store.queueConsumeError = { message: "queue update failed" };
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const warningSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const response = await GET(makeRequest());
      const body = await response.json();
      expect(response.status).toBe(503);
      expect(body.errors).toBe(1);
      expect(body.queueMarked).toBe(0);
      expect(mockEmailsSend).not.toHaveBeenCalled();
      const options = jest.mocked(withCronOutcome).mock.calls[0][0];
      expect(options.legitimatelyZero?.(body)).toBeUndefined();
      expect(options.failureReason?.(body)).toBe("Alert queue consumption was unresolved or unexplained");
    } finally {
      errorSpy.mockRestore();
      warningSpy.mockRestore();
    }
  });

  const routeSource = readFileSync(
    "app/api/cron/condition-alert-deliver/route.ts",
    "utf8",
  );

  it("uses the API wrapper barrel for cron request validation", () => {
    expect(routeSource).not.toContain("@/lib/api-utils");
    expect(routeSource).toContain("@/lib/middleware/api-wrappers");
    expect(routeSource).toContain("withCronOutcome");
    expect(routeSource).toContain('unit: "notifications_sent"');
    expect(routeSource).toContain(
      "conditions_snapshot->>alert_type.neq.similarity_match",
    );
  });

  it("routes every sent=true write through the reason-accounting helper", () => {
    // The handler's phases live in sibling modules, so the whole cron is the route plus that folder.
    const phaseDir = "lib/alerts/condition-alert-deliver";
    const cronSource = [
      routeSource,
      ...readdirSync(phaseDir)
        .filter((name) => name.endsWith(".ts"))
        .map((name) => readFileSync(`${phaseDir}/${name}`, "utf8")),
    ].join("\n");
    expect([
      ...cronSource.matchAll(/\.update\(\{ sent: true \}\)/g),
    ]).toHaveLength(1);
    expect([...cronSource.matchAll(/result\.queueMarked \+=/g)]).toHaveLength(
      1,
    );
    expect(routeSource).toContain("async function markQueueItemsConsumed");
  });

  it("default-off forecast delivery records a canonical shadow outcome and consumes the row once without sending", async () => {
    delete process.env.FORECAST_ALERT_DELIVERY_ENABLED;
    seedQueueRow({
      best_score: 95,
      alert_rules: {
        name: "Test rule",
        preset_type: "mellow_session",
        notify_email: true,
        notify_push: true,
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: true });
    store.deviceRows.push({
      user_id: USER_A,
      device_token: "ExpoPushToken[abc]",
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(mockLogDelivery).not.toHaveBeenCalled();
    expect(mockConsolidatedAlertEmail).not.toHaveBeenCalled();
    expect(store.deliveryInserts).toHaveLength(0);
    expect(mockResolveNotificationMajorEventHold).toHaveBeenCalledTimes(1);

    expect(store.attemptInserts).toHaveLength(2);
    const channels = store.attemptInserts.map((a) => a.channel).sort();
    expect(channels).toEqual(["email", "push"]);
    for (const a of store.attemptInserts) {
      expect(a.status).toBe("shadow_withheld");
      expect(a.queue_id).toBe(QUEUE_1);
      expect(a.user_id).toBe(USER_A);
      expect(a.rule_id).toBe(RULE_1);
    }

    const shadowUpdate = store.queueRefreshUpdates.find(
      (update) => update.values.delivery_shadow_outcome,
    );
    expect(shadowUpdate).toEqual({
      id: QUEUE_1,
      values: {
        delivery_shadow_outcome: {
          status: "shadow_withheld",
          verdict: "go",
          reason_code: "selected_go",
          preset_type: "mellow_session",
          would_use_channels: ["email", "push"],
        },
      },
    });
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
    const body = await res.json();
    expect(body).toMatchObject({
      status: "ok",
      queueMarked: 1,
      queue_marked_by_reason: { shadow_withheld: 1 },
    });
    expectQueueReasonTotals(body);
  });

  it("Allowlist set, user not in list, ENABLED=true writes skipped_allowlist", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST =
      "73040cff-afe9-4fa0-a874-2016203fc015";
    seedQueueRow({
      user_id: USER_B,
      alert_rules: {
        name: "Test rule",
        notify_email: true,
        notify_push: false,
      },
    });
    seedProfile({
      id: USER_B,
      notif_email_enabled: true,
      notif_push_enabled: false,
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(store.deliveryInserts).toHaveLength(0);

    expect(store.attemptInserts).toHaveLength(1);
    expect(store.attemptInserts[0]).toMatchObject({
      queue_id: QUEUE_1,
      user_id: USER_B,
      rule_id: RULE_1,
      channel: "email",
      status: "skipped_allowlist",
    });

    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  it("FORECAST_ALERT_DELIVERY_ENABLED=true restores email delivery", async () => {
    process.env.FORECAST_ALERT_DELIVERY_ENABLED = "true";
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: true,
        notify_push: false,
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(mockEmailsSend).toHaveBeenCalledWith(
      expect.objectContaining({
        unsubscribeUrl:
          `https://quiversurf.app/api/alerts/unsubscribe-email?user_id=${USER_A}` +
          "&token=test-unsubscribe-token",
      }),
    );
    expect(mockConsolidatedAlertEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        unsubscribeUrl:
          `https://quiversurf.app/api/alerts/unsubscribe-email?user_id=${USER_A}` +
          "&token=test-unsubscribe-token",
        messageInstanceId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        ),
      }),
    );

    expect(store.deliveryInserts).toHaveLength(1);
    expect(store.deliveryInserts[0]).toMatchObject({
      user_id: USER_A,
      alert_date: "2026-04-26",
      channel: "email",
    });
    expect(mockLogDelivery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId: USER_A,
        emailType: "conditions_alert",
        messageInstanceId: expect.any(String),
        subject: expect.stringMatching(/^Test Beach: surf window /),
        meta: expect.objectContaining({
          match_count: expect.any(Number),
          beaches: expect.any(Array),
        }),
        resendMessageId: "msg-1",
      }),
    );

    expect(store.attemptInserts).toHaveLength(1);
    expect(store.attemptInserts[0]).toMatchObject({
      queue_id: QUEUE_1,
      user_id: USER_A,
      rule_id: RULE_1,
      channel: "email",
      status: "sent",
      message_instance_id: expect.any(String),
    });
    const messageInstanceId = mockConsolidatedAlertEmail.mock.calls[0][0]
      .messageInstanceId;
    expect(mockLogDelivery.mock.calls[0][1].messageInstanceId).toBe(
      messageInstanceId,
    );
    expect(store.attemptInserts[0].message_instance_id).toBe(messageInstanceId);

    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
    expect(body.queue_marked_by_reason).toMatchObject({
      delivered: 1,
      stale: 0,
    });
    expectQueueReasonTotals(body);
  });

  it("withholds both channels when an expert beach has no canonical selection", async () => {
    seedQueueRow({
      best_score: 95,
      alert_rules: {
        name: "Expert beach rule",
        notify_email: true,
        notify_push: true,
      },
      beaches: {
        name: "Expert Beach",
        timezone: "America/Los_Angeles",
        skill_level: "expert",
      },
    });
    seedProfile({
      experience_level: "beginner",
      notif_email_enabled: true,
      notif_push_enabled: true,
    });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(store.attemptInserts).toContainEqual(
      expect.objectContaining({
        queue_id: QUEUE_1,
        channel: "email",
        status: "skipped_disabled",
        skip_reason: "canonical_decision:verdict_no",
      }),
    );
    expect(store.attemptInserts).toContainEqual(
      expect.objectContaining({
        queue_id: QUEUE_1,
        channel: "push",
        status: "skipped_disabled",
        skip_reason: "canonical_decision:verdict_no",
      }),
    );
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  it.each([
    { verdict: "go", bestScore: 95 },
    { verdict: "maybe", bestScore: 50 },
  ])(
    "sends when the canonical verdict is $verdict",
    async ({ verdict, bestScore }) => {
      seedQueueRow({
        best_score: bestScore,
        alert_rules: {
          name: "Matched user rule",
          notify_email: true,
          notify_push: true,
        },
      });
      seedProfile({ notif_email_enabled: true, notif_push_enabled: true });

      const res = await GET(makeRequest());

      expect(res.status).toBe(200);
      expect(mockEmailsSend).toHaveBeenCalledTimes(1);
      expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
      expect(
        mockEnqueueNotification.mock.calls[0][0].payload.session_decision
          .verdict,
      ).toBe(verdict);
      expect(store.attemptInserts).toContainEqual(
        expect.objectContaining({
          queue_id: QUEUE_1,
          channel: "email",
          status: "sent",
        }),
      );
    },
  );

  it("consumes a no verdict with a skipped attempt for each enabled channel", async () => {
    seedQueueRow({ best_score: 20 });
    seedProfile();

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(store.deliveryInserts).toEqual([]);
    expect(store.attemptInserts).toHaveLength(2);
    expect(store.attemptInserts).toEqual(expect.arrayContaining(
      ["email", "push"].map((channel) => expect.objectContaining({
        queue_id: QUEUE_1, rule_id: RULE_1, user_id: USER_A, channel,
        status: "skipped_disabled", skip_reason: "canonical_decision:verdict_no",
      })),
    ));
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
    expect(body).toMatchObject({
      status: "ok", queueMarked: 1,
      queue_marked_by_reason: { "canonical_decision:verdict_no": 1 },
    });
    expectQueueReasonTotals(body);
  });

  it("keeps recording a no verdict and would-use channels in shadow mode", async () => {
    process.env.FORECAST_ALERT_DELIVERY_ENABLED = "false";
    seedQueueRow({ best_score: 20 });
    seedProfile();
    store.deviceRows.push({ user_id: USER_A, device_token: "device-token" });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(store.queueRefreshUpdates).toContainEqual({
      id: QUEUE_1,
      values: { delivery_shadow_outcome: expect.objectContaining({
        verdict: "no", would_use_channels: ["email", "push"],
      }) },
    });
    expect(store.attemptInserts.map((attempt) => attempt.status)).toEqual([
      "shadow_withheld", "shadow_withheld",
    ]);
    expect((await res.json()).queue_marked_by_reason.shadow_withheld).toBe(1);
  });

  it("sends a beginner window with a no verdict while withholding other matches", async () => {
    seedQueueRow({ best_score: 20 });
    const beginnerQueueId = "00000000-0000-0000-0000-0000000000c2";
    seedQueueRow({
      id: beginnerQueueId,
      rule_id: "00000000-0000-0000-0000-0000000000a2",
      best_score: 20,
      conditions_snapshot: { wave_height: 1, beginner_window_reason: "Small approachable surf" },
    });
    seedProfile();

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification.mock.calls[0][0].payload).toMatchObject({
      title: expect.stringContaining("Beginner friendly"),
      session_decision: expect.objectContaining({ verdict: "no" }),
    });
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      queue_id: QUEUE_1, channel: "push", skip_reason: "canonical_decision:verdict_no",
    }));
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      queue_id: beginnerQueueId, channel: "email", status: "sent",
    }));
  });

  it("sends when major-event hold state is unavailable", async () => {
    seedQueueRow({
      alert_rules: {
        name: "Matched user rule",
        notify_email: true,
        notify_push: false,
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });
    mockResolveNotificationMajorEventHold.mockResolvedValue({
      status: "suppressed",
      reasonCode: "hold_state_unavailable",
      auditCode: "major_event_hold",
      candidate: null,
    });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(store.attemptInserts).toContainEqual(
      expect.objectContaining({
        queue_id: QUEUE_1,
        channel: "email",
        status: "sent",
      }),
    );
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  it("consumes a real major-event hold as an explainable skip without degrading", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    seedQueueRow({
      alert_rules: { name: "Test rule", notify_email: true, notify_push: true },
    });
    seedProfile();
    mockResolveNotificationMajorEventHold.mockResolvedValue({
      status: "suppressed",
      reasonCode: "major_event_hold",
      auditCode: "major_event_hold",
      candidate: null,
    });

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      status: "ok",
      queueMarked: 1,
      queue_marked_by_reason: { major_event_hold: 1 },
    });
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(store.attemptInserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          queue_id: QUEUE_1,
          channel: "email",
          status: "skipped_disabled",
          skip_reason: "major_event_hold:major_event_hold",
        }),
        expect.objectContaining({
          queue_id: QUEUE_1,
          channel: "push",
          status: "skipped_disabled",
          skip_reason: "major_event_hold:major_event_hold",
        }),
      ]),
    );
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
    expectQueueReasonTotals(body);
  });

  it.each([
    "ineligible_or_suppressed",
    "contact_cap",
    "contact_cooldown_or_unknown",
  ])("consumes %s contact holds as deliberate skips with legitimate zero output", async (reason) => {
    seedQueueRow({
      alert_rules: { name: "Test rule", notify_email: true, notify_push: false },
    });
    seedProfile();
    mockEmailsSend.mockResolvedValueOnce({
      data: null,
      error: { message: `Contact held: ${reason}` },
    });

    const res = await GET(makeRequest());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      status: "ok", errors: 0, emailSent: 0, pushSent: 0, queueMarked: 1,
      queue_marked_by_reason: {
        contact_policy_hold: 1, failed_delivery: 0, unrecorded_consumption: 0,
      },
    });
    expect(store.attemptInserts).toEqual([
      expect.objectContaining({
        queue_id: QUEUE_1, rule_id: RULE_1, user_id: USER_A, channel: "email",
        status: "skipped_disabled", skip_reason: `Contact held: ${reason}`,
        message_instance_id: expect.any(String),
      }),
    ]);
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(store.deliveryInserts).toEqual([]);
    expect(mockLogDelivery).not.toHaveBeenCalled();
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
    expectQueueReasonTotals(body);
    const options = jest.mocked(withCronOutcome).mock.calls[0][0];
    expect(options.legitimatelyZero?.(body)).toEqual({
      reason: "All consumed alert queue items had deliberate skip outcomes",
    });
    expect(options.failureReason?.(body)).toBeNull();
  });

  it.each(["disabled", "enqueued", "failed"])("keeps a contact hold independent of a %s push outcome", async (pushOutcome) => {
    seedQueueRow();
    seedProfile({ notif_push_enabled: pushOutcome !== "disabled" });
    mockEmailsSend.mockResolvedValueOnce({
      data: null,
      error: { message: "Contact held: contact_cap" },
    });
    if (pushOutcome === "failed") {
      mockEnqueueNotification.mockResolvedValueOnce({ enqueued: false, reason: "internal_error" });
    }
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await GET(makeRequest());
      const body = await res.json();
      const failed = pushOutcome === "failed";
      const queueReason = failed ? "failed_delivery"
        : pushOutcome === "enqueued" ? "delivered" : "mixed_deliberate_skip";
      expect(res.status).toBe(failed ? 503 : 200);
      expect(body).toMatchObject({
        status: failed ? "degraded" : "ok", errors: failed ? 1 : 0,
        emailSent: 0, pushSent: pushOutcome === "enqueued" ? 1 : 0, queueMarked: 1,
        queue_marked_by_reason: { [queueReason]: 1, contact_policy_hold: 0 },
      });
      expect(store.attemptInserts.filter((row) => row.channel === "email")).toEqual([
        expect.objectContaining({ status: "skipped_disabled", skip_reason: "Contact held: contact_cap" }),
      ]);
      expect(store.deliveryInserts.filter((row) => row.channel === "email")).toEqual([]);
      expect(mockLogDelivery).not.toHaveBeenCalled();
      expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
      expectQueueReasonTotals(body);
      const expectedPushAttempts = pushOutcome === "enqueued" ? [] : [{
        queue_id: QUEUE_1, rule_id: RULE_1, user_id: USER_A, channel: "push",
        status: failed ? "failed_internal" : "skipped_channel_disabled",
        skip_reason: failed ? "enqueue: internal_error" : "profile.notif_push_enabled=false",
      }];
      expect(store.attemptInserts.filter((row) => row.channel === "push")).toEqual(expectedPushAttempts);
      if (failed) {
        expectConsoleWarnings([/degraded queue consumption/]);
      }
    } finally {
      errorSpy.mockRestore();
    }
  });

  it.each([
    "provider unavailable",
    "Alert handoff unknown; held for reconciliation",
  ])("degrades on provider failure: %s", async (errorMessage) => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: true,
        notify_push: false,
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });
    mockEmailsSend.mockResolvedValue({
      data: null,
      error: { message: errorMessage },
    });

    const consoleErrorSpy = jest
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const res = await GET(makeRequest());
    consoleErrorSpy.mockRestore();
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({
      status: "degraded",
      errors: 1,
      queueMarked: 1,
      queue_marked_by_reason: { failed_delivery: 1 },
    });
    expect(store.attemptInserts).toEqual([
      expect.objectContaining({
        queue_id: QUEUE_1,
        status: "failed_provider",
        skip_reason: errorMessage,
      }),
    ]);
    expectQueueReasonTotals(body);
    expectConsoleWarnings([/degraded queue consumption/]);
  });

  it("counts email delivery-row insert failure after send without retrying the provider action", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    store.deliveryInsertError = new Error("dedupe insert failed");
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: true,
        notify_push: false,
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    const consoleErrorSpy = jest
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const res = await GET(makeRequest());
    consoleErrorSpy.mockRestore();
    expect(res.status).toBe(503);
    const body = await res.json();

    expect(body.errors).toBe(1);
    expect(body.emailSent).toBe(1);
    expectConsoleWarnings([/degraded queue consumption/]);
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(mockLogDelivery).toHaveBeenCalledTimes(1);
    expect(store.deliveryInserts).toHaveLength(1);
    expect(store.attemptInserts).toEqual([
      expect.objectContaining({
        queue_id: QUEUE_1,
        user_id: USER_A,
        rule_id: RULE_1,
        channel: "email",
        status: "sent",
      }),
    ]);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  describe("email accepted by the provider, alert_deliveries insert failed", () => {
    beforeEach(() => {
      store.deliveryInsertError = new Error("dedupe insert failed");
      seedQueueRow({
        alert_rules: { name: "Test rule", notify_email: true, notify_push: false },
      });
      seedProfile({ notif_push_enabled: false });
    });

    it("logs the email under its attempt id and reports the insert error", async () => {
      const body = await (await GET(makeRequest())).json();

      expect(body).toMatchObject({ status: "degraded", emailSent: 1, errors: 1, queueMarked: 1 });
      expect(body.queue_marked_by_reason.delivered).toBe(1);
      expect(mockLogDelivery).toHaveBeenCalledTimes(1);
      expect(mockLogDelivery).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          userId: USER_A,
          emailType: "conditions_alert",
          resendMessageId: "msg-1",
          messageInstanceId: store.attemptInserts[0].message_instance_id,
        }),
      );
      expectConsoleErrors([/alert_deliveries insert failed.*dedupe insert failed/]);
      expectConsoleWarnings([/degraded queue consumption/]);
    });

    it("does not email the item again when the queue row also stays unsent", async () => {
      store.queueConsumeError = { message: "queue update failed" };
      await GET(makeRequest());
      const [sent] = store.attemptInserts;
      store.seededAttempts.push({ ...sent, attempted_at: new Date().toISOString() });
      store.attemptInserts = [];
      store.queueConsumeError = null;
      jest.setSystemTime(new Date("2026-04-26T18:00:00Z"));

      const body = await (await GET(makeRequest())).json();

      expect(mockEmailsSend).toHaveBeenCalledTimes(1);
      expect(body).toMatchObject({ emailSent: 0, errors: 0 });
      expect(body.queue_marked_by_reason.cooldown).toBe(1);
      expect(store.attemptInserts).toEqual([
        expect.objectContaining({ queue_id: QUEUE_1, status: "skipped_cooldown" }),
      ]);
      expectConsoleErrors([
        /alert_deliveries insert failed/,
        /Failed to mark queue items consumed/,
      ]);
      expectConsoleWarnings([/degraded queue consumption/]);
    });

    it("keeps the count and the sent attempt when the email log write throws", async () => {
      mockLogDelivery.mockRejectedValue(new Error("email log unavailable"));

      const body = await (await GET(makeRequest())).json();

      expect(body).toMatchObject({ status: "degraded", emailSent: 1 });
      expect(store.attemptInserts).toEqual([
        expect.objectContaining({ queue_id: QUEUE_1, channel: "email", status: "sent" }),
      ]);
      expectConsoleErrors([/alert_deliveries insert failed/, /email log failed.*email log unavailable/]);
      expectConsoleWarnings([/degraded queue consumption/]);
    });

    it("does not count or log an email that the provider rejects", async () => {
      mockEmailsSend.mockResolvedValue({ data: null, error: { message: "provider unavailable" } });

      const body = await (await GET(makeRequest())).json();

      expect(body).toMatchObject({ emailSent: 0, errors: 1 });
      expect(mockLogDelivery).not.toHaveBeenCalled();
      expect(store.deliveryInserts).toEqual([]);
      expect(store.attemptInserts).toEqual([
        expect.objectContaining({ status: "failed_provider" }),
      ]);
      expectConsoleErrors([/Email send failed/]);
      expectConsoleWarnings([/degraded queue consumption/]);
    });
  });

  describe("rule with email and push, a step throws", () => {
    beforeEach(() => {
      seedQueueRow();
      seedProfile();
    });

    it("still enqueues the push in the same run when the email log throws", async () => {
      mockLogDelivery.mockRejectedValue(new Error("email log unavailable"));

      const res = await GET(makeRequest());
      const body = await res.json();

      expect(res.status).toBe(503);
      expect(body).toMatchObject({ emailSent: 1, pushSent: 1, errors: 1, queueMarked: 1 });
      expect(body.queue_marked_by_reason.delivered).toBe(1);
      expect(mockEmailsSend).toHaveBeenCalledTimes(1);
      expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
      expectConsoleErrors([/email log failed.*email log unavailable/]);
      expectConsoleWarnings([/degraded queue consumption/]);
    });

    it.each([
      { step: "provider send", emailSent: 0 },
      { step: "sent attempt write", emailSent: 1 },
    ])("stops the payload, not the email log catch, when the $step throws", async ({ step, emailSent }) => {
      const error = new Error(`${step} broke`);
      if (step === "provider send") mockEmailsSend.mockRejectedValue(error);
      else store.attemptInsertThrow = error;
      const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

      const body = await (await GET(makeRequest())).json();
      const errorLines = consoleErrorSpy.mock.calls.map(([line]) => String(line));
      consoleErrorSpy.mockRestore();

      expect(errorLines).toEqual([expect.stringContaining("Error processing user")]);
      expect(body).toMatchObject({ emailSent, pushSent: 0, errors: 1, queueMarked: 0 });
      expect(mockLogDelivery).not.toHaveBeenCalled();
      expect(mockEnqueueNotification).not.toHaveBeenCalled();
      expectConsoleWarnings([/degraded queue consumption/]);
    });
  });

  it("sends every matching forecast alert instead of selecting one canonical beach", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    seedQueueRow({
      id: "00000000-0000-0000-0000-0000000000c2",
      rule_id: "00000000-0000-0000-0000-0000000000a2",
      beach_id: "00000000-0000-0000-0000-0000000000b2",
      // A maybe verdict: a no verdict (under 0.40) is withheld as "Not ideal".
      best_score: 0.5,
      alert_rules: {
        name: "Lower score rule",
        notify_email: true,
        notify_push: false,
      },
      beaches: {
        name: "Lower Score Beach",
        timezone: "America/Los_Angeles",
        skill_level: "beginner",
      },
    });
    seedQueueRow({
      id: "00000000-0000-0000-0000-0000000000c3",
      rule_id: "00000000-0000-0000-0000-0000000000a3",
      beach_id: "00000000-0000-0000-0000-0000000000b3",
      best_score: 0.95,
      alert_rules: {
        name: "Higher score rule",
        notify_email: true,
        notify_push: false,
      },
      beaches: {
        name: "Higher Score Beach",
        timezone: "America/Los_Angeles",
        skill_level: "beginner",
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(mockEmailsSend).toHaveBeenCalledTimes(2);
    expect(store.alertQueueSelects[0]).toContain("best_score");
    expect(mockConsolidatedAlertEmail).toHaveBeenCalledTimes(2);
    expect(
      mockConsolidatedAlertEmail.mock.calls.map(
        ([props]) => props.matches[0].beach_name,
      ),
    ).toEqual(["Lower Score Beach", "Higher Score Beach"]);
    expect(body.queue_marked_by_reason).toMatchObject({
      delivered: 2,
    });
    expect(store.queueUpdates.flatMap((update) => update.ids)).toEqual([
      "00000000-0000-0000-0000-0000000000c2",
      "00000000-0000-0000-0000-0000000000c3",
    ]);
    expectQueueReasonTotals(body);
  });

  it("sends one card when two rules match the same beach and window (bf4ffdf8, 2026-11-01)", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    seedQueueRow({
      id: QUEUE_1,
      rule_id: RULE_1,
      best_score: 0.64,
      alert_rules: { name: "Mellow session at your home break", preset_type: "mellow_session", notify_email: true, notify_push: false },
    });
    seedQueueRow({
      id: "00000000-0000-0000-0000-0000000000c9",
      rule_id: "00000000-0000-0000-0000-0000000000a9",
      best_score: 0.75,
      alert_rules: { name: "Weekend windows at your home break", preset_type: "weekend_warrior", notify_email: true, notify_push: false },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    const [{ subject }] = mockEmailsSend.mock.calls[0];
    expect(subject).not.toMatch(/more spots/);
    expect(subject).toMatch(/^Test Beach/);
    expect(mockConsolidatedAlertEmail).toHaveBeenCalledTimes(1);
    const [props] = mockConsolidatedAlertEmail.mock.calls[0];
    expect(props.matches).toHaveLength(1);
    expect(props.matches[0].rule_id).toBe("00000000-0000-0000-0000-0000000000a9");
    expect((store.deliveryInserts[0] as { payload: { beaches: string[] } }).payload.beaches).toEqual(["Test Beach"]);
    expect(
      store.attemptInserts
        .filter((a: { channel: string; status: string }) => a.channel === "email" && a.status === "sent")
        .map((a: { queue_id: string }) => a.queue_id)
        .sort(),
    ).toEqual([QUEUE_1, "00000000-0000-0000-0000-0000000000c9"].sort());
  });

  it("keeps separate cards for two windows at the same beach", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    seedQueueRow({ best_score: 0.7 });
    seedQueueRow({
      id: "00000000-0000-0000-0000-0000000000c9",
      rule_id: "00000000-0000-0000-0000-0000000000a9",
      window_start: "2026-04-26T21:00:00Z",
      window_end: "2026-04-26T23:00:00Z",
      best_hour: "2026-04-26T22:00:00Z",
      best_score: 0.75,
      alert_rules: { name: "Afternoon rule", preset_type: "weekend_warrior", notify_email: true, notify_push: false },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    const [{ subject }] = mockEmailsSend.mock.calls[0];
    expect(subject).not.toMatch(/more spots/);
    const [props] = mockConsolidatedAlertEmail.mock.calls[0];
    expect(props.matches).toHaveLength(2);
  });

  it.each([
    { notifyEmail: true, notifyPush: false, channels: ["email"] },
    { notifyEmail: false, notifyPush: true, channels: ["push"] },
    { notifyEmail: true, notifyPush: true, channels: ["email", "push"] },
  ])("records below-floor attempts for enabled channels $channels", async ({ notifyEmail, notifyPush, channels }) => {
    seedQueueRow({
      best_score: 0.09,
      alert_rules: {
        name: "Pipes low-score rule",
        notify_email: notifyEmail,
        notify_push: notifyPush,
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.queue_marked_by_reason.below_score_floor).toBe(1);
    expect(body.queue_marked_by_reason.delivered).toBe(0);
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(store.attemptInserts).toEqual(channels.map((channel) => ({
      queue_id: QUEUE_1,
      rule_id: RULE_1,
      user_id: USER_A,
      channel,
      status: "skipped_disabled",
      skip_reason: "below_score_floor:score=0.09<floor 0.3",
    })));
    expect(store.deliveryInserts).toHaveLength(0);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  it.each([
    { bestScore: 0.3, sends: 0, status: "skipped_disabled", skipReason: "canonical_decision:verdict_no" },
    { bestScore: 0.64, sends: 1, status: "sent", skipReason: null },
  ])(
    "applies the canonical verdict after the score floor for $bestScore",
    async ({ bestScore, sends, status, skipReason }) => {
      seedQueueRow({
        best_score: bestScore,
        alert_rules: {
          name: "Deliverable score rule",
          notify_email: true,
          notify_push: false,
        },
      });
      seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

      const res = await GET(makeRequest());
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.queue_marked_by_reason.below_score_floor).toBe(0);
      expect(mockEmailsSend).toHaveBeenCalledTimes(sends);
      expect(store.attemptInserts).toContainEqual(
        expect.objectContaining({
          queue_id: QUEUE_1,
          channel: "email",
          status,
          skip_reason: skipReason,
        }),
      );
    },
  );

  it.each([
    { label: "null", bestScore: null },
    { label: "unparseable", bestScore: "not-a-score" },
  ])(
    "withholds a $label best score by verdict rather than by the score floor",
    async ({ bestScore }) => {
      seedQueueRow({
        best_score: bestScore,
        alert_rules: {
          name: "Fail-open score rule",
          notify_email: true,
          notify_push: false,
        },
      });
      seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

      const res = await GET(makeRequest());
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.queue_marked_by_reason.below_score_floor).toBe(0);
      expect(mockEmailsSend).not.toHaveBeenCalled();
      expect(store.attemptInserts).toContainEqual(
        expect.objectContaining({
          queue_id: QUEUE_1,
          channel: "email",
          status: "skipped_disabled",
          skip_reason: "canonical_decision:verdict_no",
        }),
      );
    },
  );

  it("email-only rule, profile.email is null → skipped_no_email, no Resend call, queue still marked sent", async () => {
    // Regression for the 2026-04-27 failed_provider crash where Resend rejected
    // a null `to` field. The deliver worker must guard before the provider call.
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: true,
        notify_push: false,
      },
    });
    seedProfile({
      email: null,
      notif_email_enabled: true,
      notif_push_enabled: false,
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(store.deliveryInserts).toHaveLength(0);

    expect(store.attemptInserts).toHaveLength(1);
    expect(store.attemptInserts[0]).toMatchObject({
      queue_id: QUEUE_1,
      user_id: USER_A,
      rule_id: RULE_1,
      channel: "email",
      status: "skipped_no_email",
    });

    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  it("existing delivery dedupes a matched forecast alert", async () => {
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: true,
        notify_push: false,
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });
    store.existingDeliveries.push({
      user_id: USER_A,
      alert_date: "2026-04-26",
      channel: "email",
      payload: {},
    });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(store.deliveryInserts).toHaveLength(0);
    expect(store.attemptInserts).toEqual([
      expect.objectContaining({
        queue_id: QUEUE_1,
        channel: "email",
        status: "skipped_dedup_collision",
      }),
    ]);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  it("a rule with no enabled channels does not deliver", async () => {
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: false,
        notify_push: false,
      },
    });
    seedProfile();

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(store.attemptInserts).toHaveLength(0);
    expect(body.queue_marked_by_reason.no_enabled_channels).toBe(1);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  it.each([
    {
      label: "window_ended_unrevalidated when fresh forecast rows are unavailable",
      hasFreshRows: false,
      skipReason: "window_ended_unrevalidated:window_end=2026-04-26T17:00:00Z",
    },
    {
      label: "no_matching_window:no_actionable_window when the only fresh matching window already passed",
      hasFreshRows: true,
      skipReason: "no_matching_window:no_actionable_window",
    },
  ])("records $label for each enabled channel", async ({ hasFreshRows, skipReason }) => {
    seedQueueRow({
      window_end: "2026-04-26T17:00:00Z",
      alert_rules: { name: "Test rule", notify_email: true, notify_push: true, conditions: { swell_height_min: 1 } },
      beaches: { name: "Test Beach", lat: 32.77, lon: -117.25, timezone: "America/Los_Angeles" },
    });
    seedProfile();
    if (hasFreshRows) {
      store.forecastRows.push({ forecast_at: "2026-04-26T15:00:00Z", wave_height: "3 ft" });
    }

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ skippedStale: 1, queue_marked_by_reason: { stale: 1 } });
    expect(store.attemptInserts).toEqual(["email", "push"].map((channel) => ({
      queue_id: QUEUE_1,
      rule_id: RULE_1,
      user_id: USER_A,
      channel,
      status: "skipped_stale_forecast",
      skip_reason: skipReason,
    })));
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
  });

  it.each([
    { fresh: { wave_height: "0.7 ft" }, failedCondition: "wave_height=0.7<min 1.5" },
    { fresh: { wave_height: "4.1 ft" }, failedCondition: "wave_height=4.1>max 4" },
    { fresh: { wave_height: null }, failedCondition: "wave_height=missing,expected min 1.5" },
    { fresh: { wave_height: "3 ft", wind_speed: "12 kt" }, failedCondition: "wind_speed_kt=12>max 8" },
  ])("fresh forecast revalidation records no_matching_window with $failedCondition", async ({ fresh, failedCondition }) => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    seedQueueRow({
      alert_rules: {
        name: "Mellow session at your home break",
        notify_email: true,
        notify_push: false,
        conditions: {
          swell_height_min: 1.5,
          swell_height_max: 4,
          wind_speed_max_kt: 8,
        },
      },
      beaches: {
        id: BEACH_1,
        name: "Mission Beach",
        slug: "mission-beach",
        timezone: "America/Los_Angeles",
        lat: 32.7701,
        lon: -117.2525,
        wind_offshore_deg: 90,
        wind_offshore_tol_deg: 45,
        aspect_deg: 270,
        preferred_tide_ft_min: 2,
        preferred_tide_ft_max: 6,
        preferred_tide_direction: "rising",
        swell_window_center_deg: 300,
        swell_window_halfwidth_deg: 45,
        break_type: "beach",
        skill_level: "intermediate",
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });
    store.forecastRows.push({
      forecast_at: "2026-04-26T15:00:00Z",
      wave_period: "8s",
      wave_direction: "W",
      swell_1_period: "8s",
      swell_1_direction: "270",
      wind_speed: "0 mph",
      wind_direction_deg: 225,
      tide_height: "2.8",
      tide_status: "Falling",
      ...fresh,
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.skippedStale).toBe(1);
    expect(body.status).toBe("ok");
    expect(body.queue_marked_by_reason).toMatchObject({
      stale: 1,
      delivered: 0,
    });
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(store.deliveryInserts).toHaveLength(0);
    expect(store.attemptInserts).toEqual([
      expect.objectContaining({
        queue_id: QUEUE_1,
        user_id: USER_A,
        rule_id: RULE_1,
        channel: "email",
        status: "skipped_stale_forecast",
        skip_reason: expect.stringContaining(failedCondition),
      }),
    ]);
    expect(store.attemptInserts[0].skip_reason).toMatch(/^no_matching_window:forecast_at=2026-04-26T15:00:00Z;/);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
    expectQueueReasonTotals(body);
  });

  it("persists refreshed alert fields and logs rendered match metadata before sending", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    jest.useFakeTimers().setSystemTime(new Date("2026-04-26T12:00:00Z"));

    try {
      seedQueueRow({
        alert_date: "2026-04-26",
        alert_rules: {
          name: "Mellow session at your home break",
          notify_email: true,
          notify_push: false,
          conditions: {
            swell_height_min: 1.5,
            swell_height_max: 4,
            wind_speed_max_kt: 8,
          },
        },
        beaches: {
          id: BEACH_1,
          name: "Mission Beach",
          slug: "mission-beach",
          timezone: "America/Los_Angeles",
          lat: 32.7701,
          lon: -117.2525,
          wind_offshore_deg: 90,
          wind_offshore_tol_deg: 45,
          aspect_deg: 270,
          preferred_tide_ft_min: 2,
          preferred_tide_ft_max: 6,
          preferred_tide_direction: "rising",
          swell_window_center_deg: 300,
          swell_window_halfwidth_deg: 45,
          break_type: "beach",
          skill_level: "intermediate",
        },
      });
      seedProfile({
        notif_email_enabled: true,
        notif_push_enabled: false,
        experience_level: "intermediate",
      });
      store.forecastRows.push(
        {
          forecast_at: "2026-04-26T15:00:00Z",
          wave_height: "2.1 ft",
          wave_period: "8s",
          wave_direction: "W",
          swell_1_height: "2.1 ft",
          swell_1_period: "8s",
          swell_1_direction: "270",
          wind_speed: "0 mph",
          wind_direction_deg: 225,
          tide_height: "2.8",
          tide_status: "Falling",
        },
        {
          forecast_at: "2026-04-26T20:00:00Z",
          wave_height: "2.1 ft",
          wave_period: "8s",
          wave_direction: "W",
          swell_1_height: "2.1 ft",
          swell_1_period: "8s",
          swell_1_direction: "270",
          wind_speed: "0 mph",
          wind_direction_deg: 225,
          tide_height: "2.8",
          tide_status: "Falling",
        },
      );

      const res = await GET(makeRequest());
      expect(res.status).toBe(200);

      expect(store.queueRefreshUpdates).toHaveLength(1);
      expect(store.queueRefreshUpdates[0]).toMatchObject({
        id: QUEUE_1,
        values: {
          window_start: "2026-04-26T15:00:00Z",
          window_end: "2026-04-26T16:00:00.000Z",
          best_hour: "2026-04-26T15:00:00Z",
          conditions_snapshot: expect.objectContaining({ wave_height: 2.1 }),
        },
      });
      expect(store.queueRefreshUpdates[0].values.best_score).toEqual(
        expect.any(Number),
      );
      expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
      expect(store.deliveryInserts[0].payload).toMatchObject({
        match_count: 1,
        beaches: ["Mission Beach"],
        matches: [
          expect.objectContaining({
            rule_id: RULE_1,
            beach_id: BEACH_1,
            window_start: "2026-04-26T15:00:00Z",
            best_hour: "2026-04-26T15:00:00Z",
            wave_label: "2-3ft",
            snapshot_summary: "wave summary",
          }),
        ],
      });
      expect(mockLogDelivery).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          meta: expect.objectContaining({
            matches: [
              expect.objectContaining({
                wave_label: "2-3ft",
                snapshot_summary: "wave summary",
              }),
            ],
          }),
        }),
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it("rewrites a one-hour queue row to the hourly window on the same row, with one send (ALERT_HOURLY_WINDOWS)", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    process.env.ALERT_HOURLY_WINDOWS_ENABLED = "true";
    process.env.ALERT_HOURLY_WINDOWS_USER_ALLOWLIST = "";
    jest.useFakeTimers().setSystemTime(new Date("2026-04-26T12:00:00Z"));

    try {
      seedQueueRow({
        alert_date: "2026-04-26",
        alert_rules: {
          name: "Mellow session at your home break",
          notify_email: true,
          notify_push: false,
          conditions: {
            swell_height_min: 1.5,
            swell_height_max: 4,
            wind_speed_max_kt: 8,
          },
        },
        beaches: {
          id: BEACH_1,
          name: "Mission Beach",
          slug: "mission-beach",
          timezone: "America/Los_Angeles",
          lat: 32.7701,
          lon: -117.2525,
          wind_offshore_deg: 90,
          wind_offshore_tol_deg: 45,
          aspect_deg: 270,
          preferred_tide_ft_min: 2,
          preferred_tide_ft_max: 6,
          preferred_tide_direction: "rising",
          swell_window_center_deg: 300,
          swell_window_halfwidth_deg: 45,
          break_type: "beach",
          skill_level: "intermediate",
        },
      });
      seedProfile({
        notif_email_enabled: true,
        notif_push_enabled: false,
        experience_level: "intermediate",
      });
      store.forecastRows.push(
        {
          forecast_at: "2026-04-26T12:00:00Z",
          wave_height: "2.1 ft",
          wave_period: "8s",
          wave_direction: "W",
          swell_1_height: "2.1 ft",
          swell_1_period: "8s",
          swell_1_direction: "270",
          wind_speed: "0 mph",
          wind_direction_deg: 225,
          tide_height: "2.8",
          tide_status: "Falling",
        },
        {
          forecast_at: "2026-04-26T15:00:00Z",
          wave_height: "2.1 ft",
          wave_period: "8s",
          wave_direction: "W",
          swell_1_height: "2.1 ft",
          swell_1_period: "8s",
          swell_1_direction: "270",
          wind_speed: "0 mph",
          wind_direction_deg: 225,
          tide_height: "2.8",
          tide_status: "Falling",
        },
        {
          forecast_at: "2026-04-26T18:00:00Z",
          wave_height: "2.1 ft",
          wave_period: "8s",
          wave_direction: "W",
          swell_1_height: "2.1 ft",
          swell_1_period: "8s",
          swell_1_direction: "270",
          wind_speed: "0 mph",
          wind_direction_deg: 225,
          tide_height: "2.8",
          tide_status: "Falling",
        },
      );

      const res = await GET(makeRequest());
      expect(res.status).toBe(200);

      expect(store.queueRefreshUpdates).toHaveLength(1);
      expect(store.queueRefreshUpdates[0]).toMatchObject({
        id: QUEUE_1,
        values: {
          // 12Z and the interpolated 13Z are before sunrise (~13:10Z); the window now starts at 14Z.
          window_start: "2026-04-26T14:00:00.000Z",
          window_end: "2026-04-26T19:00:00.000Z",
          // Every hour has the same swell, wind and tide, and each is rated on the tide it matched on,
          // so all five rate the same and the first one stands.
          best_hour: "2026-04-26T14:00:00.000Z",
          conditions_snapshot: expect.objectContaining({ wave_height: 2.1 }),
        },
      });
      expect(store.queueRefreshUpdates[0].values.best_score).toEqual(
        expect.any(Number),
      );
      expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
      expect(store.deliveryInserts[0].payload).toMatchObject({
        match_count: 1,
        beaches: ["Mission Beach"],
        matches: [
          expect.objectContaining({
            rule_id: RULE_1,
            beach_id: BEACH_1,
            window_start: "2026-04-26T14:00:00.000Z",
            best_hour: "2026-04-26T14:00:00.000Z",
            wave_label: "2-3ft",
            snapshot_summary: "wave summary",
          }),
        ],
      });
      expect(mockLogDelivery).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          meta: expect.objectContaining({
            matches: [
              expect.objectContaining({
                wave_label: "2-3ft",
                snapshot_summary: "wave summary",
              }),
            ],
          }),
        }),
      );
    } finally {
      jest.useRealTimers();
      delete process.env.ALERT_HOURLY_WINDOWS_ENABLED;
      delete process.env.ALERT_HOURLY_WINDOWS_USER_ALLOWLIST;
    }
  });
});

describe("condition-alert-deliver — watched-call queue", () => {
  it("enqueues a bounded watched update through the notification worker", async () => {
    seedWatchedQueueRow();
    seedProfile();

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    expect(mockEnqueueNotification).toHaveBeenCalledWith(expect.objectContaining({
      type: "watched_call_update",
      recipientUserId: USER_A,
      dedupeKey: "watched-call.v1:call_changed:rule-1",
      payload: expect.objectContaining({
        category: "call_changed",
        alert_rule_id: RULE_1,
        queue_items: [{ queue_id: QUEUE_1, rule_id: RULE_1 }],
      }),
    }));
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  it("uses the category cooldown before enqueue", async () => {
    seedWatchedQueueRow("call_changed");
    seedProfile();
    store.seededAttempts.push({
      queue_id: "prior", rule_id: RULE_1, user_id: USER_A, channel: "push",
      status: "sent", attempted_at: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
      skip_reason: "watched_call:call_changed:sent",
    });

    await GET(makeRequest());
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      queue_id: QUEUE_1,
      status: "skipped_cooldown",
    }));
  });

  it("honors the watched rule weekly cap", async () => {
    seedWatchedQueueRow("call_changed");
    seedProfile();
    for (let index = 1; index <= 3; index++) {
      store.seededAttempts.push({
        queue_id: `prior-${index}`, rule_id: RULE_1, user_id: USER_A, channel: "push",
        status: "sent", attempted_at: new Date(Date.now() - index * 24 * 60 * 60 * 1000).toISOString(),
      });
    }

    await GET(makeRequest());
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      queue_id: QUEUE_1,
      status: "skipped_user_cap",
    }));
  });

  it("honors the disabled push channel", async () => {
    seedWatchedQueueRow();
    seedProfile({ notif_push_enabled: false });

    await GET(makeRequest());
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      queue_id: QUEUE_1,
      status: "skipped_channel_disabled",
    }));
  });

  it("consumes a duplicate but leaves an internal enqueue failure retryable", async () => {
    seedWatchedQueueRow();
    seedProfile();
    mockEnqueueNotification.mockResolvedValueOnce({ enqueued: false, reason: "duplicate" });
    await GET(makeRequest());
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      status: "skipped_dedup_collision",
    }));

    store.alertQueueRows = [];
    store.attemptInserts = [];
    store.queueUpdates = [];
    seedWatchedQueueRow();
    mockEnqueueNotification.mockResolvedValueOnce({ enqueued: false, reason: "internal_error" });
    expect((await GET(makeRequest())).status).toBe(503);
    expectConsoleWarnings([/degraded queue consumption/]);
    expect(store.queueUpdates).toEqual([]);
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      status: "failed_internal",
    }));
  });
});

describe("condition-alert-deliver — throttle (cooldown + weekly cap)", () => {
  it("fails closed when the recent sent-attempt history query fails", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    store.recentAttemptsError = new Error("attempt history failed");
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: true,
        notify_push: false,
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    const consoleErrorSpy = jest
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const res = await GET(makeRequest());
    consoleErrorSpy.mockRestore();

    expect(res.status).toBe(500);
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(store.attemptInserts).toHaveLength(0);
    expect(store.queueUpdates).toHaveLength(0);
  });

  it("rule cooldown: prior sent attempt 12h ago records skipped_cooldown and skips provider", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: true,
        notify_push: false,
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    // Prior 'sent' attempt 12h ago for the same rule — within the 24h cooldown window.
    store.seededAttempts.push({
      queue_id: "00000000-0000-0000-0000-0000000000ff",
      rule_id: RULE_1,
      user_id: USER_A,
      channel: "email",
      status: "sent",
      attempted_at: new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString(),
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(store.deliveryInserts).toHaveLength(0);

    expect(store.attemptInserts).toHaveLength(1);
    expect(store.attemptInserts[0]).toMatchObject({
      queue_id: QUEUE_1,
      rule_id: RULE_1,
      user_id: USER_A,
      channel: "email",
      status: "skipped_cooldown",
    });

    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  it("weekly cap: 10 prior sent attempts in last 7d records skipped_user_cap and skips provider", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: true,
        notify_push: false,
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    // 10 prior 'sent' attempts for USER_A spread across days 1..6 ago.
    // Different rule_ids so cooldown doesn't trip first; weekly cap is per-user.
    for (let i = 0; i < 10; i++) {
      const dayOffset = (i % 6) + 1; // days 1..6
      const hourJitter = i; // unique timestamps
      store.seededAttempts.push({
        queue_id: `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`,
        rule_id:
          `00000000-0000-0000-0000-${String(i).padStart(8, "0")}cap`.slice(
            0,
            36,
          ),
        user_id: USER_A,
        channel: "email",
        status: "sent",
        attempted_at: new Date(
          Date.now() -
            dayOffset * 24 * 60 * 60 * 1000 -
            hourJitter * 60 * 60 * 1000,
        ).toISOString(),
      });
    }

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(store.deliveryInserts).toHaveLength(0);

    expect(store.attemptInserts).toHaveLength(1);
    expect(store.attemptInserts[0]).toMatchObject({
      queue_id: QUEUE_1,
      rule_id: RULE_1,
      user_id: USER_A,
      channel: "email",
      status: "skipped_user_cap",
    });

    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  it("user-set rule max_frequency_per_week caps that rule before provider send", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
    seedQueueRow({
      alert_rules: {
        name: "Low noise rule",
        notify_email: true,
        notify_push: false,
        conditions: {
          swell_height_min: 1,
          max_frequency_per_week: 2,
        },
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    for (let i = 0; i < 2; i++) {
      store.seededAttempts.push({
        queue_id: `00000000-0000-0000-0000-0000000001${i}`,
        rule_id: RULE_1,
        user_id: USER_A,
        channel: "email",
        status: "sent",
        attempted_at: new Date(
          Date.now() - (i + 2) * 24 * 60 * 60 * 1000,
        ).toISOString(),
      });
    }

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(store.deliveryInserts).toHaveLength(0);
    expect(store.attemptInserts).toEqual([
      expect.objectContaining({
        queue_id: QUEUE_1,
        rule_id: RULE_1,
        user_id: USER_A,
        channel: "email",
        status: "skipped_user_cap",
        skip_reason: expect.stringContaining("cap is 2"),
      }),
    ]);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });
});

describe("condition-alert-deliver — email quiet-hours guard", () => {
  // Current local hour in the recipient's timezone (profile.timezone unset ⇒
  // DEFAULT_TIMEZONE = America/Los_Angeles, matching the push worker). Build
  // override windows relative to it so the test is deterministic at any clock.
  function ptHourNow(): number {
    const h = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      hour: "numeric",
      hour12: false,
    }).format(new Date());
    const n = parseInt(h, 10);
    return n === 24 ? 0 : n;
  }

  it("shadow mode consumes a quiet-hours row without degrading the run", async () => {
    delete process.env.FORECAST_ALERT_DELIVERY_ENABLED;
    const start = ptHourNow();
    const end = (start + 1) % 24;
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        preset_type: "mellow_session",
        notify_email: true,
        notify_push: false,
        conditions: { quiet_hours_start: start, quiet_hours_end: end },
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      status: "ok",
      queueMarked: 1,
      queue_marked_by_reason: { shadow_withheld: 1 },
    });
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
    expect(store.queueRefreshUpdates).toContainEqual({
      id: QUEUE_1,
      values: {
        delivery_shadow_outcome: expect.objectContaining({
          preset_type: "mellow_session",
          would_use_channels: [],
        }),
      },
    });
    expectQueueReasonTotals(body);
  });

  it("recipient inside quiet hours: email deferred, NOT sent/deduped/marked-sent", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";

    // A 1-hour quiet window that contains the current local hour.
    const start = ptHourNow();
    const end = (start + 1) % 24;
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: true,
        notify_push: false,
        conditions: { quiet_hours_start: start, quiet_hours_end: end },
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const body = await res.json();

    // Deferred: provider not called, no dedup row, no log, no attempt row.
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(store.deliveryInserts).toHaveLength(0);
    expect(mockLogDelivery).not.toHaveBeenCalled();
    expect(store.attemptInserts).toHaveLength(0);

    // Counter incremented; emailSent untouched.
    expect(body.emailQuietHoursSkipped).toBe(1);
    expect(body.emailSent).toBe(0);

    // CRITICAL: the queue row is left due+unsent so the next hourly run retries.
    expect(store.queueUpdates).toEqual([]);
  });

  it.each([false, true])("retains contact-gate quiet holds (push enabled: %s), then sends on the next due run", async (notifyPush) => {
    seedQueueRow({
      alert_rules: { name: "Test rule", notify_email: true, notify_push: notifyPush },
    });
    seedProfile();
    mockEmailsSend.mockResolvedValueOnce({
      data: null,
      error: { message: "Contact held: quiet_hours" },
      deferred: "quiet_hours",
    });

    const held = await (await GET(makeRequest())).json();
    expect(held).toMatchObject({ emailQuietHoursSkipped: 1, emailSent: 0, errors: 0 });
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(store.queueUpdates).toEqual([]);
    expect(store.deliveryInserts.filter(row => row.channel === "email")).toEqual([]);
    expect(store.attemptInserts.filter(row => row.channel === "email")).toEqual([]);
    expect(mockLogDelivery).not.toHaveBeenCalled();

    jest.setSystemTime(new Date("2026-04-26T18:00:00Z"));
    const retried = await (await GET(makeRequest())).json();
    expect(retried).toMatchObject({ emailQuietHoursSkipped: 0, emailSent: 1, errors: 0 });
    expect(store.attemptInserts.filter(row => row.channel === "email")).toEqual([
      expect.objectContaining({ queue_id: QUEUE_1, status: "sent" }),
    ]);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  it("explicitly expires a held window before retrying, even without fresh forecasts", async () => {
    seedQueueRow({
      window_end: "2026-04-26T18:00:00Z",
      alert_rules: { name: "Test rule", notify_email: true, notify_push: false },
    });
    seedProfile();
    mockEmailsSend.mockResolvedValueOnce({
      data: null,
      error: { message: "Contact held: quiet_hours" },
      deferred: "quiet_hours",
    });
    await GET(makeRequest());
    expect(store.queueUpdates).toEqual([]);

    jest.setSystemTime(new Date("2026-04-26T18:00:00Z"));
    const expired = await (await GET(makeRequest())).json();
    expect(expired).toMatchObject({ skippedStale: 1, emailSent: 0 });
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(store.attemptInserts).toEqual([
      expect.objectContaining({
        queue_id: QUEUE_1, channel: "email", status: "skipped_stale_forecast",
        skip_reason: expect.stringMatching(/^window_ended_unrevalidated:window_end=2026-04-26T18:00:00Z/),
      }),
    ]);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  it("recipient inside DEFAULT_QUIET (no per-rule override) defers", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";

    // Pin the clock to 06:00 UTC = 23:00 PT (previous day) — inside the default
    // 22→04 window. profile.timezone is unset ⇒ DEFAULT_TIMEZONE (PT), matching
    // the push worker.
    jest.useFakeTimers().setSystemTime(new Date("2026-04-26T06:00:00Z"));
    try {
      seedQueueRow({
        send_at: "2026-04-26T05:00:00Z",
        alert_rules: {
          name: "Test rule",
          notify_email: true,
          notify_push: false,
        },
      });
      seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

      const res = await GET(makeRequest());
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(mockEmailsSend).not.toHaveBeenCalled();
      expect(body.emailQuietHoursSkipped).toBe(1);
      expect(store.queueUpdates).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("recipient outside DEFAULT_QUIET (no per-rule override) sends", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";

    // 17:00 UTC = 10:00 PT — well outside the default 22→04 window.
    jest.useFakeTimers().setSystemTime(new Date("2026-04-26T17:00:00Z"));
    try {
      seedQueueRow({
        send_at: "2026-04-26T05:00:00Z",
        alert_rules: {
          name: "Test rule",
          notify_email: true,
          notify_push: false,
        },
      });
      seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

      const res = await GET(makeRequest());
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(mockEmailsSend).toHaveBeenCalledTimes(1);
      expect(body.emailQuietHoursSkipped).toBe(0);
      expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("recipient outside quiet hours: email sends, deduped, marked sent", async () => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";

    // A 1-hour quiet window that does NOT contain the current local hour.
    const now = ptHourNow();
    const start = (now + 2) % 24;
    const end = (now + 3) % 24;
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: true,
        notify_push: false,
        conditions: { quiet_hours_start: start, quiet_hours_end: end },
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(store.deliveryInserts).toHaveLength(1);
    expect(body.emailQuietHoursSkipped).toBe(0);
    expect(body.emailSent).toBe(1);
    expect(store.attemptInserts).toEqual([
      expect.objectContaining({ channel: "email", status: "sent" }),
    ]);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  it("a quiet-hours deferral does not write a 'sent' attempt, so cooldown stays clear for the retry", async () => {
    // Verifies the retry-safety invariant directly: after a deferral there are
    // zero status='sent' rows for the rule, so the next run's cooldownDecision
    // sees no history and the real send proceeds.
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";

    const start = ptHourNow();
    const end = (start + 1) % 24;
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: true,
        notify_push: false,
        conditions: { quiet_hours_start: start, quiet_hours_end: end },
      },
    });
    seedProfile({ notif_email_enabled: true, notif_push_enabled: false });

    await GET(makeRequest());

    const sentForRule = store.attemptInserts.filter(
      (a) => a.rule_id === RULE_1 && a.status === "sent",
    );
    expect(sentForRule).toHaveLength(0);
  });
});

describe("condition-alert-deliver — orphaned queue rows", () => {
  it("marks rows sent and records failed_internal when the queued user has no profile", async () => {
    seedQueueRow({
      alert_rules: { name: "Test rule", notify_email: true, notify_push: true },
    });

    const consoleWarnSpy = jest
      .spyOn(console, "warn")
      .mockImplementation(() => {});
    const res = await GET(makeRequest());
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      expect.stringContaining("No profile found for user"),
    );
    consoleWarnSpy.mockRestore();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.queue_marked_by_reason.orphaned_profile).toBe(1);
    expectQueueReasonTotals(body);

    expect(mockEmailsSend).not.toHaveBeenCalled();

    expect(store.attemptInserts).toHaveLength(2);
    expect(store.attemptInserts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          queue_id: QUEUE_1,
          user_id: USER_A,
          rule_id: RULE_1,
          channel: "email",
          status: "failed_internal",
        }),
        expect.objectContaining({
          queue_id: QUEUE_1,
          user_id: USER_A,
          rule_id: RULE_1,
          channel: "push",
          status: "failed_internal",
        }),
      ]),
    );
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });
});

describe("condition-alert-deliver — push branch enqueues via notifications pipeline (Phase 3d)", () => {
  it("enqueues a forecast_alert notification event instead of sending push directly", async () => {
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: false,
        notify_push: true,
        conditions: { quiet_hours_start: 23, quiet_hours_end: 6 },
      },
    });
    seedProfile({ notif_email_enabled: false, notif_push_enabled: true });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);

    const call = mockEnqueueNotification.mock.calls[0][0];
    expect(call).toMatchObject({
      type: "forecast_alert",
      recipientUserId: USER_A,
      entityType: "beach",
      entityId: BEACH_1,
      dedupeKey: `forecast_alert:${USER_A}:${BEACH_1}:2026-04-26`,
    });
    expect(call.payload).toMatchObject({
      alert_date: "2026-04-26",
      title: expect.any(String),
      body: expect.any(String),
      beach_id: BEACH_1,
      forecast_at: "2026-04-26T14:00:00Z",
      quiet_hours_start: 23,
      quiet_hours_end: 6,
      policy_context: {
        kind: "positive_session_recommendation",
        beach_id: BEACH_1,
        starts_at: "2026-04-26T13:00:00Z",
        ends_at: "2026-04-26T20:00:00Z",
      },
      // Queue-item provenance for the worker's onChannelOutcome hook to fan
      // back into alert_delivery_attempts after actual delivery (review fix
      // for cooldown burning on terminal-skipped pushes).
      queue_items: [{ queue_id: QUEUE_1, rule_id: RULE_1 }],
    });

    expect(store.deliveryInserts).toHaveLength(1);
    expect(store.deliveryInserts[0]).toMatchObject({
      user_id: USER_A,
      beach_id: BEACH_1,
      alert_date: "2026-04-26",
      channel: "push",
    });
    expect((store.deliveryInserts[0].payload as any).method).toBe(
      "enqueued_via_pipeline",
    );

    // The cron no longer pre-writes status='sent' rows to alert_delivery_attempts
    // on enqueue success — that's the job of the forecast_alert
    // onChannelOutcome hook in registry.ts after the worker reaches a terminal
    // status. So no push-channel attempt row should exist at this point.
    const pushAttempt = store.attemptInserts.find((a) => a.channel === "push");
    expect(pushAttempt).toBeUndefined();
  });

  it("uses the canonical eligible selection for distinct push provenance", async () => {
    seedQueueRow({
      id: "00000000-0000-0000-0000-0000000000d1",
      rule_id: "00000000-0000-0000-0000-0000000000e1",
      best_score: 0.95,
      window_start: "2026-04-26T13:00:00Z",
      window_end: "2026-04-26T15:00:00Z",
      best_hour: "2026-04-26T14:00:00Z",
      alert_rules: {
        name: "Score-first",
        notify_email: false,
        notify_push: true,
      },
      conditions_snapshot: { wave_height: 8 },
      beaches: {
        name: "Expert Point",
        timezone: "America/Los_Angeles",
        skill_level: "expert",
      },
    });
    seedQueueRow({
      id: "00000000-0000-0000-0000-0000000000d2",
      rule_id: "00000000-0000-0000-0000-0000000000e2",
      best_score: 0.7,
      beach_id: BEACH_2,
      window_start: "2026-04-26T16:00:00Z",
      window_end: "2026-04-26T18:00:00Z",
      best_hour: "2026-04-26T17:00:00Z",
      alert_rules: {
        name: "Personal-first",
        notify_email: false,
        notify_push: true,
      },
      conditions_snapshot: {
        wave_height: 2,
        forecast_id: "enhanced-forecast-mellow-cove-17z",
      },
      beaches: {
        name: "Mellow Cove",
        timezone: "America/Los_Angeles",
        skill_level: "beginner",
      },
    });
    seedProfile({ notif_email_enabled: false, notif_push_enabled: true });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    const call = mockEnqueueNotification.mock.calls
      .map(([event]) => event)
      .find((event) => event.entityId === BEACH_2);
    expect(call).toEqual(expect.objectContaining({ entityId: BEACH_2 }));
    if (!call) throw new Error("Expected the Mellow Cove notification event");
    const payload = call.payload;
    const selectedCandidateId =
      "alert:00000000-0000-0000-0000-0000000000e2:" +
      `${BEACH_2}:2026-04-26T16:00:00Z`;
    expect(payload.session_decision.selection.candidateId).toBe(
      selectedCandidateId,
    );
    expect(payload.session_decision.selection.forecastRef).toEqual({
      forecastId: "enhanced-forecast-mellow-cove-17z",
      beachId: BEACH_2,
      forecastAt: "2026-04-26T17:00:00Z",
    });
    expect(payload.title).toContain("Mellow Cove");
    expect(payload.body).toContain("Mellow Cove 9 AM-11 AM");
    expect(payload.beach_id).toBe(BEACH_2);
    expect(payload.forecast_at).toBe("2026-04-26T17:00:00Z");
    expect(payload.matches[0]).toMatchObject({
      beach_id: BEACH_2,
      best_hour: "2026-04-26T17:00:00Z",
    });
    expect(payload.policy_context).toEqual({
      kind: "positive_session_recommendation",
      beach_id: BEACH_2,
      starts_at: "2026-04-26T16:00:00Z",
      ends_at: "2026-04-26T18:00:00Z",
    });
    expect(call.entityId).toBe(BEACH_2);
  });

  it("uses a stable synthetic forecast identity for queued compatibility rows", async () => {
    seedQueueRow({
      conditions_snapshot: { wave_height: 3 },
      alert_rules: {
        name: "Missing forecast identity",
        preset_type: "mellow_session",
        notify_email: false,
        notify_push: true,
      },
    });
    seedProfile({ notif_email_enabled: false, notif_push_enabled: true });

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          session_decision: expect.objectContaining({
            selection: expect.objectContaining({
              forecastRef: expect.objectContaining({
                forecastId: `alert:${RULE_1}:${BEACH_1}:2026-04-26T13:00:00Z`,
              }),
            }),
          }),
        }),
      }),
    );
    expect(store.deliveryInserts).toHaveLength(1);
    expect(store.attemptInserts).toEqual([]);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
    expect(body).toMatchObject({
      pushSent: 1,
      queueMarked: 1,
      queue_marked_by_reason: {
        canonical_safety_rejected: 0,
        delivered: 1,
      },
    });
    expectQueueReasonTotals(body);
  });

  it("counts push delivery-row insert failure after enqueue without pre-writing a sent attempt", async () => {
    store.deliveryInsertError = new Error("dedupe insert failed");
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: false,
        notify_push: true,
      },
    });
    seedProfile({ notif_email_enabled: false, notif_push_enabled: true });

    const consoleErrorSpy = jest
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const res = await GET(makeRequest());
    consoleErrorSpy.mockRestore();
    expect(res.status).toBe(503);
    const body = await res.json();

    expect(body.errors).toBe(1);
    expect(body.pushSent).toBe(1);
    expectConsoleWarnings([/degraded queue consumption/]);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(store.deliveryInserts).toHaveLength(1);
    expect(
      store.attemptInserts.find((a) => a.channel === "push"),
    ).toBeUndefined();
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
  });

  describe("push accepted by the queue, alert_deliveries insert failed", () => {
    beforeEach(() => {
      store.deliveryInsertError = new Error("dedupe insert failed");
      seedQueueRow({
        alert_rules: { name: "Test rule", notify_email: false, notify_push: true },
      });
      seedProfile({ notif_email_enabled: false });
    });

    it("counts and logs the push and reports the insert error", async () => {
      const res = await GET(makeRequest());
      const body = await res.json();

      expect(res.status).toBe(503);
      expect(body).toMatchObject({ status: "degraded", pushSent: 1, errors: 1, queueMarked: 1 });
      expect(body.queue_marked_by_reason.delivered).toBe(1);
      expect(consoleLogSpy).toHaveBeenCalledWith(
        expect.stringContaining(`Push enqueued for user ${USER_A} (event evt-mock)`),
      );
      expectConsoleErrors([/alert_deliveries insert failed.*dedupe insert failed/]);
      expectConsoleWarnings([/degraded queue consumption/]);
    });

    it("does not enqueue again after the worker sent it when the queue row also stays unsent", async () => {
      store.queueConsumeError = { message: "queue update failed" };
      await GET(makeRequest());
      // The notifications worker writes this row once the push is delivered.
      store.seededAttempts.push({
        queue_id: QUEUE_1, rule_id: RULE_1, user_id: USER_A, channel: "push",
        status: "sent", skip_reason: "sent", attempted_at: new Date().toISOString(),
      });
      store.queueConsumeError = null;
      jest.setSystemTime(new Date("2026-04-26T18:00:00Z"));

      const body = await (await GET(makeRequest())).json();

      expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
      expect(body).toMatchObject({ pushSent: 0, errors: 0 });
      expect(body.queue_marked_by_reason.cooldown).toBe(1);
      expectConsoleErrors([
        /alert_deliveries insert failed/,
        /Failed to mark queue items consumed/,
      ]);
      expectConsoleWarnings([/degraded queue consumption/]);
    });

    it.each(["internal_error", "invalid_payload", "duplicate"])(
      "does not count a push that the enqueue refuses: %s",
      async (reason) => {
        mockEnqueueNotification.mockResolvedValue({ enqueued: false, reason });

        const body = await (await GET(makeRequest())).json();

        expect(body.pushSent).toBe(0);
        expect(store.deliveryInserts).toEqual([]);
        expect(consoleLogSpy).not.toHaveBeenCalledWith(expect.stringContaining("Push enqueued"));
        if (reason === "duplicate") return;
        expectConsoleErrors([/enqueue failed for user/]);
        expectConsoleWarnings([/degraded queue consumption/]);
      },
    );
  });

  it("records skipped_dedup_collision when enqueue returns duplicate", async () => {
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: false,
        notify_push: true,
      },
    });
    seedProfile({ notif_email_enabled: false, notif_push_enabled: true });
    mockEnqueueNotification.mockResolvedValueOnce({
      enqueued: false,
      reason: "duplicate",
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(store.deliveryInserts).toHaveLength(0);

    const pushAttempt = store.attemptInserts.find((a) => a.channel === "push");
    expect(pushAttempt?.status).toBe("skipped_dedup_collision");
  });

  it("records failed_internal when enqueue returns internal_error", async () => {
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: false,
        notify_push: true,
      },
    });
    seedProfile({ notif_email_enabled: false, notif_push_enabled: true });
    mockEnqueueNotification.mockResolvedValueOnce({
      enqueued: false,
      reason: "internal_error",
    });

    const consoleErrorSpy = jest
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const res = await GET(makeRequest());
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining("enqueue failed for user"),
      expect.objectContaining({ reason: "internal_error" }),
    );
    consoleErrorSpy.mockRestore();
    expect(res.status).toBe(503);

    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(store.deliveryInserts).toHaveLength(0);

    const pushAttempt = store.attemptInserts.find((a) => a.channel === "push");
    expect(pushAttempt?.status).toBe("failed_internal");
    expect(pushAttempt?.skip_reason).toContain("internal_error");
    expectConsoleWarnings([/degraded queue consumption/]);
  });

  it("does NOT enqueue when notif_push_enabled=false", async () => {
    seedQueueRow({
      alert_rules: {
        name: "Test rule",
        notify_email: false,
        notify_push: true,
      },
    });
    seedProfile({ notif_email_enabled: false, notif_push_enabled: false });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    const pushAttempt = store.attemptInserts.find((a) => a.channel === "push");
    expect(pushAttempt?.status).toBe("skipped_channel_disabled");
  });
});

describe("condition-alert-deliver — skill-aware go checks (SKILL_AWARE_GO_CHECKS)", () => {
  const OTHER_USER = "00000000-0000-0000-0000-0000000000ff";

  beforeEach(() => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
  });

  afterEach(() => {
    delete process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
    delete process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;
  });

  function flagOnFor(userId: string): void {
    process.env.SKILL_AWARE_GO_CHECKS_ENABLED = "true";
    process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = userId;
  }

  // 3 ft at score 0.8 is a "go" well under the beginner wave cap, so only the
  // beach-skill check can veto it.
  function seedGoAlert(args: { beachSkill: string; experienceLevel: string | null }): void {
    seedQueueRow({
      best_score: 0.8,
      conditions_snapshot: { wave_height: 3, forecast_id: "enhanced-forecast-queued" },
      beaches: {
        name: "Test Beach",
        timezone: "America/Los_Angeles",
        skill_level: args.beachSkill,
      },
    });
    seedProfile({ experience_level: args.experienceLevel });
  }

  function holdSkills(): unknown[] {
    return mockResolveNotificationMajorEventHold.mock.calls.map(
      ([input]) => (input as { profileExperience: unknown }).profileExperience,
    );
  }

  function expectSent(): void {
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(
      mockEnqueueNotification.mock.calls[0][0].payload.session_decision.verdict,
    ).toBe("go");
  }

  it.each(["advanced", "intermediate"])(
    "withholds a flagged no-skill user's alert at a %s beach",
    async (beachSkill) => {
      flagOnFor(USER_A);
      seedGoAlert({ beachSkill, experienceLevel: null });

      const res = await GET(makeRequest());

      expect(res.status).toBe(200);
      expect(mockEmailsSend).not.toHaveBeenCalled();
      expect(mockEnqueueNotification).not.toHaveBeenCalled();
      for (const channel of ["email", "push"]) {
        expect(store.attemptInserts).toContainEqual(expect.objectContaining({
          queue_id: QUEUE_1,
          channel,
          status: "skipped_disabled",
          skip_reason: "canonical_decision:verdict_no",
        }));
      }
      expect(holdSkills()).toEqual(["beginner"]);
    },
  );

  it("records the beach-skill reason for a flagged no-skill user in shadow mode", async () => {
    process.env.FORECAST_ALERT_DELIVERY_ENABLED = "false";
    flagOnFor(USER_A);
    seedGoAlert({ beachSkill: "advanced", experienceLevel: null });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(store.queueRefreshUpdates).toContainEqual({
      id: QUEUE_1,
      values: {
        delivery_shadow_outcome: expect.objectContaining({
          verdict: "no",
          reason_code: "beach_skill_exceeds_user",
        }),
      },
    });
  });

  it.each(["beginner", "beginner-intermediate"])(
    "still sends a flagged no-skill user's alert at a %s beach",
    async (beachSkill) => {
      flagOnFor(USER_A);
      seedGoAlert({ beachSkill, experienceLevel: null });

      const res = await GET(makeRequest());

      expect(res.status).toBe(200);
      expectSent();
      expect(
        mockEnqueueNotification.mock.calls[0][0].payload.session_decision
          .skillEligibility.skill,
      ).toBe("beginner");
      expect(holdSkills()).toEqual(["beginner"]);
    },
  );

  it.each([
    { name: "the flag is off", enable: false, allowlist: "" },
    { name: "the user is not allowlisted", enable: true, allowlist: OTHER_USER },
  ])("sends a no-skill user's alert at an advanced beach when $name", async ({ enable, allowlist }) => {
    if (enable) flagOnFor(allowlist);
    seedGoAlert({ beachSkill: "advanced", experienceLevel: null });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expectSent();
    expect(
      mockEnqueueNotification.mock.calls[0][0].payload.session_decision
        .skillEligibility.skill,
    ).toBe("unknown");
    expect(holdSkills()).toEqual([null]);
  });

  it.each([
    { experienceLevel: "advanced", beachSkill: "advanced", sends: true },
    { experienceLevel: "intermediate", beachSkill: "advanced", sends: false },
  ])(
    "keeps a known $experienceLevel skill unchanged at an $beachSkill beach with the flag on",
    async ({ experienceLevel, beachSkill, sends }) => {
      flagOnFor(USER_A);
      seedGoAlert({ beachSkill, experienceLevel });

      const res = await GET(makeRequest());

      expect(res.status).toBe(200);
      expect(mockEmailsSend).toHaveBeenCalledTimes(sends ? 1 : 0);
      expect(mockEnqueueNotification).toHaveBeenCalledTimes(sends ? 1 : 0);
      expect(holdSkills()).toEqual([experienceLevel]);
    },
  );

  it("keeps the copy and audience fields of a defaulted user equal to flag off", async () => {
    async function capture(): Promise<Record<string, unknown>> {
      seedGoAlert({ beachSkill: "beginner", experienceLevel: null });
      const res = await GET(makeRequest());
      expect(res.status).toBe(200);
      expectSent();
      const email = mockEmailsSend.mock.calls[0][0];
      const { messageInstanceId: _id, ...emailProps } =
        mockConsolidatedAlertEmail.mock.calls[0][0];
      const push = mockEnqueueNotification.mock.calls[0][0].payload;
      return {
        subject: email.subject,
        emailProps,
        title: push.title,
        body: push.body,
        matches: push.matches,
        rendered_matches: push.rendered_matches,
        policy_context: push.policy_context,
      };
    }

    const flagOff = await capture();

    store.alertQueueRows = [];
    store.profileRows = [];
    store.attemptInserts = [];
    store.deliveryInserts = [];
    store.existingDeliveries = [];
    store.seededAttempts = [];
    store.queueUpdates = [];
    store.queueRefreshUpdates = [];
    mockEmailsSend.mockClear();
    mockEnqueueNotification.mockClear();
    mockConsolidatedAlertEmail.mockClear();
    flagOnFor(USER_A);
    const flagOn = await capture();

    expect(flagOn).toEqual(flagOff);
    expect(JSON.stringify(flagOn)).not.toMatch(/your level/i);
  });

  it("sends a defaulted user's safe beach and rejects the vetoed beach push in one run", async () => {
    flagOnFor(USER_A);
    const advancedQueueId = QUEUE_1;
    const beginnerQueueId = "00000000-0000-0000-0000-0000000000c2";
    seedQueueRow({
      best_score: 0.8,
      conditions_snapshot: { wave_height: 3, forecast_id: "enhanced-forecast-advanced" },
      beaches: { name: "Advanced Reef", timezone: "America/Los_Angeles", skill_level: "advanced" },
    });
    seedQueueRow({
      id: beginnerQueueId,
      rule_id: "00000000-0000-0000-0000-0000000000a2",
      beach_id: BEACH_2,
      window_start: "2026-04-26T15:00:00Z",
      window_end: "2026-04-26T18:00:00Z",
      best_hour: "2026-04-26T16:00:00Z",
      best_score: 0.8,
      conditions_snapshot: { wave_height: 3, forecast_id: "enhanced-forecast-beginner" },
      beaches: { name: "Mellow Cove", timezone: "America/Los_Angeles", skill_level: "beginner" },
    });
    seedProfile({ experience_level: null });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      queue_id: beginnerQueueId, channel: "email", status: "sent",
    }));
    expect(mockConsolidatedAlertEmail.mock.calls.map(([props]) =>
      props.matches.map((match: { beach_name: string }) => match.beach_name),
    )).toContainEqual(["Mellow Cove"]);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification.mock.calls[0][0]).toMatchObject({
      entityId: BEACH_2,
      payload: { session_decision: { verdict: "go", skillEligibility: { skill: "beginner" } } },
    });
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      queue_id: advancedQueueId,
      channel: "push",
      status: "skipped_disabled",
      skip_reason: "canonical_decision:beach_skill_exceeds_user",
    }));
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      queue_id: advancedQueueId,
      channel: "email",
      status: "skipped_disabled",
      skip_reason: "canonical_decision:beach_skill_exceeds_user",
    }));
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
  });
});

describe("condition-alert-deliver — email follows the payload's canonical selection", () => {
  const VETOED_QUEUE_ID = QUEUE_1;
  const SAFE_QUEUE_ID = "00000000-0000-0000-0000-0000000000c2";

  beforeEach(() => {
    process.env.ALERTS_DELIVERY_USER_ALLOWLIST = "";
  });

  // Two go alerts in one run: the user-level decision selects the safe beach,
  // so step 4 consumes nothing and each beach reaches its own payload.
  function seedTwoBeaches(args: {
    experienceLevel: string | null;
    vetoedBeachSkill?: string;
    vetoedWaveHeight?: number;
  }): void {
    seedQueueRow({
      best_score: 0.8,
      conditions_snapshot: {
        wave_height: args.vetoedWaveHeight ?? 3,
        forecast_id: "enhanced-forecast-vetoed",
      },
      beaches: {
        name: "Advanced Reef",
        timezone: "America/Los_Angeles",
        skill_level: args.vetoedBeachSkill ?? "advanced",
      },
    });
    seedQueueRow({
      id: SAFE_QUEUE_ID,
      rule_id: "00000000-0000-0000-0000-0000000000a2",
      beach_id: BEACH_2,
      window_start: "2026-04-26T15:00:00Z",
      window_end: "2026-04-26T18:00:00Z",
      best_hour: "2026-04-26T16:00:00Z",
      best_score: 0.8,
      conditions_snapshot: { wave_height: 3, forecast_id: "enhanced-forecast-safe" },
      beaches: { name: "Mellow Cove", timezone: "America/Los_Angeles", skill_level: "beginner" },
    });
    seedProfile({ experience_level: args.experienceLevel });
  }

  function emailedBeaches(): string[][] {
    return mockConsolidatedAlertEmail.mock.calls.map(([props]) =>
      props.matches.map((match: { beach_name: string }) => match.beach_name),
    );
  }

  function expectEmailRejected(reason: string): void {
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      queue_id: VETOED_QUEUE_ID,
      channel: "email",
      status: "skipped_disabled",
      skip_reason: `canonical_decision:${reason}`,
    }));
    expect(store.attemptInserts).not.toContainEqual(expect.objectContaining({
      queue_id: VETOED_QUEUE_ID,
      channel: "email",
      status: "sent",
    }));
  }

  it("does not email a beginner the advanced beach while the beginner beach still sends", async () => {
    seedTwoBeaches({ experienceLevel: "beginner" });

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expectEmailRejected("beach_skill_exceeds_user");
    expect(emailedBeaches()).toEqual([["Mellow Cove"]]);
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      queue_id: SAFE_QUEUE_ID, channel: "email", status: "sent",
    }));
    expect(store.deliveryInserts).not.toContainEqual(expect.objectContaining({
      beach_id: BEACH_1, channel: "email",
    }));
    // Pushes as before: the safe beach is enqueued, the vetoed beach is rejected.
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification.mock.calls[0][0].entityId).toBe(BEACH_2);
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      queue_id: VETOED_QUEUE_ID,
      channel: "push",
      status: "skipped_disabled",
      skip_reason: "canonical_decision:beach_skill_exceeds_user",
    }));
    // Both rows are consumed, so the vetoed row does not retry every run.
    expect(store.queueUpdates).toEqual(expect.arrayContaining([
      { ids: [VETOED_QUEUE_ID], sent: true },
      { ids: [SAFE_QUEUE_ID], sent: true },
    ]));
    expect(body.queue_marked_by_reason).toMatchObject({
      canonical_safety_rejected: 1,
      delivered: 1,
    });
    expectQueueReasonTotals(body);
  });

  it("still emails both beaches to an unknown-skill user with the flag off", async () => {
    seedTwoBeaches({ experienceLevel: null });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(emailedBeaches()).toEqual([["Advanced Reef"], ["Mellow Cove"]]);
    for (const queueId of [VETOED_QUEUE_ID, SAFE_QUEUE_ID]) {
      expect(store.attemptInserts).toContainEqual(expect.objectContaining({
        queue_id: queueId, channel: "email", status: "sent",
      }));
    }
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(2);
  });

  it("does not email a beach whose wave height exceeds the user's skill cap", async () => {
    seedTwoBeaches({ experienceLevel: "beginner", vetoedBeachSkill: "beginner", vetoedWaveHeight: 6 });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expectEmailRejected("wave_height_exceeds_skill");
    expect(emailedBeaches()).toEqual([["Mellow Cove"]]);
  });

  it("does not list a rejected email in the shadow would-use channels", async () => {
    process.env.FORECAST_ALERT_DELIVERY_ENABLED = "false";
    seedTwoBeaches({ experienceLevel: "beginner" });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
    expect(store.queueRefreshUpdates).toContainEqual({
      id: VETOED_QUEUE_ID,
      values: { delivery_shadow_outcome: expect.objectContaining({ would_use_channels: [] }) },
    });
    expect(store.queueRefreshUpdates).toContainEqual({
      id: SAFE_QUEUE_ID,
      values: {
        delivery_shadow_outcome: expect.objectContaining({
          would_use_channels: expect.arrayContaining(["email", "push"]),
        }),
      },
    });
    expectEmailRejected("beach_skill_exceeds_user");
  });
});

describe("condition-alert-deliver — no alert labelled Not ideal", () => {
  const WEAK_QUEUE_ID = QUEUE_1;
  const BEGINNER_QUEUE_ID = "00000000-0000-0000-0000-0000000000c4";
  const GO_QUEUE_ID = "00000000-0000-0000-0000-0000000000c3";

  // The user-level decision selects the go beach, so step 4 consumes nothing.
  // The weak beach's own payload decision is then a no verdict with a selection.
  function seedWeakAndGoBeaches(): void {
    // A known size and period put the quality word in the email subject.
    seedQueueRow({
      best_score: 0.35,
      conditions_snapshot: { wave_height: 2, swell_1_period: 11, forecast_id: "enhanced-forecast-weak" },
    });
    seedQueueRow({
      id: GO_QUEUE_ID,
      rule_id: "00000000-0000-0000-0000-0000000000a3",
      beach_id: BEACH_2,
      window_start: "2026-04-26T15:00:00Z",
      window_end: "2026-04-26T18:00:00Z",
      best_hour: "2026-04-26T16:00:00Z",
      best_score: 0.8,
      conditions_snapshot: { wave_height: 3, forecast_id: "enhanced-forecast-go" },
      beaches: { name: "Mellow Cove", timezone: "America/Los_Angeles", skill_level: "beginner" },
    });
    seedProfile();
  }

  function sentTexts(): string[] {
    return [
      ...mockEnqueueNotification.mock.calls.map(([args]) => String(args.payload.title)),
      ...mockEmailsSend.mock.calls.map(([args]) => String(args.subject)),
    ];
  }

  it("withholds the push and email that would say Not ideal and still sends the go beach", async () => {
    seedWeakAndGoBeaches();

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(sentTexts().filter((text) => /not ideal/i.test(text))).toEqual([]);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification.mock.calls[0][0].entityId).toBe(BEACH_2);
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    for (const channel of ["email", "push"]) {
      expect(store.attemptInserts).toContainEqual(expect.objectContaining({
        queue_id: WEAK_QUEUE_ID,
        channel,
        status: "skipped_disabled",
        skip_reason: "canonical_decision:verdict_no",
      }));
    }
    expect(store.attemptInserts).not.toContainEqual(expect.objectContaining({
      queue_id: WEAK_QUEUE_ID, status: "sent",
    }));
    expect(store.queueUpdates).toEqual(expect.arrayContaining([
      { ids: [WEAK_QUEUE_ID], sent: true },
      { ids: [GO_QUEUE_ID], sent: true },
    ]));
    expect(body.queue_marked_by_reason).toMatchObject({
      "canonical_decision:verdict_no": 1,
      delivered: 1,
    });
    expectQueueReasonTotals(body);
  });

  it("sends only the beginner window at a no-verdict beach and withholds the other rule", async () => {
    seedWeakAndGoBeaches();
    seedQueueRow({
      id: BEGINNER_QUEUE_ID,
      rule_id: "00000000-0000-0000-0000-0000000000a4",
      best_score: 0.35,
      conditions_snapshot: {
        wave_height: 1,
        forecast_id: "enhanced-forecast-beginner",
        beginner_window_reason: "Small approachable surf",
      },
    });

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(sentTexts().filter((text) => /not ideal/i.test(text))).toEqual([]);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(2);
    const weakPush = mockEnqueueNotification.mock.calls
      .map(([args]) => args)
      .find((args) => args.payload.configured_beach_id === BEACH_1);
    expect(weakPush.payload).toMatchObject({
      title: expect.stringContaining("Beginner friendly"),
      queue_items: [{ queue_id: BEGINNER_QUEUE_ID, rule_id: "00000000-0000-0000-0000-0000000000a4" }],
    });
    for (const channel of ["email", "push"]) {
      expect(store.attemptInserts).toContainEqual(expect.objectContaining({
        queue_id: WEAK_QUEUE_ID,
        channel,
        status: "skipped_disabled",
        skip_reason: "canonical_decision:verdict_no",
      }));
    }
    expect(store.attemptInserts).toContainEqual(expect.objectContaining({
      queue_id: BEGINNER_QUEUE_ID, channel: "email", status: "sent",
    }));
    expect(body.queue_marked_by_reason).toMatchObject({
      "canonical_decision:verdict_no": 1,
      delivered: 2,
    });
    expectQueueReasonTotals(body);
  });
});

describe("alert email gate", () => {
  const OPENED = "2026-04-20T15:00:00Z";
  // One email per day, newest first.
  function seedAlertEmails(openedAt: Array<string | null>) {
    openedAt.forEach((opened, index) => {
      const day = `2026-04-${String(19 - index).padStart(2, "0")}`;
      store.alertEmailLogRows.push({
        user_id: USER_A,
        email_type: "conditions_alert",
        local_date: day,
        sent_at: `${day}T14:00:00Z`,
        opened_at: opened,
        clicked_at: null,
      });
    });
  }
  function emailAttempts() {
    return store.attemptInserts.filter((attempt) => attempt.channel === "email");
  }

  it("skips the email and still delivers the row when push will deliver the alert", async () => {
    seedQueueRow();
    seedProfile();
    store.deviceRows.push({ user_id: USER_A, device_token: "device-token" });

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(mockLogDelivery).not.toHaveBeenCalled();
    expect(emailAttempts()).toEqual([
      expect.objectContaining({
        queue_id: QUEUE_1,
        status: "skipped_channel_disabled",
        skip_reason: "email_gate:push_delivered",
      }),
    ]);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
    expect(body).toMatchObject({ status: "ok", queueMarked: 1, queue_marked_by_reason: { delivered: 1 } });
    expectQueueReasonTotals(body);
  });

  it("skips and consumes an email-only alert when the last three alert emails were unopened", async () => {
    seedQueueRow({ alert_rules: { name: "Test rule", notify_email: true, notify_push: false } });
    seedProfile({ notif_push_enabled: false });
    seedAlertEmails([null, null, null, OPENED]);

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockEmailsSend).not.toHaveBeenCalled();
    expect(store.deliveryInserts).toHaveLength(0);
    expect(emailAttempts()).toEqual([
      expect.objectContaining({
        status: "skipped_channel_disabled",
        skip_reason: "email_gate:last_3_alert_email_days_unopened",
      }),
    ]);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE_1], sent: true }]);
    expect(body).toMatchObject({ status: "ok", queue_marked_by_reason: { channel_disabled: 1 } });
    expectQueueReasonTotals(body);
  });

  it("sends when there is no push device and one of the last three alert emails was opened", async () => {
    seedQueueRow();
    seedProfile();
    seedAlertEmails([null, OPENED, null]);

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(emailAttempts()).toEqual([expect.objectContaining({ status: "sent" })]);
  });

  it("applies the open rule, not the push rule, to an email-only rule for a push-capable user", async () => {
    seedQueueRow({ alert_rules: { name: "Test rule", notify_email: true, notify_push: false } });
    seedProfile();
    store.deviceRows.push({ user_id: USER_A, device_token: "device-token" });
    seedAlertEmails([OPENED, null, null]);

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification).not.toHaveBeenCalled();
  });

  it("sends as before when the gate read fails", async () => {
    seedQueueRow({ alert_rules: { name: "Test rule", notify_email: true, notify_push: false } });
    seedProfile();
    seedAlertEmails([null, null, null]);
    store.alertEmailLogError = { message: "email_send_log unavailable" };

    const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET(makeRequest());
    const gateErrors = consoleErrorSpy.mock.calls.filter((call) =>
      String(call[0]).includes("email gate read failed"),
    );
    consoleErrorSpy.mockRestore();

    expect(res.status).toBe(200);
    expect(gateErrors).toHaveLength(1);
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
  });

  it("does not catch an email provider failure in the gate fallback", async () => {
    seedQueueRow({ alert_rules: { name: "Test rule", notify_email: true, notify_push: false } });
    seedProfile();
    mockEmailsSend.mockResolvedValue({ data: null, error: { message: "provider down" } });

    const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    await GET(makeRequest());
    const gateErrors = consoleErrorSpy.mock.calls.filter((call) =>
      String(call[0]).includes("email gate read failed"),
    );
    consoleErrorSpy.mockRestore();

    expect(gateErrors).toHaveLength(0);
    expect(emailAttempts()).toEqual([
      expect.objectContaining({ status: "failed_provider", skip_reason: "provider down" }),
    ]);
    expectConsoleWarnings([/degraded queue consumption/]);
  });

  it("sends every email when ALERT_EMAIL_GATE_ENABLED=false", async () => {
    process.env.ALERT_EMAIL_GATE_ENABLED = "false";
    seedQueueRow();
    seedProfile();
    store.deviceRows.push({ user_id: USER_A, device_token: "device-token" });
    seedAlertEmails([null, null, null]);

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
  });

  it("still sends when three unopened alert emails all went out on one morning", async () => {
    seedQueueRow({ alert_rules: { name: "Test rule", notify_email: true, notify_push: false } });
    seedProfile({ notif_push_enabled: false });
    for (let i = 0; i < 3; i++) {
      store.alertEmailLogRows.push({
        user_id: USER_A,
        email_type: "conditions_alert",
        local_date: "2026-04-19",
        sent_at: "2026-04-19T14:00:00Z",
        opened_at: null,
        clicked_at: null,
      });
    }

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
  });

  it("counts a click with no recorded open as engagement", async () => {
    seedQueueRow({ alert_rules: { name: "Test rule", notify_email: true, notify_push: false } });
    seedProfile({ notif_push_enabled: false });
    seedAlertEmails([null, null, null]);
    store.alertEmailLogRows[1].clicked_at = OPENED;

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
  });

  it("splits a payload: push covers the push rule, the email-only rule still gets its email", async () => {
    const emailOnlyQueue = "00000000-0000-4000-8000-0000000000e1";
    const emailOnlyRule = "00000000-0000-4000-8000-0000000000e2";
    seedQueueRow();
    seedQueueRow({
      id: emailOnlyQueue,
      rule_id: emailOnlyRule,
      alert_rules: { name: "Email only rule", preset_type: "mellow_session", notify_email: true, notify_push: false },
    });
    seedProfile();
    store.deviceRows.push({ user_id: USER_A, device_token: "device-token" });
    seedAlertEmails([OPENED, null, null]);

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(mockEmailsSend).toHaveBeenCalledTimes(1);
    expect(mockEnqueueNotification).toHaveBeenCalledTimes(1);
    expect(emailAttempts()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ queue_id: QUEUE_1, status: "skipped_channel_disabled", skip_reason: "email_gate:push_delivered" }),
        expect.objectContaining({ queue_id: emailOnlyQueue, status: "sent" }),
      ]),
    );
    expect(emailAttempts()).toHaveLength(2);
  });
});
