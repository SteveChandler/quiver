/** @jest-environment node */

import { processPendingEvents } from "@/lib/notifications/worker";
import type { NotificationEventRow } from "@/lib/notifications/db-augment";

jest.mock("@/lib/services/firebase-admin", () => ({
  getFirebaseAdminMessaging: jest.fn(() => null),
}));
jest.mock("@/lib/posthog-server", () => ({
  capturePostHogEvent: jest.fn(),
}));
jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(() => {
    throw new Error("Unexpected service client: this test must use its injected client");
  }),
}));

const now = new Date("2026-12-04T20:05:00Z");

function weekendEvent(extra: Record<string, unknown>): NotificationEventRow {
  return {
    id: "weekend-event",
    recipient_user_id: "surfer",
    actor_user_id: null,
    type: "weekend_window",
    entity_type: null,
    entity_id: null,
    payload: {
      snapshot_id: "11111111-1111-4111-8111-111111111111",
      weekend_start: "2026-12-05",
      weekend_end: "2026-12-06",
      qualifying_count: 3,
      beach_id: "22222222-2222-4222-8222-222222222222",
      lead_beach_id: "22222222-2222-4222-8222-222222222222",
      lead_beach_name: "Scripps",
      lead_window_local: "Sunday morning",
      forecast_at: "2026-12-06T18:00:00.000Z",
      policy_context: {
        kind: "positive_session_recommendation",
        beach_id: "22222222-2222-4222-8222-222222222222",
        starts_at: "2026-12-06T18:00:00.000Z",
        ends_at: "2026-12-06T20:30:00.000Z",
      },
      ...extra,
    },
    dedupe_key: null,
    status: "processing",
    skip_reason: null,
    created_at: now.toISOString(),
    processed_at: null,
    claimed_at: now.toISOString(),
    attempt_count: 1,
    next_attempt_at: null,
    last_attempt_at: now.toISOString(),
    claim_token: null,
    cancel_reason: null,
    last_error: null,
  };
}

async function run(event: NotificationEventRow, slotWon: boolean) {
  const rpc = jest.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "claim_notification_events") {
      event.claim_token = String(args.p_claim_token);
      return { data: [event], error: null };
    }
    if (name === "claim_surf_alert_slot") return { data: slotWon, error: null };
    throw new Error(`Unexpected RPC ${name}`);
  });
  const terminalClaimFilter = jest.fn(async () => ({ error: null }));
  const eventUpdate = jest.fn(() => ({ eq: jest.fn(() => ({ eq: terminalClaimFilter })) }));
  const from = jest.fn((table: string): unknown => {
    switch (table) {
      case "profiles":
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({
          data: {
            id: "surfer",
            display_name: "Surfer",
            timezone: "America/Los_Angeles",
            experience_level: "intermediate",
            allow_implicit_tracking: false,
            notif_push_enabled: true,
            notif_inapp_enabled: true,
            notif_reminders: true,
          },
          error: null,
        }) }) }) };
      case "notification_delivery_attempts":
        return {
          select: () => ({ in: async () => ({ data: [], error: null }) }),
          insert: jest.fn(async () => ({ error: null })),
        };
      case "user_devices":
        return { select: () => ({ eq: () => ({ is: async () => ({
          data: [{ id: "device-1", device_token: "test-device", platform: "ios", retired_at: null }], error: null,
        }) }) }) };
      case "notification_events":
        return { update: eventUpdate };
      default:
        throw new Error(`Unexpected table ${table}`);
    }
  });
  const sendEach = jest.fn(async () => ({ successCount: 1, failureCount: 0, responses: [{ success: true }] }));
  await processPendingEvents({ from, rpc } as never, {
    now,
    fcm: { sendEach } as never,
    resolveMajorEventHold: async () => ({ status: "allowed", candidate: null }),
  });
  return { rpc, eventUpdate, sendEach };
}

describe("weekend_window in the one-surf-push-a-day slot", () => {
  it("loses the slot at priority 1 when the RPC keeps an earlier winner (a sent Daily Call that day)", async () => {
    const { rpc, eventUpdate, sendEach } = await run(weekendEvent({ alert_date: "2026-12-04" }), false);
    expect(sendEach).not.toHaveBeenCalled();

    expect(rpc).toHaveBeenLastCalledWith("claim_surf_alert_slot", {
      p_event_id: "weekend-event",
      p_recipient_user_id: "surfer",
      p_alert_date: "2026-12-04",
      p_priority: 1,
    });
    expect(eventUpdate).toHaveBeenCalledWith(expect.objectContaining({
      status: "cancelled",
      skip_reason: "skipped_redundant",
    }));
  });

  it("goes on past the slot when it wins it", async () => {
    const { rpc, eventUpdate, sendEach } = await run(weekendEvent({ alert_date: "2026-12-04" }), true);
    expect(sendEach).toHaveBeenCalledTimes(1);

    expect(rpc).toHaveBeenCalledWith("claim_surf_alert_slot", expect.objectContaining({ p_priority: 1 }));
    expect(eventUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ skip_reason: "skipped_redundant" }));
  });

  it("does not ask for the slot without alert_date (the v2 flag off)", async () => {
    const { rpc, eventUpdate, sendEach } = await run(weekendEvent({}), false);
    expect(sendEach).toHaveBeenCalledTimes(1);

    expect(rpc).not.toHaveBeenCalledWith("claim_surf_alert_slot", expect.anything());
    expect(eventUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ skip_reason: "skipped_redundant" }));
  });
});
