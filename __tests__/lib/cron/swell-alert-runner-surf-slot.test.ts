/**
 * @jest-environment node
 */

// The swell_story_push switch is a database row; these pushes are today's text, with it off.
jest.mock("@/lib/flags/swell-story", () => ({ isSwellStoryPushEnabled: jest.fn(async () => false), isSwellStoryCardEnabled: jest.fn(async () => false) }));

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  readSurfSlotTaken,
  releaseRedundantSwellAlerts,
  runSwellAlertCron,
  type PinnedSwellEvaluation,
  type SwellAlertDeps,
  type SwellAlertPoolEvaluation,
  type SwellAlertProfile,
  type SwellFollowupDeps,
  type SwellOutlookDeps,
} from "@/lib/cron/swell-alert-runner";
import type { SwellFollowupState } from "@/lib/alerts/swell-followup/state";
import { NOTIFICATION_REGISTRY } from "@/lib/notifications/registry";
import type { OutlookSwell } from "@/lib/services/discovery/swell-outlook-types";
import type { Database } from "@/types/database";
import { beachSwellEvent } from "@/__tests__/helpers/swell-events";
import { OUTLOOK_HOME_BEACH_ID as HOME, outlookSwell } from "@/__tests__/helpers/outlook-swell";

const USER_ID = "73040cff-afe9-4fa0-a874-2016203fc015";
const OTHER_USER_ID = "84151d00-bfa0-4fb1-b985-3127314fd126";
const BEACH_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_KEY = `${BEACH_ID}:NW:2026-09-20`;
const SECOND_EVENT_KEY = `${BEACH_ID}:SW:2026-09-21`;
/** Thursday 2026-09-17, 17:00 PDT: the first-alert hour. Friday 14:00 in Kiritimati. */
const EVENING = new Date("2026-09-18T00:00:00.000Z");
/** Friday 2026-09-18, 10:00 PDT: a follow-up and first-sighting hour. Saturday 07:00 in Kiritimati. */
const MORNING = new Date("2026-09-18T17:00:00.000Z");
const TOLD_PEAK = "2026-09-20T15:00:00.000Z";

type Deps = SwellAlertDeps & SwellFollowupDeps & Partial<SwellOutlookDeps>;

function profile(overrides: Partial<SwellAlertProfile> = {}): SwellAlertProfile {
  return {
    id: USER_ID,
    timezone: "America/Los_Angeles",
    homeBeachId: BEACH_ID,
    location: { lat: 32.75, lon: -117.25 },
    maxDriveMinutes: 45,
    experienceLevel: "advanced",
    notifPushEnabled: true,
    notifSwellAlerts: true,
    notifForecastAlerts: false,
    ...overrides,
  };
}

/** A traveller whose phone fix is in Kiritimati (UTC+14) while the profile still says Los Angeles. */
function travellerAt(now: Date, fixAgeHours: number): SwellAlertProfile {
  return profile({
    slotDateInputs: {
      location: {
        lat: 1.87,
        lon: -157.4,
        captured_at: new Date(now.getTime() - fixAgeHours * 3_600_000).toISOString(),
        timezone: "Pacific/Kiritimati",
      },
      timezone: "America/Los_Angeles",
      homeBeach: null,
    },
  });
}

function evaluation(): SwellAlertPoolEvaluation {
  return {
    history: [
      { localDate: "2026-09-14", bestScore: 52, go: false },
      { localDate: "2026-09-15", bestScore: 58, go: false },
      { localDate: "2026-09-16", bestScore: 61, go: false },
    ],
    candidates: [{
      beach: { id: BEACH_ID, name: "Blacks", shortName: null, slug: "blacks", state: "CA" },
      event: beachSwellEvent({
        beachId: BEACH_ID,
        eventKey: EVENT_KEY,
        peakFaceHeightFt: 6,
        periodS: 17,
        peakAt: TOLD_PEAK,
      }),
      arrivalDate: "2026-09-18",
      peakDate: "2026-09-20",
      peakScore: 82,
      peakVerdict: "go" as const,
      serious: false,
      awarenessSignal: "forecast_trend" as const,
      officialEvidenceRefs: [],
    }],
  };
}

function pinnedState(eventKey = EVENT_KEY): SwellFollowupState {
  return {
    userId: USER_ID,
    eventKey,
    beachId: BEACH_ID,
    lastArrivalAt: "2026-09-19T15:00:00.000Z",
    lastPeakAt: TOLD_PEAK,
    lastFaceHeightFt: 5,
    lastPeriodS: 16,
    lastDirectionDeg: 300,
    serious: false,
    lastKind: "coming",
    toldKinds: ["coming"],
    lastToldAt: "2026-09-16T00:00:00.000Z",
    lastFollowupAt: null,
    status: "active",
  };
}

/** The pinned swell grew from 5 ft to 7 ft: a "bigger" follow-up. */
function biggerPinned(state: SwellFollowupState): PinnedSwellEvaluation {
  return {
    beach: { id: BEACH_ID, name: "Blacks Beach", shortName: "Blacks", slug: "blacks", state: "CA" },
    forecastAvailable: true,
    previous: null,
    event: beachSwellEvent({
      beachId: BEACH_ID,
      eventKey: state.eventKey,
      peakFaceHeightFt: 7,
      periodS: 16,
      directionDeg: 300,
      arrivalAt: state.lastArrivalAt,
      peakAt: state.lastPeakAt,
    }),
  };
}

function dependencies(overrides: Partial<Deps> = {}): Deps {
  return {
    isEnabled: jest.fn(() => true),
    isUserAllowed: jest.fn(() => true),
    usesSharedRanking: jest.fn(() => false),
    isStoryPushEnabled: jest.fn(async () => false),
    loadProfiles: jest.fn(async () => [profile()]),
    evaluatePool: jest.fn(async () => evaluation()),
    loadAlertState: jest.fn(async () => ({ eventExists: false, lastAlertAt: null, recentTitleIds: [], recentFilmCount: 0 })),
    insertAlert: jest.fn(async () => ({ id: "alert-1" })),
    enqueue: jest.fn(async () => ({ enqueued: true as const, eventId: "event-1" })),
    markAlertEnqueued: jest.fn(async () => undefined),
    recordForecast: jest.fn(async () => ({ inserted: true })),
    resolveHeldBeaches: jest.fn(async () => new Map()),
    isSurfSlotTaken: jest.fn(async () => false),
    releaseRedundantAlerts: jest.fn(async () => 0),
    isFollowupEnabled: jest.fn(() => true),
    isFollowupUserAllowed: jest.fn(() => true),
    loadFollowupStates: jest.fn(async () => [] as SwellFollowupState[]),
    evaluatePinned: jest.fn(async (_profile: SwellAlertProfile, state: SwellFollowupState) => biggerPinned(state)),
    saveFirstTold: jest.fn(async () => undefined),
    claimFollowup: jest.fn(async () => true),
    closeFollowupState: jest.fn(async () => undefined),
    isOutlookEnabled: jest.fn(() => false),
    isOutlookUserAllowed: jest.fn(() => true),
    loadOutlook: jest.fn(async () => [outlookSwell()]),
    loadEngagement: jest.fn(async () => null),
    saveEngagement: jest.fn(async () => undefined),
    hasFirstSightingAlert: jest.fn(async () => false),
    assessSwellRarity: jest.fn(async () => false),
    loadFirstSightingHazard: jest.fn(async () => null),
    loadBeachDistancesKm: jest.fn(async (_profile: SwellAlertProfile, beachIds: readonly string[]) =>
      new Map(beachIds.map((beachId) => [beachId, 0]))),
    loadHomeSwellEvent: jest.fn(async (swell: OutlookSwell) => ({
      key: "home", arrivalAt: swell.arrivalAt, peakAt: swell.peakAt, fadeAt: swell.fadeAt ?? null,
    })),
    ...overrides,
  };
}

function outlookDependencies(overrides: Partial<Deps> = {}): Deps {
  return dependencies({
    isOutlookEnabled: jest.fn(() => true),
    loadProfiles: jest.fn(async () => [profile({ homeBeachId: HOME })]),
    ...overrides,
  });
}

function enqueuedPayloads(deps: Deps): Array<Record<string, unknown>> {
  return jest.mocked(deps.enqueue).mock.calls.map(([args]) => args.payload as Record<string, unknown>);
}

/** The push the worker would build from the queued row keeps the slot date. */
function expectSlotDate(deps: Deps, alertDate: string): void {
  expect(deps.enqueue).toHaveBeenCalledTimes(1);
  const [payload] = enqueuedPayloads(deps);
  expect(payload.alert_date).toBe(alertDate);
  expect(NOTIFICATION_REGISTRY.swell_watch.validatePayload(payload)).toMatchObject({ alert_date: alertDate });
}

describe("swell pushes share the one-surf-push-a-day slot", () => {
  beforeEach(() => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("alert_date", () => {
    it("dates a 17:00 first alert as the Daily Call does: a trusted fix's zone, not the profile's", async () => {
      const deps = dependencies({ loadProfiles: jest.fn(async () => [travellerAt(EVENING, 1)]) });

      const result = await runSwellAlertCron({ now: EVENING, deps });

      expect(result.sentByKind).toEqual({ coming: 1 });
      expectSlotDate(deps, "2026-09-18");
      expect(deps.isSurfSlotTaken).toHaveBeenCalledWith(USER_ID, "2026-09-18");
    });

    it("dates a follow-up as the Daily Call does", async () => {
      const deps = dependencies({
        loadProfiles: jest.fn(async () => [travellerAt(MORNING, 1)]),
        loadFollowupStates: jest.fn(async () => [pinnedState()]),
      });

      const result = await runSwellAlertCron({ now: MORNING, deps });

      expect(result.sentByKind).toEqual({ bigger: 1 });
      expectSlotDate(deps, "2026-09-19");
    });

    it("dates a first sighting as the Daily Call does", async () => {
      const traveller = travellerAt(MORNING, 1);
      const deps = outlookDependencies({ loadProfiles: jest.fn(async () => [{ ...traveller, homeBeachId: HOME }]) });

      const result = await runSwellAlertCron({ now: MORNING, deps });

      expect(result.sentByKind).toEqual({ coming: 1 });
      expectSlotDate(deps, "2026-09-19");
    });

    it("dates the slot in the profile's zone when the fix is older than the Daily Call trusts", async () => {
      const deps = dependencies({ loadProfiles: jest.fn(async () => [travellerAt(EVENING, 13)]) });

      await runSwellAlertCron({ now: EVENING, deps });

      expectSlotDate(deps, "2026-09-17");
      expect(deps.isSurfSlotTaken).toHaveBeenCalledWith(USER_ID, "2026-09-17");
    });

    it("accepts a calendar slot date on a swell push and rejects any other", () => {
      const validate = NOTIFICATION_REGISTRY.swell_watch.validatePayload;

      expect(validate({ ...outlookFirstSightingPayload(), alert_date: "2026-09-18" })).toMatchObject({ alert_date: "2026-09-18" });
      expect(() => validate({ ...outlookFirstSightingPayload(), alert_date: "2026-09-31" })).toThrow();
      expect(() => validate({ ...outlookFirstSightingPayload(), alert_date: "Friday" })).toThrow();
    });
  });

  describe("a taken slot makes the swell wait", () => {
    it("holds a first alert with no alert row, verification record, pin or push", async () => {
      const deps = dependencies({ isSurfSlotTaken: jest.fn(async () => true) });

      const result = await runSwellAlertCron({ now: EVENING, deps });

      expect(result.skippedCounts.slot_taken).toBe(1);
      expect(result.sent).toBe(0);
      expect(deps.isSurfSlotTaken).toHaveBeenCalledWith(USER_ID, "2026-09-17");
      expect(deps.insertAlert).not.toHaveBeenCalled();
      expect(deps.recordForecast).not.toHaveBeenCalled();
      expect(deps.enqueue).not.toHaveBeenCalled();
      expect(deps.markAlertEnqueued).not.toHaveBeenCalled();
      expect(deps.saveFirstTold).not.toHaveBeenCalled();
    });

    it("holds a follow-up with no claim and no push, so the next run finds the same change", async () => {
      const deps = dependencies({
        loadFollowupStates: jest.fn(async () => [pinnedState()]),
        isSurfSlotTaken: jest.fn(async () => true),
      });

      const held = await runSwellAlertCron({ now: MORNING, deps });

      expect(held.skippedCounts.slot_taken).toBe(1);
      expect(deps.claimFollowup).not.toHaveBeenCalled();
      expect(deps.enqueue).not.toHaveBeenCalled();

      jest.mocked(deps.isSurfSlotTaken).mockResolvedValue(false);
      const freed = await runSwellAlertCron({ now: new Date(MORNING.getTime() + 3_600_000), deps });

      expect(freed.sentByKind).toEqual({ bigger: 1 });
      expect(deps.claimFollowup).toHaveBeenCalledTimes(1);
    });

    it("holds a first sighting with no claim, engagement send or pin", async () => {
      const deps = outlookDependencies({ isSurfSlotTaken: jest.fn(async () => true) });

      const result = await runSwellAlertCron({ now: MORNING, deps });

      expect(result.skippedCounts.slot_taken).toBe(1);
      expect(deps.insertAlert).not.toHaveBeenCalled();
      expect(deps.enqueue).not.toHaveBeenCalled();
      expect(deps.saveEngagement).not.toHaveBeenCalled();
      expect(deps.saveFirstTold).not.toHaveBeenCalled();
      expect(deps.markAlertEnqueued).not.toHaveBeenCalled();
    });
  });

  it("enqueues one swell push per user in a run and reads the slot once", async () => {
    const deps = dependencies({
      loadFollowupStates: jest.fn(async () => [pinnedState(), pinnedState(SECOND_EVENT_KEY)]),
    });

    const result = await runSwellAlertCron({ now: MORNING, deps });

    expect(result.sent).toBe(1);
    expect(result.skippedCounts.slot_taken).toBe(1);
    expect(deps.enqueue).toHaveBeenCalledTimes(1);
    expect(deps.claimFollowup).toHaveBeenCalledTimes(1);
    expect(deps.isSurfSlotTaken).toHaveBeenCalledTimes(1);
  });

  it("gives an outlook user's first sighting no push once a follow-up took the run's slot", async () => {
    const deps = outlookDependencies({
      loadFollowupStates: jest.fn(async () => [{ ...pinnedState(), beachId: HOME }]),
    });

    const result = await runSwellAlertCron({ now: MORNING, deps });

    expect(result.sentByKind).toEqual({ bigger: 1 });
    expect(result.skippedCounts.slot_taken).toBe(1);
    expect(deps.insertAlert).not.toHaveBeenCalled();
    expect(deps.enqueue).toHaveBeenCalledTimes(1);
  });

  it("reads the slot again after a failed read, so the user's next swell in the run is not held by that failure", async () => {
    const deps = dependencies({
      loadFollowupStates: jest.fn(async () => [pinnedState(), pinnedState(`${EVENT_KEY}:second`)]),
      isSurfSlotTaken: jest.fn(async () => false),
    });
    jest.mocked(deps.isSurfSlotTaken).mockRejectedValueOnce(new Error("slot read timed out"));

    const result = await runSwellAlertCron({ now: MORNING, deps });

    expect(deps.isSurfSlotTaken).toHaveBeenCalledTimes(2);
    expect(result.errors).toBe(1);
    expect(result.sentByKind).toEqual({ bigger: 1 });
    expect(jest.mocked(deps.claimFollowup).mock.calls.map(([state]) => state.eventKey)).toEqual([`${EVENT_KEY}:second`]);
  });

  it("sends nothing for a user whose slot read fails, and still serves the next user", async () => {
    const deps = dependencies({
      loadProfiles: jest.fn(async () => [profile(), profile({ id: OTHER_USER_ID })]),
      isSurfSlotTaken: jest.fn(async (userId: string) => {
        if (userId === USER_ID) throw new Error("slot read timed out");
        return false;
      }),
    });

    const result = await runSwellAlertCron({ now: EVENING, deps });

    expect(result.errors).toBe(1);
    expect(result.sent).toBe(1);
    expect(jest.mocked(deps.insertAlert).mock.calls.map(([args]) => args.userId)).toEqual([OTHER_USER_ID]);
    expect(jest.mocked(deps.enqueue).mock.calls.map(([args]) => args.recipientUserId)).toEqual([OTHER_USER_ID]);
  });

  describe("release of pushes the worker cancelled as redundant", () => {
    it("releases them before the follow-up pins are read, and reports how many", async () => {
      const order: string[] = [];
      const deps = dependencies({
        releaseRedundantAlerts: jest.fn(async () => {
          order.push("release");
          return 2;
        }),
        loadFollowupStates: jest.fn(async () => {
          order.push("load_followups");
          return [];
        }),
      });

      const result = await runSwellAlertCron({ now: EVENING, deps });

      expect(deps.releaseRedundantAlerts).toHaveBeenCalledWith(EVENING);
      expect(order).toEqual(["release", "load_followups"]);
      expect(result.redundantReleased).toBe(2);
    });

    it("counts a failed release as an error and still sends", async () => {
      const deps = dependencies({
        releaseRedundantAlerts: jest.fn(async () => {
          throw new Error("release read failed");
        }),
      });

      const result = await runSwellAlertCron({ now: EVENING, deps });

      expect(result.errors).toBe(1);
      expect(result.sent).toBe(1);
      expect(result.redundantReleased).toBe(0);
    });

    it("does not take in a failure outside the release", async () => {
      const deps = dependencies({
        loadProfiles: jest.fn(async () => {
          throw new Error("profiles unavailable");
        }),
      });

      await expect(runSwellAlertCron({ now: EVENING, deps })).rejects.toThrow("profiles unavailable");
      expect(deps.releaseRedundantAlerts).toHaveBeenCalledTimes(1);
    });
  });
});

function outlookFirstSightingPayload(): Record<string, unknown> {
  return {
    schema_version: "major-swell-notification.v1",
    beach_id: HOME,
    beach_name: "Blacks Beach",
    event_start_date: "2026-09-21",
    peak_date: "2026-09-21",
    peak_height_ft: 4.5,
    peak_period_s: 14,
    forecast_at: "2026-09-21T15:00:00.000Z",
    awareness_mode: "shadow",
    automation_enabled: false,
    awareness_signal: "forecast_trend",
    awareness_severity: "significant",
    official_evidence_refs: [],
    would_suppress_cohorts: ["beginner", "intermediate", "unknown"],
    enforcement: null,
    title: "Swell on the way",
    body: "WNW swell builds to 4.5 ft at Blacks Beach Monday.",
    kind: "coming",
  };
}

// ─── The two reads behind the deps, against an in-memory PostgREST stand-in ───

type Row = Record<string, unknown>;

function valueAt(row: Row, path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => (
    value && typeof value === "object" ? (value as Row)[key] : undefined
  ), row);
}

/** Applies eq / gte / is filters (dotted paths read embedded rows) and deletes on a delete query. */
function memoryClient(tables: Record<string, Row[]>): {
  client: SupabaseClient<Database>;
  calls: Array<{ table: string; op: string; args: unknown[] }>;
} {
  const calls: Array<{ table: string; op: string; args: unknown[] }> = [];
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    let deleting = false;
    const matched = () => (tables[table] ?? []).filter((row) => filters.every((keep) => keep(row)));
    const run = () => {
      const rows = matched();
      if (deleting) tables[table] = (tables[table] ?? []).filter((row) => !rows.includes(row));
      return { data: deleting ? null : rows, error: null };
    };
    const query = {
      select: (...args: unknown[]) => { calls.push({ table, op: "select", args }); return query; },
      delete: () => { deleting = true; calls.push({ table, op: "delete", args: [] }); return query; },
      eq: (path: string, value: unknown) => {
        calls.push({ table, op: "eq", args: [path, value] });
        filters.push((row) => valueAt(row, path) === value);
        return query;
      },
      gte: (path: string, value: string) => {
        calls.push({ table, op: "gte", args: [path, value] });
        filters.push((row) => String(valueAt(row, path)) >= value);
        return query;
      },
      is: (path: string, value: null) => {
        calls.push({ table, op: "is", args: [path, value] });
        filters.push((row) => valueAt(row, path) === value);
        return query;
      },
      maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return query;
  };
  return { client: { from } as unknown as SupabaseClient<Database>, calls };
}

describe("readSurfSlotTaken", () => {
  function slotWith(status: string | null): Record<string, Row[]> {
    return {
      surf_alert_delivery_slots: status === null ? [] : [{
        recipient_user_id: USER_ID,
        alert_date: "2026-09-18",
        notification_events: { status },
      }],
    };
  }

  it.each([
    ["pending", true],
    ["processing", true],
    ["processed", true],
    ["failed", false],
    ["cancelled", false],
    [null, false],
  ])("reads a %s winner as taken=%s", async (status, taken) => {
    const { client } = memoryClient(slotWith(status));

    await expect(readSurfSlotTaken(client, USER_ID, "2026-09-18")).resolves.toBe(taken);
  });

  it("reads only this user's slot for the date", async () => {
    const { client } = memoryClient(slotWith("processed"));

    await expect(readSurfSlotTaken(client, OTHER_USER_ID, "2026-09-18")).resolves.toBe(false);
    await expect(readSurfSlotTaken(client, USER_ID, "2026-09-19")).resolves.toBe(false);
  });

  it("throws when the slot read fails, so the swell waits rather than risk a second push", async () => {
    const client = {
      from: () => ({
        select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "timeout" } }) }) }) }),
      }),
    } as unknown as SupabaseClient<Database>;

    await expect(readSurfSlotTaken(client, USER_ID, "2026-09-18")).rejects.toThrow("timeout");
  });
});

describe("releaseRedundantSwellAlerts", () => {
  const NOW = new Date("2026-09-18T17:00:00.000Z");

  function alert(id: string, status: string, cancelReason: string | null, createdAt = "2026-09-18T00:00:00.000Z"): Row {
    return {
      id,
      user_id: USER_ID,
      event_key: `outlook-${id}`,
      peak_date: "2026-09-19",
      created_at: createdAt,
      payload: { event_key: `${BEACH_ID}:${id}` },
      profiles: { timezone: "America/Los_Angeles" },
      notification_events: { status, cancel_reason: cancelReason },
    };
  }

  function pin(id: string, lastFollowupAt: string | null): Row {
    return { user_id: USER_ID, event_key: `${BEACH_ID}:${id}`, last_followup_at: lastFollowupAt };
  }

  it("deletes each redundant first alert and the pin it made, and nothing else", async () => {
    const tables: Record<string, Row[]> = {
      swell_event_alerts: [
        alert("lost", "cancelled", "skipped_redundant"),
        alert("prefs", "cancelled", "skipped_pref_master"),
        alert("sent", "processed", null),
        alert("old", "cancelled", "skipped_redundant", "2026-09-01T00:00:00.000Z"),
      ],
      swell_event_user_state: [pin("lost", null), pin("prefs", null), pin("sent", null)],
    };
    const { client } = memoryClient(tables);

    await expect(releaseRedundantSwellAlerts(client, NOW)).resolves.toBe(1);

    expect(tables.swell_event_alerts.map(({ id }) => id)).toEqual(["prefs", "sent", "old"]);
    expect(tables.swell_event_user_state.map(({ event_key: key }) => key)).toEqual([
      `${BEACH_ID}:prefs`,
      `${BEACH_ID}:sent`,
    ]);
  });

  it("keeps the alert and its pin once a follow-up has gone out on it: the user knows that swell", async () => {
    const tables: Record<string, Row[]> = {
      swell_event_alerts: [alert("lost", "cancelled", "skipped_redundant")],
      swell_event_user_state: [pin("lost", "2026-09-17T18:00:00.000Z")],
    };
    const { client } = memoryClient(tables);

    await expect(releaseRedundantSwellAlerts(client, NOW)).resolves.toBe(0);

    expect(tables.swell_event_alerts).toHaveLength(1);
    expect(tables.swell_event_user_state).toHaveLength(1);
  });

  it("releases an alert whose pin was never saved", async () => {
    const tables: Record<string, Row[]> = {
      swell_event_alerts: [alert("lost", "cancelled", "skipped_redundant")],
      swell_event_user_state: [],
    };
    const { client } = memoryClient(tables);

    await expect(releaseRedundantSwellAlerts(client, NOW)).resolves.toBe(1);

    expect(tables.swell_event_alerts).toEqual([]);
  });

  it("keeps a redundant alert whose event already reached a channel: a resend would tell the user twice", async () => {
    const reached = alert("reached", "cancelled", "skipped_redundant");
    reached.notification_events = {
      status: "cancelled",
      cancel_reason: "skipped_redundant",
      notification_delivery_attempts: [{ status: "failed_provider" }, { status: "sent" }],
    };
    const missed = alert("missed", "cancelled", "skipped_redundant");
    missed.notification_events = {
      status: "cancelled",
      cancel_reason: "skipped_redundant",
      notification_delivery_attempts: [{ status: "skipped_dedup" }],
    };
    const tables: Record<string, Row[]> = {
      swell_event_alerts: [reached, missed],
      swell_event_user_state: [pin("reached", null), pin("missed", null)],
    };
    const { client } = memoryClient(tables);

    await expect(releaseRedundantSwellAlerts(client, NOW)).resolves.toBe(1);

    expect(tables.swell_event_alerts.map(({ id }) => id)).toEqual(["reached"]);
    expect(tables.swell_event_user_state.map(({ event_key: key }) => key)).toEqual([`${BEACH_ID}:reached`]);
  });

  it("keeps a redundant alert whose swell peaked before the user's today, so a stale swell never re-sends", async () => {
    // NOW is 10:00 on 2026-09-18 in Los Angeles and 07:00 on 2026-09-19 in Kiritimati.
    const past = { ...alert("past", "cancelled", "skipped_redundant"), peak_date: "2026-09-17" };
    const today = { ...alert("today", "cancelled", "skipped_redundant"), peak_date: "2026-09-18" };
    const pastThere = {
      ...alert("past-there", "cancelled", "skipped_redundant"),
      peak_date: "2026-09-18",
      profiles: { timezone: "Pacific/Kiritimati" },
    };
    const tables: Record<string, Row[]> = {
      swell_event_alerts: [past, today, pastThere],
      swell_event_user_state: [pin("past", null), pin("today", null), pin("past-there", null)],
    };
    const { client } = memoryClient(tables);

    await expect(releaseRedundantSwellAlerts(client, NOW)).resolves.toBe(1);

    expect(tables.swell_event_alerts.map(({ id }) => id)).toEqual(["past", "past-there"]);
    expect(tables.swell_event_user_state.map(({ event_key: key }) => key)).toEqual([
      `${BEACH_ID}:past`,
      `${BEACH_ID}:past-there`,
    ]);
  });

  it("finds the pin by the row's event_key when the payload has none", async () => {
    const released = { ...alert("bare", "cancelled", "skipped_redundant"), event_key: `${BEACH_ID}:bare`, payload: {} };
    const followedUp = { ...alert("told", "cancelled", "skipped_redundant"), event_key: `${BEACH_ID}:told`, payload: {} };
    const tables: Record<string, Row[]> = {
      swell_event_alerts: [released, followedUp],
      swell_event_user_state: [pin("bare", null), pin("told", "2026-09-17T18:00:00.000Z")],
    };
    const { client } = memoryClient(tables);

    await expect(releaseRedundantSwellAlerts(client, NOW)).resolves.toBe(1);

    expect(tables.swell_event_alerts.map(({ id }) => id)).toEqual(["told"]);
    expect(tables.swell_event_user_state.map(({ event_key: key }) => key)).toEqual([`${BEACH_ID}:told`]);
  });

  it("throws when the read fails", async () => {
    const failing = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({ gte: async () => ({ data: null, error: { message: "permission denied" } }) }),
          }),
        }),
      }),
    } as unknown as SupabaseClient<Database>;

    await expect(releaseRedundantSwellAlerts(failing, NOW)).rejects.toThrow("permission denied");
  });
});
