/**
 * @jest-environment node
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { capNearbyPool, type PoolBeach } from "@/lib/alerts/user-pool";
import type { Database } from "@/types/database";
import titlePool from "@/lib/notifications/copy/surf-titles.v1.json";
import { selectTitle } from "@/lib/notifications/copy/select-title";
import {
  loadSwellAlertProfiles,
  orderSwellCandidatesForTomorrow,
  runSwellAlertCron,
  type SwellAlertDeps,
  type SwellAlertPoolEvaluation,
  type SwellAlertProfile,
} from "@/lib/cron/swell-alert-runner";
import type { PushRegionStory } from "@/lib/alerts/swell-outlook/first-sighting";
import type { RankDay } from "@/lib/cron/daily-call-runner";
import type {
  CanonicalWeekScoutResponse,
  WeekScoutDayResponse,
  WeekScoutWindowResponse,
} from "@/lib/services/discovery/week-scout";
import { beachSwellEvent } from "@/__tests__/helpers/swell-events";
import { expectConsoleErrors } from "@/__tests__/setup/test-utils";

jest.mock("@/lib/notifications/copy/select-title", () => {
  const actual = jest.requireActual("@/lib/notifications/copy/select-title");
  return { ...actual, selectTitle: jest.fn(actual.selectTitle) };
});
// The swell_story_push switch is a database row; these pushes are today's text, with it off.
jest.mock("@/lib/flags/swell-story", () => ({ isSwellStoryPushEnabled: jest.fn(async () => false), isSwellStoryCardEnabled: jest.fn(async () => false) }));

const NOW = new Date("2026-09-18T00:00:00.000Z");
const USER_ID = "73040cff-afe9-4fa0-a874-2016203fc015";

function profile(
  overrides: Partial<SwellAlertProfile> = {},
): SwellAlertProfile {
  return {
    id: USER_ID,
    timezone: "America/Los_Angeles",
    homeBeachId: "11111111-1111-4111-8111-111111111111",
    location: { lat: 32.75, lon: -117.25 },
    maxDriveMinutes: 45,
    experienceLevel: "advanced",
    notifPushEnabled: true,
    notifSwellAlerts: true, notifForecastAlerts: false,
    ...overrides,
  };
}

function evaluation(peakHeightFt = 6): SwellAlertPoolEvaluation {
  const beachIds = [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
    "33333333-3333-4333-8333-333333333333",
  ];

  return {
    history: [
      { localDate: "2026-09-14", bestScore: 52, go: false },
      { localDate: "2026-09-15", bestScore: 58, go: false },
      { localDate: "2026-09-16", bestScore: 61, go: false },
    ],
    candidates: beachIds.map((id, index) => ({
      beach: {
        id,
        name: ["Blacks", "Scripps", "Osprey"][index],
        shortName: null,
        slug: ["blacks", "scripps", "osprey"][index],
        state: "CA",
      },
      event: beachSwellEvent({
        beachId: id,
        eventKey: `${id}:NW:2026-09-20`,
        peakFaceHeightFt: index === 0 ? peakHeightFt : peakHeightFt - index,
        periodS: 17 - index,
        peakOffshoreHeightFt: 4.5 - index,
        peakAt: `2026-09-20T${String(15 + index).padStart(2, "0")}:00:00.000Z`,
      }),
      arrivalDate: "2026-09-18",
      peakDate: "2026-09-20",
      peakScore: 82 - index,
      peakVerdict: "go" as const,
      serious: index === 0 && peakHeightFt >= 8,
      awarenessSignal: "forecast_trend" as const,
      officialEvidenceRefs: [],
    })),
  };
}

function dependencies(
  overrides: Partial<SwellAlertDeps> = {},
): SwellAlertDeps {
  return {
    isEnabled: jest.fn(() => true),
    isUserAllowed: jest.fn(() => true),
    loadProfiles: jest.fn(async () => [profile()]),
    evaluatePool: jest.fn(async () => evaluation()),
    loadAlertState: jest.fn(async () => ({
      eventExists: false,
      lastAlertAt: null,
      recentTitleIds: [],
      recentFilmCount: 0,
    })),
    insertAlert: jest.fn(async () => ({ id: "alert-1" })),
    enqueue: jest.fn(async () => ({ enqueued: true as const, eventId: "event-1" })),
    markAlertEnqueued: jest.fn(async () => undefined),
    recordForecast: jest.fn(async () => ({ inserted: true })),
    resolveHeldBeaches: jest.fn(async () => new Map()),
    isSurfSlotTaken: jest.fn(async () => false),
    releaseRedundantAlerts: jest.fn(async () => 0),
    ...overrides,
  };
}

describe("runSwellAlertCron", () => {
  it("overlaps up to four profile evaluations and keeps processing after a failure", async () => {
    const eligible = Array.from({ length: 9 }, (_, index) => profile({ id: `eligible-${index}` }));
    const disabled = profile({ id: "disabled", notifSwellAlerts: false });
    const wrongHour = profile({ id: "wrong-hour", timezone: "Pacific/Honolulu" });
    const failedUser = eligible[0].id;
    let active = 0;
    let peak = 0;
    const evaluatePool = jest.fn(async ({ id }: SwellAlertProfile) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise<void>((resolve) => setImmediate(resolve));
      active -= 1;
      if (id === failedUser) throw new Error("pool read failed");
      return evaluation();
    });
    const deps = dependencies({
      loadProfiles: jest.fn(async () => [disabled, ...eligible, wrongHour]),
      evaluatePool,
    });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expectConsoleErrors([/\[swell-alert\] Error processing eligible-0:.*pool read failed/]);
    expect(peak).toBe(4);
    expect(evaluatePool.mock.calls.map(([user]) => user.id)).toEqual(eligible.map(({ id }) => id));
    expect(result).toMatchObject({
      evaluated: 11, sent: 8, errors: 1,
      skippedCounts: { disabled_preferences: 1, not_send_hour: 1 },
    });
    const recipients = jest.mocked(deps.enqueue).mock.calls.map(([args]) => args.recipientUserId);
    expect(recipients.sort()).toEqual(eligible.slice(1).map(({ id }) => id));
  });

  it("skips a swell event already recorded yesterday", async () => {
    const deps = dependencies({
      loadAlertState: jest.fn(async () => ({
        eventExists: true,
        lastAlertAt: "2026-09-17T00:00:00.000Z",
        recentTitleIds: [],
        recentFilmCount: 0,
      })),
    });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.skippedCounts.event_exists).toBe(1);
    expect(deps.insertAlert).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it("enforces the 7-day user cooldown across different events", async () => {
    const deps = dependencies({
      loadAlertState: jest.fn(async () => ({
        eventExists: false,
        lastAlertAt: "2026-09-13T00:00:00.000Z",
        recentTitleIds: ["s09"],
        recentFilmCount: 0,
      })),
    });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.skippedCounts.cooldown_7d).toBe(1);
    expect(deps.insertAlert).not.toHaveBeenCalled();
  });

  it("names the user's board and an NWS hazard in the body", async () => {
    const pool = evaluation();
    pool.candidates[0] = { ...pool.candidates[0], boardName: "7'2", hazard: "high_rip_current" };
    const deps = dependencies({ evaluatePool: jest.fn(async () => pool) });

    await runSwellAlertCron({ now: NOW, deps });

    const { body } = (deps.enqueue as jest.Mock).mock.calls[0][0].payload;
    expect(body).toContain("Your call: Blacks, grab your 7'2.");
    expect(body).toMatch(/Rip current statement in effect\.$/);
  });

  it("states the daily call's window and what closes it", async () => {
    const pool = evaluation();
    pool.candidates[0] = {
      ...pool.candidates[0],
      boardName: "7'2",
      window: {
        start: "2026-09-20T15:00:00.000Z",
        end: "2026-09-20T18:00:00.000Z",
        minutes: 180,
        drivers: [{ kind: "wind", edge: "end", at: "2026-09-20T19:00:00.000Z", approximate: false, label: "onshore" }],
      },
    };
    const deps = dependencies({ evaluatePool: jest.fn(async () => pool) });

    await runSwellAlertCron({ now: NOW, deps });

    const { body } = (deps.enqueue as jest.Mock).mock.calls[0][0].payload;
    expect(body).toContain("Your call: Blacks Sunday 8–11 AM, grab your 7'2. Best before the wind picks up around 12 PM.");
  });

  it("uses only serious title copy for a nine-foot peak", async () => {
    const deps = dependencies({
      evaluatePool: jest.fn(async () => evaluation(9)),
    });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.sent).toBe(1);
    expect(deps.enqueue).toHaveBeenCalledTimes(1);
    const enqueueArg = jest.mocked(deps.enqueue).mock.calls[0][0];
    const payload = enqueueArg.payload as {
      beaches: Array<{ beach_id: string; beach_name: string; rank: number }>;
      event_key: string;
      rarity: string;
      title_id: string;
      title: string;
    };
    const entry = titlePool.swell.find(({ id }) => id === payload.title_id);
    expect(entry?.tags).toContain("serious");
    expect(payload.title).not.toContain("NOW FIRING");
    expect(payload.beaches).toHaveLength(3);
    expect(payload.rarity).toBe("Best in 6 days");
    expect(enqueueArg.dedupeKey).toBe(
      `swell_watch:${USER_ID}:${payload.event_key}`,
    );
    expect(deps.markAlertEnqueued).toHaveBeenCalledWith("alert-1", "event-1");
  });

  it("describes a Hawaii peak in the beach's afternoon for a Pacific-profile user", async () => {
    const pool = evaluation();
    const beach = { ...pool.candidates[0].beach, state: "HI", timezone: "Pacific/Honolulu" };
    pool.candidates[0] = {
      ...pool.candidates[0],
      beach,
      event: { ...pool.candidates[0].event, peakAt: "2026-09-19T00:00:00.000Z" },
      peakDate: "2026-09-18",
    };
    const deps = dependencies({ evaluatePool: jest.fn(async () => pool) });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.sent).toBe(1);
    const payload = jest.mocked(deps.enqueue).mock.calls[0][0].payload;
    expect(payload?.body).toMatch(/peak:? Friday afternoon/i);
  });

  it("uses the beach's day and window hours while retaining the user-zone state date", async () => {
    const pool = evaluation();
    const beach = { ...pool.candidates[0].beach, state: "HI", timezone: "Pacific/Honolulu" };
    pool.candidates[0] = {
      ...pool.candidates[0],
      beach,
      event: { ...pool.candidates[0].event, peakAt: "2026-09-19T08:00:00.000Z" },
      peakDate: "2026-09-19",
      window: {
        start: "2026-09-19T06:00:00.000Z",
        end: "2026-09-19T09:00:00.000Z",
        minutes: 180,
        drivers: [{ kind: "wind", edge: "end", at: "2026-09-19T10:00:00.000Z", approximate: false, label: "onshore" }],
      },
    };
    const deps = dependencies({ evaluatePool: jest.fn(async () => pool) });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.sent).toBe(1);
    const payload = jest.mocked(deps.enqueue).mock.calls[0][0].payload;
    expect(payload?.body).toContain("Your call: Blacks Friday 8–11 PM. Best before the wind picks up around 12 AM.");
    expect(payload?.body).toMatch(/peak:? Friday evening/i);
    expect(payload?.peak_date).toBe("2026-09-19");
    expect(deps.insertAlert).toHaveBeenCalledWith(expect.objectContaining({ peakDate: "2026-09-19" }));
  });

  it("labels a Saturday Hawaii session separately from a Friday evening peak for a New York user", async () => {
    const pool = evaluation();
    const beach = { ...pool.candidates[0].beach, state: "HI", timezone: "Pacific/Honolulu" };
    pool.candidates[0] = {
      ...pool.candidates[0],
      beach,
      event: { ...pool.candidates[0].event, peakAt: "2026-09-19T04:00:00.000Z" },
      peakDate: "2026-09-19",
      window: {
        start: "2026-09-19T16:20:00.000Z",
        end: "2026-09-19T20:00:00.000Z",
        minutes: 220,
        drivers: [],
      },
    };
    const deps = dependencies({
      loadProfiles: jest.fn(async () => [profile({ timezone: "America/New_York" })]),
      evaluatePool: jest.fn(async () => pool),
    });

    const result = await runSwellAlertCron({ now: new Date("2026-09-17T21:00:00.000Z"), deps });

    expect(result.sent).toBe(1);
    const payload = jest.mocked(deps.enqueue).mock.calls[0][0].payload;
    expect(payload?.body).toContain("Your call: Blacks Saturday 6:20–10 AM.");
    expect(payload?.body).toMatch(/peak:? Friday evening/i);
    expect(payload?.peak_date).toBe("2026-09-19");
  });

  describe("when rotation has used every swell title", () => {
    const exhausted = (): Partial<SwellAlertDeps> => ({
      loadAlertState: jest.fn(async () => ({
        eventExists: false,
        lastAlertAt: null,
        recentTitleIds: titlePool.swell.map(({ id }) => id),
        recentFilmCount: 0,
      })),
    });

    it("sends the swell facts under the fallback title, with the hazard after them", async () => {
      const pool = evaluation();
      pool.candidates[0] = { ...pool.candidates[0], hazard: "high_rip_current" };
      const deps = dependencies({ ...exhausted(), evaluatePool: jest.fn(async () => pool) });

      const result = await runSwellAlertCron({ now: NOW, deps });

      expect(result.sent).toBe(1);
      const { title, body, title_id } = jest.mocked(deps.enqueue).mock.calls[0][0].payload as {
        title: string;
        body: string;
        title_id: string;
      };
      expect(title_id).toBe("fallback");
      expect(title).toMatch(/^Swell peaks /);
      expect(body).toMatch(/^\S/);
      expect(body).toContain("@");
      expect(body).toMatch(/Rip current statement in effect\.$/);
      expect(body).not.toMatch(/^Rip current/);
    });

    it("still sends without a hazard instead of losing the alert to an empty body", async () => {
      const deps = dependencies(exhausted());

      const result = await runSwellAlertCron({ now: NOW, deps });

      expect(result.sent).toBe(1);
      expect(result.errors).toBe(0);
      const { body } = jest.mocked(deps.enqueue).mock.calls[0][0].payload as { body: string };
      expect(body.length).toBeGreaterThan(0);
    });
  });

  it("records swell_no_copy and sends nothing when the title pool yields no body", async () => {
    jest.mocked(selectTitle).mockReturnValueOnce({
      id: "fallback",
      title: "Swell peaks Friday",
      body: "",
      fallback: true,
    });
    const pool = evaluation();
    pool.candidates[0] = { ...pool.candidates[0], hazard: "high_surf" };
    const deps = dependencies({ evaluatePool: jest.fn(async () => pool) });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.skippedCounts.swell_no_copy).toBe(1);
    expect(result.errors).toBe(0);
    expect(deps.insertAlert).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it("does not count an unrelated enqueue failure as swell_no_copy", async () => {
    const deps = dependencies({
      enqueue: jest.fn(async () => ({ enqueued: false as const, reason: "internal_error" as const, message: "boom" })),
    });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.skippedCounts.swell_no_copy).toBeUndefined();
  });

  it("selects weekday title copy for a Friday beach peak whose user-zone date is Saturday", async () => {
    const pool = evaluation();
    const beach = { ...pool.candidates[0].beach, state: "HI", timezone: "Pacific/Honolulu" };
    pool.candidates[0] = {
      ...pool.candidates[0],
      beach,
      event: { ...pool.candidates[0].event, peakAt: "2026-09-19T04:00:00.000Z" },
      peakDate: "2026-09-19",
    };
    const availableTitleIds = new Set(["s17", "s23"]);
    const deps = dependencies({
      loadProfiles: jest.fn(async () => [profile({ timezone: "America/New_York" })]),
      evaluatePool: jest.fn(async () => pool),
      loadAlertState: jest.fn(async () => ({
        eventExists: false,
        lastAlertAt: null,
        recentTitleIds: titlePool.swell.filter(({ id }) => !availableTitleIds.has(id)).map(({ id }) => id),
        recentFilmCount: 0,
      })),
    });

    const result = await runSwellAlertCron({ now: new Date("2026-09-17T21:00:00.000Z"), deps });

    expect(result.sent).toBe(1);
    expect(jest.mocked(deps.enqueue).mock.calls[0][0].payload).toMatchObject({
      title_id: "s23",
      title: "A good workday at Blacks",
      peak_date: "2026-09-19",
    });
  });

  it("skips users before their local 17:00 send hour", async () => {
    const deps = dependencies();
    const result = await runSwellAlertCron({
      now: new Date("2026-09-17T23:00:00.000Z"),
      deps,
    });

    expect(result.skippedCounts.not_send_hour).toBe(1);
    expect(deps.evaluatePool).not.toHaveBeenCalled();
  });
});

describe("runSwellAlertCron go rule and verification record", () => {
  function enqueuedPayload(deps: SwellAlertDeps): {
    beaches: Array<{ beach_id: string; beach_name: string; rank: number }>;
    event_key: string;
    rarity: string;
  } {
    return jest.mocked(deps.enqueue).mock.calls[0][0].payload as {
      beaches: Array<{ beach_id: string; beach_name: string; rank: number }>;
      event_key: string;
      rarity: string;
    };
  }

  it("holds a peak scoring above the old 70 threshold when the canonical verdict is not go", async () => {
    const pool = evaluation();
    const deps = dependencies({
      evaluatePool: jest.fn(async () => ({
        ...pool,
        candidates: pool.candidates.map((candidate) => ({
          ...candidate,
          peakVerdict: "maybe" as const,
        })),
      })),
    });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(pool.candidates[0].peakScore).toBeGreaterThanOrEqual(70);
    expect(result.skippedCounts.not_rare).toBe(1);
    expect(deps.insertAlert).not.toHaveBeenCalled();
    expect(deps.recordForecast).not.toHaveBeenCalled();
  });

  it("sends a peak scoring below the old 70 threshold when the canonical verdict is go", async () => {
    const pool = evaluation();
    const deps = dependencies({
      evaluatePool: jest.fn(async () => ({
        ...pool,
        candidates: pool.candidates.map((candidate, index) => ({
          ...candidate,
          peakScore: 65 - index,
        })),
      })),
    });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.sent).toBe(1);
    expect(enqueuedPayload(deps).rarity).toBe("Best in 6 days");
  });

  it("sends when only one beach qualifies", async () => {
    const pool = evaluation();
    const deps = dependencies({
      evaluatePool: jest.fn(async () => ({
        ...pool,
        candidates: pool.candidates.slice(0, 1),
      })),
    });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.errors).toBe(0);
    expect(result.sent).toBe(1);
    expect(enqueuedPayload(deps).beaches).toEqual([{
      beach_id: "11111111-1111-4111-8111-111111111111",
      beach_name: "Blacks",
      rank: 1,
    }]);
  });

  it("records the lead beach forecast once, after the alert row and before the push", async () => {
    const deps = dependencies();

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.sent).toBe(1);
    expect(result.verificationRecordFailures).toBe(0);
    expect(deps.recordForecast).toHaveBeenCalledTimes(1);
    expect(enqueuedPayload(deps).event_key).toBe("11111111-1111-4111-8111-111111111111:NW:2026-09-20");
    expect(deps.recordForecast).toHaveBeenCalledWith({
      eventKey: "11111111-1111-4111-8111-111111111111:NW:2026-09-20",
      beachId: "11111111-1111-4111-8111-111111111111",
      source: "alert",
      detectorVersion: "swell-events.v1",
      issuedAt: "2026-09-18T00:00:00.000Z",
      arrivalAt: "2026-09-18T15:00:00.000Z",
      peakAt: "2026-09-20T15:00:00.000Z",
      fadeAt: "2026-09-21T07:00:00.000Z",
      peakOffshoreHeightFt: 4.5,
      peakFaceHeightFt: 6,
      peakPeriodS: 17,
      directionDeg: 315,
    });
    const [insertOrder] = jest.mocked(deps.insertAlert).mock.invocationCallOrder;
    const [recordOrder] = jest.mocked(deps.recordForecast).mock.invocationCallOrder;
    const [enqueueOrder] = jest.mocked(deps.enqueue).mock.invocationCallOrder;
    expect(insertOrder).toBeLessThan(recordOrder);
    expect(recordOrder).toBeLessThan(enqueueOrder);
  });

  it("still sends when the verification record fails", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const deps = dependencies({
      recordForecast: jest.fn(async () => {
        throw new Error("relation swell_event_verifications does not exist");
      }),
    });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.sent).toBe(1);
    expect(result.errors).toBe(0);
    expect(result.verificationRecordFailures).toBe(1);
    expect(deps.markAlertEnqueued).toHaveBeenCalledWith("alert-1", "event-1");
    error.mockRestore();
  });

  it("does not record a forecast when the alert row already exists", async () => {
    const deps = dependencies({ insertAlert: jest.fn(async () => null) });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.skippedCounts.event_exists).toBe(1);
    expect(deps.recordForecast).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
  });
});

describe("held beaches on the legacy swell path", () => {
  it("leads with the best clear beach and never names a held one", async () => {
    const blacks = "11111111-1111-4111-8111-111111111111";
    const deps = dependencies({
      resolveHeldBeaches: jest.fn(async ({ candidates }) => new Map(candidates
        .filter((candidate) => candidate.beachId === blacks)
        .map((candidate) => [candidate.candidateId, "water_quality_hold" as const]))),
    });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(deps.resolveHeldBeaches).toHaveBeenCalledWith(expect.objectContaining({
      profileExperience: "advanced",
      asOf: NOW,
    }));
    expect(result.sent).toBe(1);
    expect(result.skippedCounts.held_water_quality_hold).toBe(1);
    const payload = jest.mocked(deps.enqueue).mock.calls[0][0].payload as {
      beach_id: string;
      beaches: Array<{ beach_id: string; rank: number }>;
    };
    expect(payload.beach_id).toBe("22222222-2222-4222-8222-222222222222");
    expect(payload.beaches.map(({ beach_id }) => beach_id)).toEqual([
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
    ]);
  });
});

describe("Daily Call ownership on the legacy swell path", () => {
  const originalEnv = { ...process.env };
  beforeEach(() => {
    process.env.DAILY_CALL_ENABLED = "true";
    process.env.DAILY_CALL_USER_ALLOWLIST = "";
  });
  afterEach(() => { process.env = { ...originalEnv }; });

  it.each([true, false])("handles a same-day peak (Daily Call recipient: %s)", async (recipient) => {
    const pool = evaluation();
    pool.candidates = pool.candidates.map((candidate) => ({
      ...candidate, arrivalDate: "2026-09-18", peakDate: "2026-09-17",
      event: { ...candidate.event, peakAt: "2026-09-18T01:00:00.000Z" },
    }));
    const deps = dependencies({
      loadProfiles: jest.fn(async () => [profile({ notifForecastAlerts: recipient })]),
      evaluatePool: jest.fn(async () => pool),
    });
    const summary = await runSwellAlertCron({ now: NOW, deps });
    expect(deps.enqueue).toHaveBeenCalledTimes(recipient ? 0 : 1);
    expect(deps.insertAlert).toHaveBeenCalledTimes(recipient ? 0 : 1);
    expect(summary.skippedCounts.skipped_daily_call_owns_today ?? 0).toBe(recipient ? 1 : 0);
  });

  it("still sends a days-ahead peak to a Daily Call recipient", async () => {
    const deps = dependencies({ loadProfiles: jest.fn(async () => [profile({ notifForecastAlerts: true })]) });
    const summary = await runSwellAlertCron({ now: NOW, deps });
    expect(summary.sent).toBe(1);
    expect(deps.enqueue).toHaveBeenCalledTimes(1);
  });
});

describe("swell alerts away from home", () => {
  const homeBeach = { lat: 32.749, lon: -117.255, timezone: "America/Los_Angeles" };
  const philadelphia = { lat: 39.95, lon: -75.17, timezone: "America/New_York" };
  const carlsbad = { lat: 33.15, lon: -117.35, timezone: "America/Los_Angeles" };

  async function loadWithFix(fix: { lat: number; lon: number; timezone: string }, ageHours: number): Promise<SwellAlertProfile> {
    const row = {
      id: USER_ID, timezone: "America/Los_Angeles", home_beach_id: profile().homeBeachId, home_beach: homeBeach,
      max_drive_minutes: 45, experience_level: "advanced",
      notif_push_enabled: true, notif_swell_alerts: true, notif_forecast_alerts: false,
      user_location_snapshots: [{ ...fix, captured_at: new Date(NOW.getTime() - ageHours * 3_600_000).toISOString() }],
    };
    const select = jest.fn(() => ({ is: async () => ({ data: [row], error: null }) }));
    const client = { from: jest.fn(() => ({ select })) } as unknown as SupabaseClient<Database>;
    const [loaded] = await loadSwellAlertProfiles(client, NOW);
    return loaded;
  }

  it("skips a traveler whose stale fix is far from home before any per-user I/O", async () => {
    const loaded = await loadWithFix(philadelphia, 48);
    expect(loaded.anchorSource).toBe("home");
    const deps = dependencies({ loadProfiles: jest.fn(async () => [loaded]) });
    const summary = await runSwellAlertCron({ now: NOW, deps });
    expect(summary.skippedCounts.away_from_home).toBe(1);
    expect(deps.evaluatePool).not.toHaveBeenCalled();
    expect(deps.loadAlertState).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it.each([
    ["a stale fix within 100 miles", carlsbad, 48],
    ["a far fix older than 72 hours", philadelphia, 73],
  ])("still ranks around home for %s", async (_label, fix, ageHours) => {
    const loaded = await loadWithFix(fix, ageHours);
    expect(loaded).toEqual(expect.objectContaining({
      anchorSource: "home", awayFromHome: false, location: { lat: homeBeach.lat, lon: homeBeach.lon },
    }));
    const deps = dependencies({ loadProfiles: jest.fn(async () => [loaded]) });
    const summary = await runSwellAlertCron({ now: NOW, deps });
    expect(summary.skippedCounts.away_from_home).toBeUndefined();
    expect(deps.evaluatePool).toHaveBeenCalledWith(loaded, NOW);
    expect(summary.sent).toBe(1);
  });

  it("anchors on a fresh far fix instead of skipping", async () => {
    const loaded = await loadWithFix(philadelphia, 2);
    expect(loaded).toEqual(expect.objectContaining({
      anchorSource: "location", awayFromHome: false, location: { lat: philadelphia.lat, lon: philadelphia.lon },
    }));
    const deps = dependencies({ loadProfiles: jest.fn(async () => [loaded]) });
    const summary = await runSwellAlertCron({ now: NOW, deps });
    expect(summary.skippedCounts.away_from_home).toBeUndefined();
    expect(deps.evaluatePool).toHaveBeenCalledWith(loaded, NOW);
  });
});

describe("swell alert shared ranking", () => {
  function rankingResponse(beachId: string, rankedBeachIds: string[]): CanonicalWeekScoutResponse {
    const pick = {
      id: "tomorrow-pick",
      beachId,
      start: "2026-09-18T15:00:00.000Z",
      end: "2026-09-18T18:00:00.000Z",
      displayWindowStart: "2026-09-18T15:00:00.000Z",
      displayWindowEnd: "2026-09-18T18:00:00.000Z",
      conditionScore: 85,
      rankedSpots: rankedBeachIds.map((id) => ({ beachId: id })),
    } as WeekScoutWindowResponse;
    const day: WeekScoutDayResponse = {
      localDate: "2026-09-18",
      bestWindowId: pick.id,
      bestDayWindow: pick,
      windows: [pick],
      exclusionReasons: [],
    };
    return { days: [day] } as CanonicalWeekScoutResponse;
  }

  function sharedEvaluation(): SwellAlertPoolEvaluation {
    const pool = evaluation();
    return { ...pool, poolBeachIds: pool.candidates.map(({ beach }) => beach.id), anchor: profile().location };
  }

  function payload(deps: SwellAlertDeps): {
    beach_id: string;
    body: string;
    beaches: Array<{ beach_id: string; rank: number }>;
  } {
    return jest.mocked(deps.enqueue).mock.calls[0][0].payload as ReturnType<typeof payload>;
  }

  it.each([13, 23, 24, 25])("passes the swell runner's 24-hour anchor for a %s-hour fix", async (ageHours) => {
    const homeBeach = { lat: 32.89, lon: -117.25, timezone: "America/Los_Angeles" };
    const location = { lat: 33.15, lon: -117.35, timezone: "America/Los_Angeles",
      captured_at: new Date(NOW.getTime() - ageHours * 3_600_000).toISOString() };
    const select = jest.fn(() => ({ is: async () => ({ data: [{
      id: USER_ID, home_beach_id: profile().homeBeachId, home_beach: homeBeach,
      user_location_snapshots: [location], preferred_session_time: "morning",
    }], error: null }) }));
    const client = { from: jest.fn(() => ({ select })) } as unknown as SupabaseClient<Database>;
    const [loaded] = await loadSwellAlertProfiles(client, NOW);
    const anchor = ageHours <= 24 ? { lat: location.lat, lon: location.lon } : { lat: homeBeach.lat, lon: homeBeach.lon };
    expect(loaded.location).toEqual(anchor);
    expect(loaded.anchorSource).toBe(ageHours <= 24 ? "location" : "home");
    const pool = { ...sharedEvaluation(), anchor: loaded.location };
    const rankDay = jest.fn(async () => rankingResponse(pool.candidates[2].beach.id, []));
    await orderSwellCandidatesForTomorrow({ profile: loaded, evaluation: pool, now: NOW, rankDay, usesSharedRanking: () => true });
    expect(rankDay).toHaveBeenCalledWith(expect.objectContaining({ anchor, sessionTime: "morning" }));
    expect(select).toHaveBeenCalledWith(expect.stringContaining("preferred_session_time"));
  });

  it("ranks the evaluation's supplied pool IDs, including beaches with no swell event", async () => {
    const pool = sharedEvaluation();
    pool.poolBeachIds = [...pool.poolBeachIds!, ...Array.from({ length: 60 }, (_, index) => `no-event-${index}`)];
    const rankDay = jest.fn(async () => rankingResponse("no-event-59", []));
    const ordered = await orderSwellCandidatesForTomorrow({
      profile: profile(), evaluation: pool, now: NOW, rankDay, usesSharedRanking: () => true,
    });
    expect(rankDay).toHaveBeenCalledWith(expect.objectContaining({ poolBeachIds: pool.poolBeachIds }));
    expect(ordered).toEqual(pool.candidates);
  });

  it("passes a distant beginner beach through the capped pool IDs", async () => {
    const pool = sharedEvaluation();
    const nearby: PoolBeach[] = Array.from({ length: 50 }, (_, index) => ({
      beach: { id: `near-${index}`, skill_level: "intermediate" } as PoolBeach["beach"],
      relation: "nearby",
      distanceMiles: index + 1,
    }));
    const beginner: PoolBeach = {
      beach: { id: "beginner-far", skill_level: "beginner" } as PoolBeach["beach"],
      relation: "nearby",
      distanceMiles: 51,
    };
    pool.poolBeachIds = capNearbyPool([...nearby, beginner], { cap: 50, experienceLevel: "beginner" })
      .pool.map(({ beach }) => beach.id);
    const rankDay = jest.fn(async () => rankingResponse(beginner.beach.id, []));

    await orderSwellCandidatesForTomorrow({
      profile: profile({ experienceLevel: "beginner" }), evaluation: pool, now: NOW,
      rankDay, usesSharedRanking: () => true,
    });

    expect(pool.poolBeachIds).toContain(beginner.beach.id);
    expect(rankDay).toHaveBeenCalledWith(expect.objectContaining({ poolBeachIds: pool.poolBeachIds }));
  });

  it("withholds the shared lead and held chips through main's push resolver", async () => {
    const pool = sharedEvaluation();
    const [clear, picked, heldOption] = pool.candidates;
    const resolveHeldBeaches = jest.fn<ReturnType<SwellAlertDeps["resolveHeldBeaches"]>,
      Parameters<SwellAlertDeps["resolveHeldBeaches"]>>(async ({ candidates }) => new Map(candidates
        .filter((value) => value.beachId !== clear.beach.id)
        .map((value) => [value.candidateId, "water_quality_hold" as const])));
    const deps = dependencies({
      evaluatePool: jest.fn(async () => pool), usesSharedRanking: () => true,
      rankDay: jest.fn(async () => rankingResponse(picked.beach.id, [heldOption.beach.id, clear.beach.id])),
      resolveHeldBeaches,
    });
    const result = await runSwellAlertCron({ now: NOW, deps });
    expect(result).toMatchObject({ sent: 1, errors: 0, skippedCounts: { held_water_quality_hold: 2 } });
    expect(resolveHeldBeaches).toHaveBeenCalledWith({
      candidates: [picked, heldOption, clear].map((candidate, index) => ({
        candidateId: `swell:${index}`, beachId: candidate.beach.id,
        startsAt: candidate.event.peakAt,
        endsAt: new Date(Date.parse(candidate.event.peakAt) + 3_600_000).toISOString(),
      })),
      profileExperience: "advanced", asOf: NOW,
    });
    expect(payload(deps).beach_id).toBe(clear.beach.id);
    expect(payload(deps).beaches).toEqual([{ beach_id: clear.beach.id, beach_name: clear.beach.name, rank: 1 }]);
    expect(payload(deps).body).not.toContain(picked.beach.name);
    expect(payload(deps).body).not.toContain(heldOption.beach.name);
  });

  it("leads with the pick instead of the peak-score winner throughout the alert", async () => {
    const pool = sharedEvaluation();
    const [highest, picked, third] = pool.candidates;
    const rankDay = jest.fn<ReturnType<RankDay>, Parameters<RankDay>>(async () => (
      rankingResponse(picked.beach.id, [third.beach.id, highest.beach.id])
    ));
    const deps = dependencies({
      evaluatePool: jest.fn(async () => pool),
      loadProfiles: jest.fn(async () => [profile({ preferredSessionTime: "morning" })]),
      usesSharedRanking: () => true,
      rankDay,
    });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.sent).toBe(1);
    expect(result.candidates).toBe(3);
    expect(rankDay).toHaveBeenCalledTimes(1);
    expect(rankDay).toHaveBeenCalledWith({
      userId: USER_ID, poolBeachIds: pool.poolBeachIds, timezone: "America/Los_Angeles",
      localDate: "2026-09-18", sessionTime: "morning", anchor: pool.anchor, driveRadiusMiles: 22.5,
    });
    expect(payload(deps).beach_id).toBe(picked.beach.id);
    expect(payload(deps).beaches).toEqual([picked, third, highest].map((candidate, index) => ({
      beach_id: candidate.beach.id, beach_name: candidate.beach.name, rank: index + 1,
    })));
    expect(payload(deps).body).toContain("Your call: Scripps.");
    expect(deps.insertAlert).toHaveBeenCalledWith(expect.objectContaining({
      leadBeachId: picked.beach.id, eventKey: picked.event.eventKey,
    }));
    expect(deps.recordForecast).toHaveBeenCalledWith(expect.objectContaining({ beachId: picked.beach.id }));
  });

  it("uses ranked spots when the pick has no swell, then preserves peak-score order", async () => {
    const pool = sharedEvaluation();
    const [highest, second, third] = pool.candidates;
    pool.candidates = [second, third, highest];
    const deps = dependencies({
      evaluatePool: jest.fn(async () => pool),
      usesSharedRanking: () => true,
      rankDay: jest.fn(async () => rankingResponse("no-swell-pick", ["no-swell-spot", third.beach.id])),
    });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.sent).toBe(1);
    expect(payload(deps).beach_id).toBe(third.beach.id);
    expect(payload(deps).beaches.map(({ beach_id }) => beach_id)).toEqual([
      third.beach.id, highest.beach.id, second.beach.id,
    ]);
  });

  it("warns once with the user and still sends in peak-score order when ranking fails", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const pool = sharedEvaluation();
    const failure = new Error("ranking unavailable");
    const rankDay = jest.fn(async () => { throw failure; });
    const deps = dependencies({
      evaluatePool: jest.fn(async () => pool), usesSharedRanking: () => true, rankDay,
    });
    try {
      const result = await runSwellAlertCron({ now: NOW, deps });

      expect(result.sent).toBe(1);
      expect(result.errors).toBe(0);
      expect(rankDay).toHaveBeenCalledTimes(1);
      expect(payload(deps).beaches.map(({ beach_id }) => beach_id)).toEqual(pool.poolBeachIds);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(USER_ID), failure);
    } finally {
      warn.mockRestore();
    }
  });

  it("never ranks when the flag dependency is off", async () => {
    const pool = sharedEvaluation();
    const rankDay = jest.fn(async () => rankingResponse(pool.candidates[2].beach.id, []));
    const deps = dependencies({
      evaluatePool: jest.fn(async () => pool), usesSharedRanking: () => false, rankDay,
    });

    const result = await runSwellAlertCron({ now: NOW, deps });

    expect(result.sent).toBe(1);
    expect(rankDay).not.toHaveBeenCalled();
    expect(payload(deps).beaches.map(({ beach_id }) => beach_id)).toEqual(pool.poolBeachIds);
  });

  it("defaults to the real flag and never ranks when CALL_SHARED_RANKING_ENABLED is unset", async () => {
    const enabledBefore = process.env.CALL_SHARED_RANKING_ENABLED;
    delete process.env.CALL_SHARED_RANKING_ENABLED;
    const pool = sharedEvaluation();
    const rankDay = jest.fn(async () => rankingResponse(pool.candidates[2].beach.id, []));
    const deps = dependencies({ evaluatePool: jest.fn(async () => pool), rankDay });
    try {
      const result = await runSwellAlertCron({ now: NOW, deps });

      expect(result.sent).toBe(1);
      expect(rankDay).not.toHaveBeenCalled();
      expect(payload(deps).beaches.map(({ beach_id }) => beach_id)).toEqual(pool.poolBeachIds);
    } finally {
      if (enabledBefore === undefined) delete process.env.CALL_SHARED_RANKING_ENABLED;
      else process.env.CALL_SHARED_RANKING_ENABLED = enabledBefore;
    }
  });

  it.each(["missing day", "null pick"])("keeps peak-score order with a %s", async (kind) => {
    const pool = sharedEvaluation();
    const response = rankingResponse(pool.candidates[2].beach.id, []);
    if (kind === "missing day") response.days = [];
    else response.days[0].bestWindowId = null;
    const rankDay = jest.fn(async () => response);

    const ordered = await orderSwellCandidatesForTomorrow({
      profile: profile(), evaluation: pool, now: NOW, rankDay, usesSharedRanking: () => true,
    });

    expect(rankDay).toHaveBeenCalledTimes(1);
    expect(ordered).toEqual(pool.candidates);
  });

  it.each([undefined, []])("never ranks without pool IDs (%s)", async (poolBeachIds) => {
    const pool = { ...evaluation(), poolBeachIds };
    const rankDay = jest.fn(async () => rankingResponse(pool.candidates[2].beach.id, []));

    const ordered = await orderSwellCandidatesForTomorrow({
      profile: profile(), evaluation: pool, now: NOW, rankDay, usesSharedRanking: () => true,
    });

    expect(rankDay).not.toHaveBeenCalled();
    expect(ordered).toEqual(pool.candidates);
  });

  it("preserves tomorrow filtering and beach-ID ties and passes null for missing preferences and anchor", async () => {
    const pool = sharedEvaluation();
    delete pool.anchor;
    const [first, second, third] = pool.candidates;
    pool.candidates = [
      { ...third, arrivalDate: "2026-09-19" },
      { ...second, arrivalDate: "2026-09-19", peakDate: "2026-09-18", peakScore: first.peakScore },
      first,
    ];
    const rankDay = jest.fn(async () => rankingResponse("no-swell-pick", []));

    const ordered = await orderSwellCandidatesForTomorrow({
      profile: profile(), evaluation: pool, now: NOW, rankDay, usesSharedRanking: () => true,
    });

    expect(ordered.map(({ beach }) => beach.id)).toEqual([first.beach.id, second.beach.id]);
    expect(rankDay).toHaveBeenCalledWith(expect.objectContaining({ sessionTime: null, anchor: null }));
    expect(pool.candidates).toHaveLength(3);
  });
});

describe("rare swell push with the swell_story_push switch on", () => {
  const BLACKS = "11111111-1111-4111-8111-111111111111";
  const STORY: PushRegionStory = {
    regionEventKey: "San Diego:NW:2026-09-20", storyKey: "7-5-2026-09-20", storySource: "code",
    story: "A northwest long-period groundswell arrives Friday Sep 18, peaks Sunday Sep 20 and fades Monday Sep 21: head-high at most spots.",
    directionLabel: "NW", kind: "swell", periodS: 17, peakAt: "2026-09-20T15:00:00.000Z",
  };
  const sent = async (overrides: Partial<SwellAlertDeps>) => {
    const deps = dependencies(overrides);
    await runSwellAlertCron({ now: NOW, deps });
    return { deps, push: (deps.enqueue as jest.Mock).mock.calls[0][0] };
  };

  it("leads the body with the card sentence, then the call and the rarity line; title and keys stay today's", async () => {
    const today = await sent({});
    const told = await sent({ isStoryPushEnabled: jest.fn(async () => true), loadPushStory: jest.fn(async () => STORY) });

    expect(told.deps.loadPushStory).toHaveBeenCalledWith(USER_ID,
      { eventKey: `${BLACKS}:NW:2026-09-20`, beachId: BLACKS, peakAt: "2026-09-20T15:00:00.000Z", directionDeg: 315 }, NOW,
      { withoutSize: false });
    expect(told.push.payload.body).toBe(`${STORY.story} Your call: Blacks. ${today.push.payload.rarity}`);
    expect(told.push.payload).toMatchObject({ region_event_key: STORY.regionEventKey, story_key: STORY.storyKey, body_source: "code" });
    expect(told.push.dedupeKey).toBe(today.push.dedupeKey);
    const { body: _body, region_event_key: _r, story_key: _s, body_source: _o, ...rest } = told.push.payload;
    const { body: _todayBody, ...todayRest } = today.push.payload;
    expect(rest).toEqual(todayRest);
  });

  it("keeps today's title, title_id and share_url when the region swell has another name and period", async () => {
    const today = await sent({});
    const todayVars = jest.mocked(selectTitle).mock.calls.at(-1)![0].vars;
    const told = await sent({ isStoryPushEnabled: jest.fn(async () => true),
      loadPushStory: jest.fn(async () => ({ ...STORY, directionLabel: "WNW", periodS: 14.9 })) });
    expect(jest.mocked(selectTitle).mock.calls.at(-1)![0].vars).toEqual(todayVars);
    const pick = ({ title, title_id, share_url }: Record<string, unknown>) => ({ title, title_id, share_url });
    expect(pick(told.push.payload)).toEqual(pick(today.push.payload));
    expect(told.push.payload.body.startsWith(STORY.story)).toBe(true);
  });

  it("keeps today's body, marked template, with no match, a failed lookup or a body past the character cap", async () => {
    const today = await sent({});
    const none = await sent({ isStoryPushEnabled: jest.fn(async () => true), loadPushStory: jest.fn(async () => null) });
    expect(none.push.payload).toEqual({ ...today.push.payload, body_source: "template" });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const failed = await sent({ isStoryPushEnabled: jest.fn(async () => true),
      loadPushStory: jest.fn(async () => { throw new Error("region read failed"); }) });
    expect(failed.push.payload).toEqual({ ...today.push.payload, body_source: "template" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Push story lookup failed"), expect.any(Error));
    warn.mockRestore();
    const long = await sent({ isStoryPushEnabled: jest.fn(async () => true),
      loadPushStory: jest.fn(async () => ({ ...STORY, story: `${STORY.story} `.repeat(4).trim() })) });
    expect(long.push.payload).toMatchObject({ body: today.push.payload.body, body_source: "template", region_event_key: STORY.regionEventKey });
  });

  it("leaves an unrelated failure to the run's own error count, not to the story fallback", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const deps = dependencies({ isStoryPushEnabled: jest.fn(async () => true), loadPushStory: jest.fn(async () => STORY),
      insertAlert: jest.fn(async () => { throw new Error("insert failed"); }) });
    const summary = await runSwellAlertCron({ now: NOW, deps });
    expect(summary.errors).toBe(1);
    expect(deps.enqueue).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("Push story lookup failed"), expect.anything());
    error.mockRestore();
    warn.mockRestore();
  });

  it("leaves the size out of the sentence when the call states one, so the push states one size", async () => {
    const pool = evaluation();
    pool.candidates[0] = { ...pool.candidates[0], boardName: "9 ft log" };
    const loadPushStory = jest.fn(async () => STORY);
    await sent({ evaluatePool: jest.fn(async () => pool), isStoryPushEnabled: jest.fn(async () => true), loadPushStory });
    expect(loadPushStory).toHaveBeenCalledWith(USER_ID, expect.anything(), NOW, { withoutSize: true });
  });

  it("reads no region story with the switch off", async () => {
    const off = await sent({ isStoryPushEnabled: jest.fn(async () => false), loadPushStory: jest.fn(async () => STORY) });
    expect(off.deps.loadPushStory).not.toHaveBeenCalled();
    expect("body_source" in off.push.payload).toBe(false);
  });
});
