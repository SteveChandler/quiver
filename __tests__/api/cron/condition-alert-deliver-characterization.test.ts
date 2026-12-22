/** @jest-environment node */

/**
 * Characterization tests for condition-alert-deliver paths that the main
 * route test leaves unasserted. They pin current behaviour (DB writes,
 * counters, response) so the phase split of the route stays move-only.
 */

if (typeof (globalThis as any).Response?.json !== "function") {
  (globalThis as any).Response.json = (data: any, init?: ResponseInit) =>
    new Response(JSON.stringify(data), {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers || {}) },
    });
}

import { GET } from "@/app/api/cron/condition-alert-deliver/route";
import { expectConsoleErrors, expectConsoleWarnings } from "@/__tests__/setup/test-utils";

jest.mock("@/lib/middleware/api-wrappers", () => ({
  validateCronRequest: jest.fn(() => true),
}));
jest.mock("@/lib/cron/outcome", () => ({
  withCronOutcome: jest.fn(
    async (_options: unknown, handler: () => Promise<unknown>) => handler(),
  ),
}));
const mockSendEmail = jest.fn();
jest.mock("@/lib/mailer/client", () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
  MAIL_FROM: "Quiver <test@quiversurf.app>",
  MAIL_REPLY_TO: "Quiver <test@quiversurf.app>",
  getBaseUrl: () => "https://quiversurf.app",
}));
jest.mock("@/lib/mailer/templates/ConsolidatedAlertEmail", () => ({
  ConsolidatedAlertEmail: jest.fn(() => "ConsolidatedAlertEmail"),
  buildConditionsLine: jest.fn(() => "wave summary"),
}));
jest.mock("@/lib/services/email-logging-service", () => ({
  logEmailDelivery: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock("@/lib/utils/email-rate-limiter", () => ({
  createResendRateLimiter: jest.fn(() => ({
    throttle: jest.fn().mockResolvedValue(undefined),
  })),
}));
const mockEnqueue = jest.fn();
jest.mock("@/lib/notifications/enqueue", () => ({
  enqueueNotification: (...args: unknown[]) => mockEnqueue(...args),
}));
jest.mock("@/lib/recommendations/major-event-hold/adapters/notification", () => ({
  resolveNotificationMajorEventHold: jest.fn().mockResolvedValue({
    status: "allowed",
    candidate: null,
  }),
}));
jest.mock("@/lib/alerts/email-token", () => ({
  generateDisableToken: jest.fn(() => "test-disable-token"),
  generateEmailUnsubscribeToken: jest.fn(() => "test-unsubscribe-token"),
}));

type Row = Record<string, any>;
const store = {
  queueRows: [] as Row[],
  profiles: [] as Row[],
  priorAttempts: [] as Row[],
  attemptInserts: [] as Row[],
  queueUpdates: [] as Array<{ ids: string[] }>,
  deliveryInserts: [] as Row[],
  existingDeliveries: [] as Row[],
  devices: [] as Row[],
  attemptInsertError: null as { message: string } | null,
  emailLogError: null as { message: string } | null,
  profileReadError: null as { message: string } | null,
  queueConsumeError: null as { message: string } | null,
};

function chain(
  resolveRows: (filters: Record<string, any>) => Row[],
  readError: () => { message: string } | null = () => null,
): any {
  const filters: Record<string, any> = {};
  const c: any = {};
  for (const method of ["select", "lte", "lt", "gte", "is", "or", "order", "limit", "range"]) {
    c[method] = jest.fn(() => c);
  }
  c.eq = jest.fn((col: string, val: unknown) => {
    filters[col] = val;
    return c;
  });
  c.in = jest.fn((col: string, vals: unknown[]) => {
    filters[col] = { in: vals };
    return c;
  });
  c.then = (resolve: (value: unknown) => unknown) =>
    readError()
      ? resolve({ data: null, error: readError() })
      : resolve({ data: resolveRows(filters), error: null });
  return c;
}

function from(table: string): any {
  if (table === "alert_queue") {
    const c = chain(() => store.queueRows);
    c.update = jest.fn(() => ({
      in: jest.fn((_col: string, ids: string[]) => {
        store.queueUpdates.push({ ids });
        return Promise.resolve({ error: store.queueConsumeError });
      }),
      eq: jest.fn(() => Promise.resolve({ error: null })),
    }));
    return c;
  }
  if (table === "profiles") return chain(() => store.profiles, () => store.profileReadError);
  if (table === "alert_delivery_attempts") {
    const c = chain((f) =>
      store.priorAttempts.filter(
        (a) =>
          (f.status == null || a.status === f.status) &&
          (f.skip_reason == null || a.skip_reason === f.skip_reason) &&
          (!f.queue_id?.in || f.queue_id.in.includes(a.queue_id)),
      ),
    );
    c.insert = jest.fn((row: Row) => {
      if (store.attemptInsertError) {
        return Promise.resolve({ error: store.attemptInsertError });
      }
      store.attemptInserts.push(row);
      return Promise.resolve({ error: null });
    });
    return c;
  }
  if (table === "alert_deliveries") {
    const c = chain((f) =>
      store.existingDeliveries.filter(
        (d) => d.user_id === f.user_id && d.channel === f.channel,
      ),
    );
    c.insert = jest.fn((row: Row) => {
      store.deliveryInserts.push(row);
      return Promise.resolve({ error: null });
    });
    return c;
  }
  if (table === "user_devices") return chain(() => store.devices);
  if (table === "email_send_log") return chain(() => [], () => store.emailLogError);
  return chain(() => []);
}

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(() => Promise.resolve({ from })),
}));

const USER = "00000000-0000-0000-0000-000000000001";
const RULE = "00000000-0000-0000-0000-0000000000a1";
const BEACH = "00000000-0000-0000-0000-0000000000b1";
const QUEUE = "00000000-0000-0000-0000-0000000000c1";

function seedQueueRow(
  rule: { notify_email: boolean; notify_push: boolean },
  overrides: Row = {},
): void {
  store.queueRows.push({
    id: QUEUE,
    user_id: USER,
    rule_id: RULE,
    beach_id: BEACH,
    alert_date: "2026-04-26",
    send_at: "2026-04-26T05:00:00Z",
    window_start: "2026-04-26T13:00:00Z",
    window_end: "2026-04-26T20:00:00Z",
    best_hour: "2026-04-26T14:00:00Z",
    best_score: 0.8,
    conditions_snapshot: { wave_height: 3 },
    sent: false,
    alert_rules: { name: "Test rule", preset_type: "mellow_session", ...rule },
    beaches: { name: "Test Beach", timezone: "America/Los_Angeles", skill_level: "beginner" },
    ...overrides,
  });
}

function seedProfile(overrides: Row = {}): void {
  store.profiles.push({
    id: USER,
    email: "tester@example.com",
    display_name: "Tester",
    notif_email_enabled: true,
    notif_push_enabled: true,
    experience_level: "beginner",
    ...overrides,
  });
}

function request(): Request {
  return new Request("https://quiversurf.app/api/cron/condition-alert-deliver", {
    headers: { authorization: "Bearer dummy" },
  });
}

const ORIGINAL_ENV = { ...process.env };
let logSpy: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date("2026-04-26T17:00:00Z"));
  jest.clearAllMocks();
  logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
  store.queueRows = [];
  store.profiles = [];
  store.priorAttempts = [];
  store.attemptInserts = [];
  store.queueUpdates = [];
  store.deliveryInserts = [];
  store.existingDeliveries = [];
  store.devices = [];
  store.attemptInsertError = null;
  store.emailLogError = null;
  store.profileReadError = null;
  store.queueConsumeError = null;
  mockSendEmail.mockResolvedValue({ data: { id: "msg-1" }, error: null });
  mockEnqueue.mockResolvedValue({ enqueued: true, eventId: "evt-1" });
  process.env.FORECAST_ALERT_DELIVERY_ENABLED = "true";
  process.env.ALERT_EMAIL_GATE_ENABLED = "false";
  delete process.env.ALERTS_DELIVERY_USER_ALLOWLIST;
});

afterEach(() => {
  logSpy.mockRestore();
  jest.useRealTimers();
});

afterAll(() => {
  process.env = ORIGINAL_ENV;
});

describe("condition-alert-deliver characterization — unresolved hold state", () => {
  const HOLD_UNAVAILABLE = "major_event_hold:hold_state_unavailable";

  it("retains a first unresolved-hold row for retry and reports the deferral", async () => {
    seedQueueRow({ notify_email: true, notify_push: false });
    seedProfile();
    mockSendEmail.mockResolvedValue({ data: null, error: { message: HOLD_UNAVAILABLE } });

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({
      status: "degraded",
      processed: 1,
      emailSent: 0,
      queueMarked: 0,
      holdStateUnavailableDeferred: 1,
      errors: 1,
    });
    expect(store.queueUpdates).toEqual([]);
    expect(store.attemptInserts).toEqual([
      expect.objectContaining({
        queue_id: QUEUE,
        channel: "email",
        status: "failed_provider",
        skip_reason: HOLD_UNAVAILABLE,
      }),
    ]);
    expectConsoleErrors([/Email send failed/]);
    expectConsoleWarnings([/queue-retained-for-unresolved-hold/, /degraded queue consumption/]);
  });

  it("consumes the row as retry-exhausted after two earlier unresolved runs", async () => {
    seedQueueRow({ notify_email: true, notify_push: false });
    seedProfile();
    for (const attempted_at of ["2026-04-26T15:00:00Z", "2026-04-26T16:00:00Z"]) {
      store.priorAttempts.push({
        queue_id: QUEUE,
        rule_id: RULE,
        user_id: USER,
        channel: "email",
        status: "skipped_disabled",
        skip_reason: HOLD_UNAVAILABLE,
        attempted_at,
      });
    }
    mockSendEmail.mockResolvedValue({ data: null, error: { message: HOLD_UNAVAILABLE } });

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body.holdStateUnavailableDeferred).toBe(0);
    expect(body.queueMarked).toBe(1);
    expect(body.queue_marked_by_reason.hold_state_unavailable_retry_exhausted).toBe(1);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE] }]);
    expectConsoleErrors([/Email send failed/]);
    expectConsoleWarnings([/degraded queue consumption/]);
  });
});

describe("condition-alert-deliver characterization — counters and skip reasons", () => {
  it("counts one error for an orphaned profile payload", async () => {
    seedQueueRow({ notify_email: true, notify_push: true });

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({
      processed: 1,
      errors: 1,
      queueMarked: 1,
    });
    expect(body.queue_marked_by_reason.orphaned_profile).toBe(1);
    expectConsoleWarnings([/No profile found for user/, /degraded queue consumption/]);
  });

  it("records the dedupe-key skip reason when the push enqueue is a duplicate", async () => {
    seedQueueRow({ notify_email: false, notify_push: true });
    seedProfile();
    mockEnqueue.mockResolvedValue({ enqueued: false, reason: "duplicate" });

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.queue_marked_by_reason.deduplicated).toBe(1);
    expect(store.attemptInserts).toEqual([
      {
        queue_id: QUEUE,
        rule_id: RULE,
        user_id: USER,
        channel: "push",
        status: "skipped_dedup_collision",
        skip_reason: "notification_events dedupe_key collision",
      },
    ]);
  });
});

describe("condition-alert-deliver characterization — accounting edges", () => {
  it("degrades a run whose only consumption is unrecorded, with no errors", async () => {
    seedQueueRow({ notify_email: false, notify_push: true });
    seedProfile({ notif_push_enabled: false });
    store.attemptInsertError = { message: "insert failed" };

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({ status: "degraded", errors: 0, queueMarked: 1 });
    expect(body.queue_marked_by_reason.unrecorded_consumption).toBe(1);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE] }]);
    expectConsoleErrors([/attempt-write-failed/]);
    expectConsoleWarnings([/degraded queue consumption/]);
  });

  it("sends the email ungated when the alert-email history read fails after the device read", async () => {
    process.env.ALERT_EMAIL_GATE_ENABLED = "true";
    seedQueueRow({ notify_email: true, notify_push: true });
    seedProfile({ notif_forecast_alerts: true });
    store.devices = [{ user_id: USER }];
    store.emailLogError = { message: "email log read failed" };

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(body).toMatchObject({ emailSent: 1, pushSent: 1, errors: 0 });
    expect(store.attemptInserts).toContainEqual(
      expect.objectContaining({ channel: "email", status: "sent" }),
    );
    expectConsoleErrors([/email gate read failed/]);
  });

  it("records the email dedup skip reason when an email delivery row exists", async () => {
    seedQueueRow({ notify_email: true, notify_push: false });
    seedProfile();
    store.existingDeliveries = [{ user_id: USER, channel: "email" }];

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(body.queue_marked_by_reason.deduplicated).toBe(1);
    expect(store.attemptInserts).toEqual([
      {
        queue_id: QUEUE,
        rule_id: RULE,
        user_id: USER,
        channel: "email",
        status: "skipped_dedup_collision",
        skip_reason: "alert_deliveries row already exists for (user, date, email)",
      },
    ]);
  });

  it("consumes a watched update that the enqueue rejects as an invalid payload", async () => {
    seedQueueRow(
      { notify_email: false, notify_push: true },
      {
        conditions_snapshot: {
          alert_type: "watched_call_update",
          dedupe_key: "watched-call.v1:call_changed:rule-1",
          payload: { category: "call_changed", title: "Call changed", body: "Changed." },
        },
      },
    );
    seedProfile();
    mockEnqueue.mockResolvedValue({ enqueued: false, reason: "invalid_payload" });

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({ processed: 1, errors: 1, queueMarked: 1, pushSent: 0 });
    expect(body.queue_marked_by_reason.invalid_payload).toBe(1);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE] }]);
    expect(store.attemptInserts).toEqual([
      expect.objectContaining({
        channel: "push",
        status: "failed_internal",
        skip_reason: "enqueue: invalid_payload",
      }),
    ]);
    expectConsoleWarnings([/degraded queue consumption/]);
  });
});

describe("condition-alert-deliver — watched item without a profile", () => {
  function seedWatchedRow(): void {
    seedQueueRow(
      { notify_email: false, notify_push: true },
      {
        conditions_snapshot: {
          alert_type: "watched_call_update",
          dedupe_key: "watched-call.v1:call_changed:rule-1",
          payload: { category: "call_changed", title: "Call changed", body: "Changed." },
        },
      },
    );
  }

  it("consumes the item as orphaned_profile, like the forecast path", async () => {
    seedWatchedRow();

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({
      status: "degraded",
      processed: 1,
      errors: 1,
      queueMarked: 1,
      pushSent: 0,
    });
    expect(body.queue_marked_by_reason.orphaned_profile).toBe(1);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE] }]);
    expect(store.attemptInserts).toEqual([
      expect.objectContaining({
        queue_id: QUEUE,
        channel: "push",
        status: "failed_internal",
        skip_reason: "profile missing for queued watched call",
      }),
    ]);
    expect(mockEnqueue).not.toHaveBeenCalled();
    expectConsoleWarnings([/degraded queue consumption/]);
  });

  // alert_delivery_attempts.user_id references profiles(id), so a real orphan has no attempt row.
  it("consumes the item once when the attempt insert breaks the profile foreign key", async () => {
    seedWatchedRow();
    store.attemptInsertError = {
      message:
        'insert or update on table "alert_delivery_attempts" violates foreign key constraint "alert_delivery_attempts_user_id_fkey"',
    };

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({ status: "degraded", processed: 1, errors: 1, queueMarked: 1 });
    expect(body.queue_marked_by_reason.orphaned_profile).toBe(1);
    expect(store.queueUpdates).toEqual([{ ids: [QUEUE] }]);
    expect(store.attemptInserts).toEqual([]);
    expect(mockEnqueue).not.toHaveBeenCalled();
    expectConsoleErrors([/attempt-write-failed.*alert_delivery_attempts_user_id_fkey/]);
    expectConsoleWarnings([/degraded queue consumption/]);
  });

  it("counts one error, not two, when the orphaned item cannot be marked consumed", async () => {
    seedWatchedRow();
    store.queueConsumeError = { message: "queue update failed" };

    const res = await GET(request());
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body).toMatchObject({ errors: 1, queueMarked: 0 });
    expect(body.queue_marked_by_reason.orphaned_profile).toBe(0);
    expectConsoleErrors([/Failed to mark queue items consumed/]);
    expectConsoleWarnings([/degraded queue consumption/]);
  });

  it("does not consume a watched item as orphaned when the profile read fails", async () => {
    seedWatchedRow();
    store.profileReadError = { message: "profiles read failed" };

    const res = await GET(request());

    expect(res.status).toBe(500);
    expect(store.queueUpdates).toEqual([]);
    expect(store.attemptInserts).toEqual([]);
    expectConsoleErrors([/Fatal error/]);
  });
});
