/**
 * @jest-environment node
 */
// __tests__/lib/cron/swell-alert-runner-outlook.test.ts
// The swell_story_push switch is a database row; these pushes are today's text, with it off.
jest.mock("@/lib/flags/swell-story", () => ({ isSwellStoryPushEnabled: jest.fn(async () => false), isSwellStoryCardEnabled: jest.fn(async () => false) }));
jest.mock("@/lib/alerts/swell-outlook/state", () => ({
  ...jest.requireActual("@/lib/alerts/swell-outlook/state"),
  loadSwellOutlookUserState: jest.fn(), saveSwellOutlookUserState: jest.fn(),
}));
jest.mock("@/lib/services/discovery/swell-outlook-loader", () => ({ loadSwellOutlookForUser: jest.fn() }));
jest.mock("@/lib/alerts/user-pool", () => ({
  ...jest.requireActual("@/lib/alerts/user-pool"),
  loadUserPool: jest.fn(),
}));
jest.mock("@/lib/alerts/canonical-forecast-verdict", () => ({ evaluateForecastVerdict: jest.fn() }));

jest.mock("@/lib/alerts/surf-window/tide-aware-window", () => {
  const actual = jest.requireActual("@/lib/alerts/surf-window/tide-aware-window");
  return { ...actual, findTideAwareWindow: jest.fn(actual.findTideAwareWindow) };
});

jest.mock("@sentry/nextjs", () => ({ ...jest.requireActual("@sentry/nextjs"), captureException: jest.fn() }));

import * as Sentry from "@sentry/nextjs";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Beach, Database } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";
import * as tideWindow from "@/lib/alerts/surf-window/tide-aware-window";
import { isTideReasonEligibleBeach } from "@/lib/alerts/surf-window/unverified-tide-bands";
import * as verdicts from "@/lib/alerts/canonical-forecast-verdict";
import * as pools from "@/lib/alerts/user-pool";
import * as states from "@/lib/alerts/swell-outlook/state";
import * as outlookLoader from "@/lib/services/discovery/swell-outlook-loader";
import snapshot from "@/__tests__/fixtures/grandview-crossing-swells-20260911.json";
import { firstSightingHazardFrom, runSwellAlertCron, type SwellAlertProfile, type SwellOutlookDeps, type PinnedSwellEvaluation } from "@/lib/cron/swell-alert-runner";
import type { PushRegionStory } from "@/lib/alerts/swell-outlook/first-sighting";
import type { OutlookSwell } from "@/lib/services/discovery/swell-outlook-types";
import { SWELL_FIRST_SIGHTING_HOME_MATCH_FLAG } from "@/lib/flags/swell-outlook";
import { EMPTY_SWELL_ENGAGEMENT, type SwellEngagementState } from "@/lib/alerts/swell-outlook/engagement";
import { EMPTY_SWELL_OUTLOOK_USER_STATE, SwellOutlookStateConflictError, type SwellOutlookStateTransition, type SwellOutlookUserState } from "@/lib/alerts/swell-outlook/state";
import type { SwellFollowupState } from "@/lib/alerts/swell-followup/state";
import { beachSwellEvent } from "@/__tests__/helpers/swell-events";
import { OUTLOOK_HOME_BEACH_ID as HOME, outlookSwell } from "@/__tests__/helpers/outlook-swell";
import { resolveNotificationMajorEventHold } from "@/lib/recommendations/major-event-hold/adapters/notification";
import type { MajorEventHoldCandidate } from "@/lib/recommendations/major-event-hold/types";
import { canCreateRule } from "@/lib/alerts/entitlements";

const USER = "73040cff-afe9-4fa0-a874-2016203fc015";
/** Friday 2026-09-18, 10:00 PDT: inside the 6-21 window, not the 17:00 evening-before hour. */
const MORNING = new Date("2026-09-18T17:00:00.000Z");
/** Thursday 2026-09-17, 17:00 PDT: the evening-before hour. */
const EVENING = new Date("2026-09-18T00:00:00.000Z");
const hoursAgo = (hours: number): string => new Date(MORNING.getTime() - hours * 3_600_000).toISOString();

function profile(overrides: Partial<SwellAlertProfile> = {}): SwellAlertProfile {
  return {
    id: USER, timezone: "America/Los_Angeles", homeBeachId: HOME, location: { lat: 32.75, lon: -117.25 }, maxDriveMinutes: 45,
    experienceLevel: "advanced", notifPushEnabled: true, notifSwellAlerts: true, notifForecastAlerts: false, ...overrides,
  };
}

function engagement(overrides: Partial<SwellEngagementState> = {}): SwellEngagementState {
  return { ...EMPTY_SWELL_ENGAGEMENT, ...overrides };
}

function makeDeps(overrides: Record<string, unknown> = {}): SwellOutlookDeps & Record<string, jest.Mock> {
  return {
    isEnabled: jest.fn(() => true),
    isUserAllowed: jest.fn(() => true),
    loadProfiles: jest.fn(async () => [profile()]),
    evaluatePool: jest.fn(async () => ({ history: [], candidates: [] })),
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
    evaluatePinned: jest.fn(async (): Promise<PinnedSwellEvaluation> => ({
      beach: null, forecastAvailable: false, event: null, previous: null,
    })),
    saveFirstTold: jest.fn(async () => undefined),
    claimFollowup: jest.fn(async () => true),
    closeFollowupState: jest.fn(async () => undefined),
    isOutlookEnabled: jest.fn(() => true),
    isOutlookUserAllowed: jest.fn(() => true),
    loadOutlook: jest.fn(async () => [outlookSwell()]),
    loadEngagement: jest.fn(async () => null),
    saveEngagement: jest.fn(async () => undefined),
    hasFirstSightingAlert: jest.fn(async () => false),
    assessSwellRarity: jest.fn(async () => false),
    loadFirstSightingHazard: jest.fn(async () => null),
    loadBeachDistancesKm: jest.fn(async (_profile: SwellAlertProfile, beachIds: readonly string[]) =>
      new Map(beachIds.map((beachId) => [beachId, 0]))),
    // The Home card shows the swell with the same days unless a test says otherwise.
    loadHomeSwellEvent: jest.fn(async (swell: OutlookSwell) => homeEcho(swell)),
    ...overrides,
  } as never as SwellOutlookDeps & Record<string, jest.Mock>;
}

function homeEcho(swell: OutlookSwell): { key: string; arrivalAt: string | null; peakAt: string; fadeAt: string | null } {
  return { key: `San Diego:${swell.directionLabel}:${swell.peakAt.slice(0, 10)}`, arrivalAt: swell.arrivalAt, peakAt: swell.peakAt, fadeAt: swell.fadeAt ?? null };
}

function savedState(deps: ReturnType<typeof makeDeps>, fresh: SwellOutlookUserState = EMPTY_SWELL_OUTLOOK_USER_STATE): SwellOutlookUserState {
  expect(deps.saveEngagement).toHaveBeenCalledWith(USER, expect.any(Function));
  const transition = jest.mocked(deps.saveEngagement).mock.calls[0][1] as SwellOutlookStateTransition;
  return transition(fresh);
}

function pinnedState(): SwellFollowupState {
  return {
    userId: USER, eventKey: `${HOME}:NW:2026-09-20`, beachId: HOME,
    lastArrivalAt: "2026-09-19T15:00:00.000Z", lastPeakAt: "2026-09-20T15:00:00.000Z",
    lastFaceHeightFt: 5, lastPeriodS: 16, lastDirectionDeg: 300, serious: false,
    lastKind: "coming", toldKinds: ["coming"], lastToldAt: "2026-09-16T00:00:00.000Z",
    lastFollowupAt: null, status: "active",
  };
}

function biggerPinned(): PinnedSwellEvaluation {
  const pinned = pinnedState();
  return {
    beach: { id: HOME, name: "Blacks Beach", shortName: "Blacks", slug: "blacks", state: "CA" },
    forecastAvailable: true,
    event: beachSwellEvent({ beachId: HOME, eventKey: pinned.eventKey, peakFaceHeightFt: 8,
      periodS: 16, directionDeg: 300, peakAt: pinned.lastPeakAt }),
    previous: { event: { peakAt: pinned.lastPeakAt, faceHeightFt: 8, exposure: 1 } },
  };
}

describe("swell alert cron: outlook users", () => {
  beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it("leaves a user who is not on the outlook allowlist on the evening-before path", async () => {
    const deps = makeDeps({ isOutlookUserAllowed: jest.fn(() => false) });
    await runSwellAlertCron({ now: EVENING, deps: deps as never });
    expect(deps.evaluatePool).toHaveBeenCalledTimes(1);
    expect(deps.loadOutlook).not.toHaveBeenCalled();
    expect(deps.loadEngagement).not.toHaveBeenCalled();
  });

  it("leaves everyone on the evening-before path while the outlook flag is off", async () => {
    const deps = makeDeps({ isOutlookEnabled: jest.fn(() => false) });
    await runSwellAlertCron({ now: EVENING, deps: deps as never });
    expect(deps.evaluatePool).toHaveBeenCalledTimes(1);
    expect(deps.loadOutlook).not.toHaveBeenCalled();
  });

  it("replaces the evening-before alert for an outlook user and sends one first-sighting push", async () => {
    const deps = makeDeps();
    const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
    expect(deps.evaluatePool).not.toHaveBeenCalled();
    expect(summary.sentByKind.coming).toBe(1);
    const swell = outlookSwell();
    expect(deps.insertAlert).toHaveBeenCalledWith(expect.objectContaining({ userId: USER, eventKey: swell.id, leadBeachId: HOME }));
    const sent = deps.enqueue.mock.calls[0][0];
    expect(sent).toMatchObject({ type: "swell_watch", recipientUserId: USER, dedupeKey: `swell_watch:${USER}:${swell.id}` });
    expect(sent.payload).toMatchObject({ event_key: swell.eventKey, kind: "coming" });
    expect(deps.saveEngagement).toHaveBeenCalledTimes(1);
    expect(savedState(deps)).toMatchObject({ consecutiveUnanswered: 1, lastFirstSightingAt: MORNING.toISOString() });
  });

  describe("Home Swell Watch parity", () => {
    afterEach(() => { delete process.env[SWELL_FIRST_SIGHTING_HOME_MATCH_FLAG]; });

    it("sends nothing for a swell the Home card does not show, and tries the next candidate", async () => {
      const unseen = outlookSwell({ id: "unseen", eventKey: `${HOME}:SW:2026-09-22:p`, faceHeightFt: { min: 5, max: 6 } });
      const shown = outlookSwell();
      const deps = makeDeps({
        loadOutlook: jest.fn(async () => [unseen, shown]),
        loadHomeSwellEvent: jest.fn(async (swell: OutlookSwell) => (swell.id === "unseen" ? null : homeEcho(swell))),
      });
      const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
      expect(deps.loadHomeSwellEvent).toHaveBeenCalledTimes(2);
      expect(summary.skippedCounts.skipped_not_on_home).toBe(1);
      expect(summary.sentByKind.coming).toBe(1);
      expect(deps.enqueue.mock.calls[0][0].payload).toMatchObject({ event_key: shown.eventKey });
    });

    it("sends nothing when the Home card shows no swell at all", async () => {
      const deps = makeDeps({ loadHomeSwellEvent: jest.fn(async () => null) });
      const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
      expect(summary.sentByKind.coming).toBeUndefined();
      expect(deps.insertAlert).not.toHaveBeenCalled();
      expect(deps.enqueue).not.toHaveBeenCalled();
      expect(summary.skippedCounts.skipped_not_on_home).toBe(1);
    });

    it("names the Home card's days when its swell peaks on the beach's day, and pins the beach's own times", async () => {
      // The pulse peaks Mon Sep 21 08:00 PT; the card's swell (its lead beach) peaks Mon 16:00 PT, from Sunday.
      const candidate = outlookSwell({ notable: true });
      const home = { key: "San Diego:WNW:2026-09-21", arrivalAt: "2026-09-20T22:00:00.000Z",
        peakAt: "2026-09-21T23:00:00.000Z", fadeAt: "2026-09-22T15:00:00.000Z" };
      const deps = makeDeps({ loadOutlook: jest.fn(async () => [candidate]), loadHomeSwellEvent: jest.fn(async () => home) });
      await runSwellAlertCron({ now: MORNING, deps: deps as never });
      const payload = deps.enqueue.mock.calls[0][0].payload;
      expect(payload).toMatchObject({ peak_date: "2026-09-21", forecast_at: home.peakAt, event_start_date: "2026-09-20",
        event_key: candidate.eventKey });
      expect(payload.body).toContain("Builds from Sunday Sep 20, peaks Monday Sep 21 in the afternoon");
      // Follow-ups compare this beach's detector against the told times; the lead beach's peak is 8 h off.
      expect(deps.saveFirstTold).toHaveBeenCalledWith(expect.objectContaining({
        told: expect.objectContaining({ arrivalAt: candidate.arrivalAt, peakAt: candidate.peakAt }) }));
    });

    it("keeps the beach's own days when the card's swell peaks on another local day", async () => {
      const candidate = outlookSwell();
      const home = { key: "San Diego:WNW:2026-09-22", arrivalAt: "2026-09-21T22:00:00.000Z",
        peakAt: "2026-09-22T12:00:00.000Z", fadeAt: "2026-09-23T15:00:00.000Z" }; // Tue 05:00 PT
      const deps = makeDeps({ loadHomeSwellEvent: jest.fn(async () => home) });
      const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
      expect(summary.sentByKind.coming).toBe(1);
      expect(deps.enqueue.mock.calls[0][0].payload).toMatchObject({ peak_date: "2026-09-21", forecast_at: candidate.peakAt,
        event_start_date: "2026-09-21" });
    });

    it("does not look up the card for a swell this user was already told", async () => {
      const deps = makeDeps({ hasFirstSightingAlert: jest.fn(async () => true) });
      await runSwellAlertCron({ now: MORNING, deps: deps as never });
      expect(deps.loadHomeSwellEvent).not.toHaveBeenCalled();
    });

    it("skips and reports a failed Home lookup; a later failure is not counted as one", async () => {
      const failing = makeDeps({ loadHomeSwellEvent: jest.fn(async () => { throw new Error("region build down"); }) });
      jest.spyOn(console, "warn").mockImplementation(() => {});
      const summary = await runSwellAlertCron({ now: MORNING, deps: failing as never });
      expect(summary.skippedCounts.skipped_home_match_failed).toBe(1);
      expect(failing.enqueue).not.toHaveBeenCalled();
      expect(Sentry.captureException).toHaveBeenCalledWith(expect.any(Error),
        expect.objectContaining({ tags: expect.objectContaining({ component: "swell-home-match" }) }));

      jest.mocked(Sentry.captureException).mockClear();
      const later = makeDeps({ enqueue: jest.fn(async () => ({ enqueued: false as const, reason: "error" })) });
      const laterSummary = await runSwellAlertCron({ now: MORNING, deps: later as never });
      expect(laterSummary.skippedCounts.skipped_home_match_failed).toBeUndefined();
      expect(laterSummary.skippedCounts.enqueue_failed).toBe(1);
      expect(Sentry.captureException).not.toHaveBeenCalledWith(expect.anything(),
        expect.objectContaining({ tags: expect.objectContaining({ component: "swell-home-match" }) }));
    });

    it("keeps the pulse-only rule while SWELL_FIRST_SIGHTING_HOME_MATCH_ENABLED is false", async () => {
      process.env[SWELL_FIRST_SIGHTING_HOME_MATCH_FLAG] = "false";
      const deps = makeDeps({ loadHomeSwellEvent: jest.fn(async () => null) });
      const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
      expect(deps.loadHomeSwellEvent).not.toHaveBeenCalled();
      expect(summary.sentByKind.coming).toBe(1);
    });
  });

  it("passes beginner to the lead hold check only on the go-check path (:1548)", async () => {
    const leadExperience = async (user: SwellAlertProfile): Promise<unknown> => {
      const deps = makeDeps({ loadProfiles: jest.fn(async () => [user]) });
      await runSwellAlertCron({ now: MORNING, deps: deps as never });
      const call = deps.resolveHeldBeaches.mock.calls
        .find(([args]) => args.candidates[0]?.candidateId === "lead")!;
      return call[0].profileExperience;
    };

    expect(await leadExperience(profile({ experienceLevel: null }))).toBeNull();
    expect(await leadExperience(profile({ experienceLevel: null, boardClasses: [] }))).toBe("beginner");
  });

  it("adds an official hazard at the lead beach to the push text", async () => {
    const deps = makeDeps({ loadFirstSightingHazard: jest.fn(async () => "high_rip_current" as const) });
    await runSwellAlertCron({ now: MORNING, deps: deps as never });
    const swell = outlookSwell();
    expect(deps.loadFirstSightingHazard).toHaveBeenCalledWith(HOME, expect.any(String), MORNING,
      { startsAt: swell.arrivalAt, endsAt: swell.peakAt });
    expect(deps.enqueue.mock.calls[0][0].payload.body).toContain("NWS beach hazards statement out for rip currents.");
  });

  it("names a hazard only when it is in effect while the swell is in the water", () => {
    const now = new Date("2026-11-21T20:24:00.000Z");
    // The WNW groundswell five days out: in the water Wed Nov 25 to Fri Nov 27.
    const span = { startsAt: "2026-11-25T16:00:00.000Z", endsAt: "2026-11-27T20:00:00.000Z" };
    const rip = (startsAt: string, endsAt: string) => ({ evidenceRef: "nws:rip", kind: "high_rip_current" as const, startsAt, endsAt, beachIds: [HOME] });
    // Today's statement ends Sunday, before the swell arrives.
    expect(firstSightingHazardFrom([rip("2026-11-21T12:00:00.000Z", "2026-11-23T06:00:00.000Z")], HOME, now, span)).toBeNull();
    // A statement issued now that runs into the swell's days still names it.
    expect(firstSightingHazardFrom([rip("2026-11-21T12:00:00.000Z", "2026-11-26T06:00:00.000Z")], HOME, now, span)).toBe("high_rip_current");
    // In effect now still rules: an advisory that has already ended names nothing.
    expect(firstSightingHazardFrom([rip("2026-11-20T12:00:00.000Z", "2026-11-21T06:00:00.000Z")], HOME, now,
      { startsAt: "2026-11-20T00:00:00.000Z", endsAt: "2026-11-22T00:00:00.000Z" })).toBeNull();
  });

  it("passes beach distances to selection and still sends when the lookup fails", async () => {
    const ok = makeDeps();
    await runSwellAlertCron({ now: MORNING, deps: ok as never });
    expect(ok.loadBeachDistancesKm).toHaveBeenCalledWith(expect.objectContaining({ id: USER }), [HOME]);

    const restore = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const failing = makeDeps({ loadBeachDistancesKm: jest.fn(async () => { throw new Error("db down"); }) });
    const summary = await runSwellAlertCron({ now: MORNING, deps: failing as never });
    restore.mockRestore();
    expect(summary.sentByKind.coming).toBe(1);
  });

  it("still sends, without a hazard line, when the hazard lookup fails", async () => {
    const restore = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const deps = makeDeps({ loadFirstSightingHazard: jest.fn(async () => { throw new Error("NWS down"); }) });
    const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
    restore.mockRestore();
    expect(summary.sentByKind.coming).toBe(1);
    expect(deps.enqueue.mock.calls[0][0].payload.body).not.toContain("NWS");
  });

  it("reports a failed hazard lookup to Sentry and counts it, without holding the push", async () => {
    jest.mocked(Sentry.captureException).mockClear();
    const restore = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const deps = makeDeps({ loadFirstSightingHazard: jest.fn(async () => { throw new Error("NWS down"); }) });
    const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
    restore.mockRestore();
    expect(summary.sentByKind.coming).toBe(1);
    expect(summary.hazardLookupFailures).toBe(1);
    expect(Sentry.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: "NWS down" }),
      expect.objectContaining({
        tags: expect.objectContaining({ swell_alert_hazard_source: "first_sighting_hazard" }),
        extra: { failed_lookups: 1, beach_count: 1, beach_ids: [HOME] },
      }),
    );
  });

  it("reports failed hazard lookups once per run, with the count", async () => {
    jest.mocked(Sentry.captureException).mockClear();
    const restore = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const other = "11111111-2222-4333-8444-555555555555";
    const deps = makeDeps({
      loadProfiles: jest.fn(async () => [profile(), profile({ id: other })]),
      loadFirstSightingHazard: jest.fn(async () => { throw new Error("NWS down"); }),
    });
    const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
    restore.mockRestore();
    expect(summary.sentByKind.coming).toBe(2);
    expect(summary.hazardLookupFailures).toBe(2);
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    expect(Sentry.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: "NWS down" }),
      expect.objectContaining({ extra: { failed_lookups: 2, beach_count: 1, beach_ids: [HOME] } }),
    );
  });

  it("counts a failed hazard lookup only when its push is sent", async () => {
    jest.mocked(Sentry.captureException).mockClear();
    const restore = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const deps = makeDeps({
      insertAlert: jest.fn(async () => null),
      loadFirstSightingHazard: jest.fn(async () => { throw new Error("NWS down"); }),
    });
    const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
    restore.mockRestore();
    expect(deps.enqueue).not.toHaveBeenCalled();
    expect(summary.sentByKind.coming).toBeUndefined();
    expect(summary.hazardLookupFailures).toBe(0);
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it("reports nothing for a hazard lookup that finds no hazard", async () => {
    jest.mocked(Sentry.captureException).mockClear();
    const deps = makeDeps();
    const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
    expect(summary.sentByKind.coming).toBe(1);
    expect(summary.hazardLookupFailures).toBe(0);
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it("does not push a swell that is not in range, or is only shrinking", async () => {
    const deps = makeDeps({ loadOutlook: jest.fn(async () => [
      outlookSwell({ id: "a", fit: { status: "rideable", boards: [] } }),
      outlookSwell({ id: "b", status: "shrinking" }),
    ]) });
    await runSwellAlertCron({ now: MORNING, deps: deps as never });
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it("sends at most one first-sighting push per swell", async () => {
    const deps = makeDeps({ hasFirstSightingAlert: jest.fn(async () => true) });
    await runSwellAlertCron({ now: MORNING, deps: deps as never });
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it("allows one first sighting per 96 h", async () => {
    const deps = makeDeps({ loadEngagement: jest.fn(async () => engagement({ lastFirstSightingAt: hoursAgo(10), lastSentAt: hoursAgo(10), consecutiveUnanswered: 0 })) });
    const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
    expect(summary.skippedCounts.first_sighting_spacing).toBe(1);
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it("stays inside the local send hours", async () => {
    const deps = makeDeps();
    const summary = await runSwellAlertCron({ now: new Date("2026-09-18T10:00:00.000Z"), deps: deps as never });
    expect(summary.skippedCounts.first_sighting_window_closed).toBe(1);
    expect(deps.loadOutlook).not.toHaveBeenCalled();
  });

  it("sends a non-home first sighting to a free user without changing condition-rule eligibility", async () => {
    const other = outlookSwell({ id: "other", eventKey: "ffffffff-0000-4000-8000-000000000002:NW:2026-09-21",
      notable: true, beach: { id: "ffffffff-0000-4000-8000-000000000002", name: "Elsewhere" } });
    expect(canCreateRule({ tier: "free", homeBeachId: HOME, targetBeachId: other.beach.id,
      existingRuleCount: 0, existingBeachCount: 1, isExistingBeach: false, presetType: null }).allowed).toBe(false);
    const deps = makeDeps({ loadOutlook: jest.fn(async () => [other]) });
    await runSwellAlertCron({ now: MORNING, deps: deps as never });
    expect(deps.enqueue).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ beach_id: other.beach.id }) }));
    expect(deps.saveFirstTold).toHaveBeenCalledWith(expect.objectContaining({ beachId: other.beach.id, eventKey: other.eventKey }));
    const pin: SwellFollowupState = { ...pinnedState(), beachId: other.beach.id, eventKey: other.eventKey,
      lastPeakAt: other.peakAt, lastArrivalAt: other.arrivalAt!, lastFaceHeightFt: 4,
      lastToldAt: MORNING.toISOString() };
    const followup = makeDeps({ loadFollowupStates: jest.fn(async () => [pin]), loadOutlook: jest.fn(async () => []),
      evaluatePinned: jest.fn(async () => ({
        beach: { id: other.beach.id, name: other.beach.name, shortName: null, slug: null, state: "CA" },
        forecastAvailable: true,
        event: beachSwellEvent({ beachId: other.beach.id, eventKey: other.eventKey, peakFaceHeightFt: 8,
          periodS: 16, directionDeg: 300, peakAt: other.peakAt }),
        previous: { event: { peakAt: other.peakAt, faceHeightFt: 8, exposure: 1 } },
      })) });
    await runSwellAlertCron({ now: new Date(MORNING.getTime() + 25 * 3_600_000), deps: followup });
    expect(followup.enqueue).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({
      beach_id: other.beach.id, kind: "bigger",
    }) }));
  });

  it("pins only notable swells for follow-ups", async () => {
    const plain = makeDeps();
    await runSwellAlertCron({ now: MORNING, deps: plain as never });
    expect(plain.saveFirstTold).not.toHaveBeenCalled();
    const notable = makeDeps({ loadOutlook: jest.fn(async () => [outlookSwell({ notable: true, eventKey: `${HOME}:NW:2026-09-21` })]) });
    await runSwellAlertCron({ now: MORNING, deps: notable as never });
    expect(notable.saveFirstTold).toHaveBeenCalledWith(expect.objectContaining({ userId: USER, eventKey: `${HOME}:NW:2026-09-21`, beachId: HOME }));
  });

  it("counts a first sighting that cannot be pinned because it has no same-run notable match", async () => {
    const deps = makeDeps({ loadOutlook: jest.fn(async () => [outlookSwell({ notable: false })]) });
    const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });

    expect(summary.sentByKind.coming).toBe(1);
    expect(summary.skippedCounts.first_sighting_unpinned).toBe(1);
    expect(deps.saveFirstTold).not.toHaveBeenCalled();
  });

  it("records nothing and sends nothing when the enqueue is refused", async () => {
    const deps = makeDeps({ enqueue: jest.fn(async () => ({ enqueued: false as const, reason: "duplicate" as const })) });
    const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
    expect(summary.duplicates).toBe(1);
    expect(deps.saveEngagement).not.toHaveBeenCalled();
  });
});

describe("swell alert cron: back-off", () => {
  beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  const pausedFor = (days: number): SwellEngagementState => engagement({
    consecutiveUnanswered: 3, lastSentAt: hoursAgo(days * 24 + 48), pausedSince: hoursAgo(days * 24), lastFirstSightingAt: hoursAgo(days * 24 + 48),
  });

  it("skips a first sighting for a paused user and records the skip status", async () => {
    const deps = makeDeps({ loadEngagement: jest.fn(async () => pausedFor(3)) });
    const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
    expect(summary.skippedCounts.skipped_unengaged).toBe(1);
    expect(deps.insertAlert).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it("allows one rarity-rule push after 14 days of pause, then keeps the pause", async () => {
    const deps = makeDeps({ loadEngagement: jest.fn(async () => pausedFor(15)), assessSwellRarity: jest.fn(async () => true) });
    const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
    expect(summary.sentByKind.coming).toBe(1);
    expect(deps.assessSwellRarity).toHaveBeenCalledTimes(1);
    expect(savedState(deps, { ...EMPTY_SWELL_OUTLOOK_USER_STATE, ...pausedFor(15) })).toMatchObject({ lastExceptionAt: MORNING.toISOString(), pausedSince: pausedFor(15).pausedSince });
  });

  it("does not send after 14 days when the swell fails the rarity rule", async () => {
    const deps = makeDeps({ loadEngagement: jest.fn(async () => pausedFor(15)), assessSwellRarity: jest.fn(async () => false) });
    await runSwellAlertCron({ now: MORNING, deps: deps as never });
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it("holds follow-ups for a paused outlook user too", async () => {
    const pinned: SwellFollowupState = {
      userId: USER, eventKey: `${HOME}:NW:2026-09-20`, beachId: HOME, lastArrivalAt: "2026-09-19T15:00:00.000Z", lastPeakAt: "2026-09-20T15:00:00.000Z",
      lastFaceHeightFt: 5, lastPeriodS: 16, lastDirectionDeg: 300, serious: false, lastKind: "coming", toldKinds: ["coming"],
      lastToldAt: "2026-09-16T00:00:00.000Z", lastFollowupAt: null, status: "active",
    };
    const deps = makeDeps({
      loadEngagement: jest.fn(async () => pausedFor(3)),
      loadFollowupStates: jest.fn(async () => [pinned]),
      loadOutlook: jest.fn(async () => []),
      evaluatePinned: jest.fn(async () => ({
        beach: { id: HOME, name: "Blacks Beach", shortName: "Blacks", slug: "blacks", state: "CA" }, forecastAvailable: true,
        event: beachSwellEvent({ beachId: HOME, eventKey: pinned.eventKey, peakFaceHeightFt: 8, periodS: 16, directionDeg: 300, peakAt: pinned.lastPeakAt }),
        previous: { event: { peakAt: pinned.lastPeakAt, faceHeightFt: 8, exposure: 1 } },
      })),
    });
    const summary = await runSwellAlertCron({ now: MORNING, deps: deps as never });
    expect(summary.skippedCounts.skipped_unengaged).toBe(1);
    expect(deps.claimFollowup).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
  });
});

describe("swell alert cron: persistence and concurrency", () => {
  beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it("saves the follow-up in one pure transition, preserving fresh lists, while the first sighting waits", async () => {
    const list = { runDate: "2026-09-18", swells: [outlookSwell()] };
    const deps = makeDeps({ loadFollowupStates: jest.fn(async () => [pinnedState()]),
      evaluatePinned: jest.fn(async () => biggerPinned()) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    // One surf push a day: the follow-up takes the slot, so the first sighting waits for a free day.
    expect(summary.sent).toBe(1);
    expect(summary.skippedCounts.slot_taken).toBe(1);
    expect(deps.saveEngagement).toHaveBeenCalledTimes(1);
    const fresh = { ...EMPTY_SWELL_OUTLOOK_USER_STATE, outlookList: list };
    expect(savedState(deps, fresh)).toMatchObject({ consecutiveUnanswered: 1, outlookList: list });
    expect(savedState(deps, fresh)).toEqual(savedState(deps, fresh));
    expect(fresh.consecutiveUnanswered).toBe(0);
  });

  it("merges a loader's pending list into the same final state write", async () => {
    const list = { runDate: "2026-09-18", swells: [outlookSwell()] };
    const deps = makeDeps({ loadOutlook: jest.fn(async (_profile, _now, onList) => {
      onList(list);
      return list.swells;
    }) });
    await runSwellAlertCron({ now: MORNING, deps });
    expect(deps.saveEngagement).toHaveBeenCalledTimes(1);
    expect(savedState(deps)).toMatchObject({ consecutiveUnanswered: 1, outlookList: list });
  });

  it("preserves a concurrent app open when recording a stale send decision", async () => {
    const deps = makeDeps({ loadEngagement: jest.fn(async () => engagement({
      consecutiveUnanswered: 2, lastSentAt: hoursAgo(96), lastFirstSightingAt: hoursAgo(96),
    })) });
    await runSwellAlertCron({ now: MORNING, deps });
    const fresh = { ...EMPTY_SWELL_OUTLOOK_USER_STATE,
      lastSentAt: hoursAgo(96), lastFirstSightingAt: hoursAgo(96),
      lastAnsweredAt: new Date(MORNING.getTime() + 1000).toISOString() };
    expect(savedState(deps, fresh)).toMatchObject({ consecutiveUnanswered: 0, pausedSince: null,
      lastAnsweredAt: fresh.lastAnsweredAt, lastFirstSightingAt: MORNING.toISOString() });
  });

  it("records against a resumed user's fresh counter instead of restoring a captured pause", async () => {
    const deps = makeDeps({ loadEngagement: jest.fn(async () => engagement({
      consecutiveUnanswered: 3, lastSentAt: hoursAgo(408), pausedSince: hoursAgo(360),
    })), assessSwellRarity: jest.fn(async () => true) });
    await runSwellAlertCron({ now: MORNING, deps });
    expect(savedState(deps)).toMatchObject({ consecutiveUnanswered: 1, pausedSince: null });
  });

  it("does not overwrite newer send timestamps on a delayed save", async () => {
    const deps = makeDeps();
    await runSwellAlertCron({ now: MORNING, deps });
    const later = new Date(MORNING.getTime() + 1000).toISOString();
    const fresh = { ...EMPTY_SWELL_OUTLOOK_USER_STATE, consecutiveUnanswered: 1,
      lastSentAt: later, lastFirstSightingAt: later };
    expect(savedState(deps, fresh)).toMatchObject({ lastSentAt: later, lastFirstSightingAt: later });
  });

  it("lets only the winner of the pre-enqueue event claim send overlapping first sightings", async () => {
    const claimed = new Set<string>();
    const insertAlert = jest.fn(async (args: { userId: string; eventKey: string }) => {
      const key = `${args.userId}:${args.eventKey}`;
      if (claimed.has(key)) return null;
      claimed.add(key);
      return { id: "winner" };
    });
    const deps = makeDeps({ insertAlert, loadOutlook: jest.fn(async () => [outlookSwell(),
      outlookSwell({ id: "next", eventKey: "next", peakAt: "2026-09-22T15:00:00.000Z" })]) });
    const results = await Promise.all([runSwellAlertCron({ now: MORNING, deps }), runSwellAlertCron({ now: MORNING, deps })]);
    expect(insertAlert).toHaveBeenCalledTimes(2);
    expect(deps.enqueue).toHaveBeenCalledTimes(1);
    expect(deps.saveEngagement).toHaveBeenCalledTimes(1);
    expect(results.reduce((sum, result) => sum + result.sent, 0)).toBe(1);
  });

  it.each([
    ["load", ["second-user"], 1, 1], ["save", [USER, "second-user"], 2, 2],
    ["outlook", ["second-user"], 1, 1], ["enqueue", [USER, "second-user"], 1, 1],
    ["mark", [USER, "second-user"], 2, 2],
  ] as const)("isolates a %s failure to its user", async (stage, recipients, sent, saves) => {
    const deps = makeDeps({ loadProfiles: jest.fn(async () => [profile(), profile({ id: "second-user" })]) });
    if (stage === "load") jest.mocked(deps.loadEngagement).mockRejectedValueOnce(new Error("unavailable"));
    if (stage === "save") jest.mocked(deps.saveEngagement).mockRejectedValueOnce(new SwellOutlookStateConflictError(USER));
    if (stage === "outlook") jest.mocked(deps.loadOutlook).mockRejectedValueOnce(new Error("unavailable"));
    if (stage === "enqueue") deps.enqueue.mockRejectedValueOnce(new Error("unavailable"));
    if (stage === "mark") deps.markAlertEnqueued.mockRejectedValueOnce(new Error("unavailable"));
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.errors).toBe(1);
    expect(deps.enqueue).toHaveBeenCalledWith(expect.objectContaining({ recipientUserId: "second-user" }));
    expect(deps.enqueue.mock.calls.map(([args]) => args.recipientUserId)).toEqual(recipients);
    expect(summary.sent).toBe(sent);
    expect(deps.saveEngagement).toHaveBeenCalledTimes(saves);
  });

  it("settles an overdue pause against fresh state without undoing an intervening open", async () => {
    const deps = makeDeps({ loadEngagement: jest.fn(async () => engagement({
      consecutiveUnanswered: 3, lastSentAt: hoursAgo(49),
    })), loadOutlook: jest.fn(async () => []) });
    await runSwellAlertCron({ now: MORNING, deps });
    expect(deps.saveEngagement).toHaveBeenCalledTimes(1);
    expect(savedState(deps)).toEqual(EMPTY_SWELL_OUTLOOK_USER_STATE);
  });

  it("respects existing alert, follow-up and notification preference gates", async () => {
    for (const override of [{ isEnabled: jest.fn(() => false) }, { isUserAllowed: jest.fn(() => false) },
      { loadProfiles: jest.fn(async () => [profile({ notifPushEnabled: false })]) },
      { loadProfiles: jest.fn(async () => [profile({ notifSwellAlerts: false })]) }]) {
      const deps = makeDeps(override);
      await runSwellAlertCron({ now: MORNING, deps });
      expect(deps.loadEngagement).not.toHaveBeenCalled();
      expect(deps.enqueue).not.toHaveBeenCalled();
    }
    const deps = makeDeps({ isFollowupEnabled: jest.fn(() => false),
      loadFollowupStates: jest.fn(async () => [pinnedState()]),
      loadOutlook: jest.fn(async () => [outlookSwell({ notable: true })]) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.sent).toBe(1);
    expect(deps.loadFollowupStates).not.toHaveBeenCalled();
    expect(deps.saveFirstTold).not.toHaveBeenCalled();
  });
});

describe("swell alert cron: outlook send boundaries", () => {
  beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it("sends a follow-up for a non-home pin", async () => {
    const deps = makeDeps({
      loadProfiles: jest.fn(async () => [profile({ homeBeachId: "ffffffff-0000-4000-8000-000000000002", anchorSource: "location" })]),
      loadFollowupStates: jest.fn(async () => [pinnedState()]),
      evaluatePinned: jest.fn(async () => biggerPinned()), loadOutlook: jest.fn(async () => []) });
    await runSwellAlertCron({ now: MORNING, deps });
    expect(deps.evaluatePinned).toHaveBeenCalledTimes(1);
    expect(deps.enqueue).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ beach_id: HOME, kind: "bigger", anchor_source: "location" }) }));
  });

  it.each([
    [5000, "followup_out_of_range"],
    [undefined, "followup_distance_unavailable"],
    [NaN, "followup_distance_unavailable"],
  ] as const)("does not evaluate, claim or record a follow-up at distance %s km", async (distance, reason) => {
    const deps = makeDeps({
      loadProfiles: jest.fn(async () => [profile({ location: { lat: 21.28, lon: -157.83 }, maxDriveMinutes: 60 })]),
      loadFollowupStates: jest.fn(async () => [pinnedState()]),
      loadBeachDistancesKm: jest.fn(async () => distance === undefined ? new Map() : new Map([[HOME, distance]])),
      evaluatePinned: jest.fn(async () => biggerPinned()), loadOutlook: jest.fn(async () => []),
    });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.skippedCounts[reason]).toBe(1);
    expect(deps.loadBeachDistancesKm).toHaveBeenCalledWith(expect.objectContaining({
      location: { lat: 21.28, lon: -157.83 }, maxDriveMinutes: 60,
    }), [HOME]);
    expect(deps.evaluatePinned).not.toHaveBeenCalled();
    expect(deps.claimFollowup).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
    expect(deps.saveEngagement).not.toHaveBeenCalled();
  });

  it("counts a failed follow-up distance read without advancing told or engagement state", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const deps = makeDeps({ loadFollowupStates: jest.fn(async () => [pinnedState()]),
      loadBeachDistancesKm: jest.fn(async () => { throw new Error("distance lookup failed"); }),
      evaluatePinned: jest.fn(async () => biggerPinned()), loadOutlook: jest.fn(async () => []) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.skippedCounts.followup_distance_unavailable).toBe(1);
    expect(deps.evaluatePinned).not.toHaveBeenCalled();
    expect(deps.claimFollowup).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
    expect(deps.saveEngagement).not.toHaveBeenCalled();
  });

  it("skips an away-from-home outlook user before follow-ups or engagement reads", async () => {
    const deps = makeDeps({ loadProfiles: jest.fn(async () => [profile({ anchorSource: "home", awayFromHome: true })]),
      loadFollowupStates: jest.fn(async () => [pinnedState()]) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.skippedCounts.away_from_home).toBe(1);
    expect(deps.loadEngagement).not.toHaveBeenCalled();
    expect(deps.evaluatePinned).not.toHaveBeenCalled();
    expect(deps.loadOutlook).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
    expect(deps.closeFollowupState).not.toHaveBeenCalled();
  });

  it("still closes an away user's pin once its swell has passed", async () => {
    const deps = makeDeps({ loadProfiles: jest.fn(async () => [profile({ anchorSource: "home", awayFromHome: true })]),
      loadFollowupStates: jest.fn(async () => [pinnedState()]) });
    const summary = await runSwellAlertCron({ now: new Date("2026-09-23T15:00:00.000Z"), deps });
    expect(summary.skippedCounts).toMatchObject({ away_from_home: 1, followup_expired: 1 });
    expect(deps.closeFollowupState).toHaveBeenCalledWith(pinnedState(), "passed", expect.any(Date));
    expect(deps.evaluatePinned).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it("sends an in-range follow-up at the drive-radius boundary", async () => {
    const deps = makeDeps({ loadFollowupStates: jest.fn(async () => [pinnedState()]),
      loadBeachDistancesKm: jest.fn(async () => new Map([[HOME, 36.21024]])),
      evaluatePinned: jest.fn(async () => biggerPinned()), loadOutlook: jest.fn(async () => []) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.sentByKind.bigger).toBe(1);
    expect(deps.claimFollowup).toHaveBeenCalledTimes(1);
    expect(deps.enqueue).toHaveBeenCalledTimes(1);
    expect(savedState(deps).lastSentAt).toBe(MORNING.toISOString());
  });

  it.each([9, 21])("sends at the inclusive %i local-hour boundary", async (hour) => {
    const deps = makeDeps();
    const summary = await runSwellAlertCron({ now: new Date(Date.UTC(2026, 8, 18, hour + 7)), deps });
    expect(summary.sent).toBe(1);
  });

  it("sends no first sighting at 08:00 local: the morning belongs to the Daily Call", async () => {
    const deps = makeDeps();
    const summary = await runSwellAlertCron({ now: new Date(Date.UTC(2026, 8, 18, 8 + 7)), deps });
    expect(summary.sent).toBe(0);
    expect(summary.skippedCounts.first_sighting_window_closed).toBe(1);
  });

  it("sends at exactly 96 hours, and does not assess rarity for an engaged user", async () => {
    const deps = makeDeps({ loadEngagement: jest.fn(async () => engagement({
      lastFirstSightingAt: hoursAgo(96), lastSentAt: hoursAgo(96), consecutiveUnanswered: 1,
    })) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.sent).toBe(1);
    expect(deps.assessSwellRarity).not.toHaveBeenCalled();
  });

  it("records accepted sends when a notable pin fails", async () => {
    const deps = makeDeps({ loadOutlook: jest.fn(async () => [outlookSwell({ notable: true })]),
      saveFirstTold: jest.fn(async () => { throw new Error("pin unavailable"); }) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.followupStateFailures).toBe(1);
    expect(summary.sent).toBe(1);
    expect(deps.saveEngagement).toHaveBeenCalledTimes(1);
    expect(savedState(deps).consecutiveUnanswered).toBe(1);
  });
});

describe("swell alert cron: default outlook adapters", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([73, 1])("uses one resolved anchor for a %s-hour fix in pools and first-sighting distances", async (ageHours) => {
    const nearbyId = "ffffffff-0000-4000-8000-000000000002";
    const hawaiiId = "ffffffff-0000-4000-8000-000000000003";
    const hawaii = outlookSwell({ id: "hawaii-swell", beach: { id: hawaiiId, name: "Waikiki" } });
    const nearby = outlookSwell({ id: "nearby-swell", beach: { id: nearbyId, name: "La Jolla" } });
    const home_beach = { lat: 32.89, lon: -117.25, timezone: "America/Los_Angeles" };
    // 10:00 in Honolulu and 13:00 in San Diego: inside the send hours for either anchor's zone.
    const sendAt = new Date(MORNING.getTime() + 3 * 3_600_000);
    const select = jest.fn();
    const from = jest.fn((table: string) => {
      const builder: Record<string, unknown> = {};
      builder.select = (fields: string) => { select(fields); return builder; };
      builder.in = () => builder;
      builder.is = async () => ({ data: [{ id: USER, timezone: null, home_beach_id: HOME,
        home_beach, user_location_snapshots: [{ lat: 21.28, lon: -157.83, timezone: "Pacific/Honolulu",
          captured_at: new Date(sendAt.getTime() - ageHours * 3_600_000).toISOString() }],
        notif_push_enabled: true, notif_swell_alerts: true, notif_forecast_alerts: true }], error: null });
      builder.then = (resolve: (value: unknown) => void) => resolve({ data: table === "beaches"
        ? [{ id: HOME, ...home_beach }, { id: nearbyId, lat: 32.90, lon: -117.25 }, { id: hawaiiId, lat: 21.28, lon: -157.83 }] : [], error: null });
      return builder;
    });
    const client = { from } as unknown as SupabaseClient<Database>;
    const loadOutlook = jest.fn(async (_profile: SwellAlertProfile) => [hawaii, nearby]);
    const mocked = makeDeps({ loadOutlook });
    const dependencies = { ...mocked,
      loadProfiles: undefined, loadBeachDistancesKm: undefined };
    const result = await runSwellAlertCron({ now: sendAt, supabase: client, deps: dependencies });
    expect(result.sentByKind.coming).toBe(1);
    expect(mocked.enqueue).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ anchor_source: ageHours === 73 ? "home" : "location", beach_id: ageHours === 73 ? nearbyId : hawaiiId }) }));
    const body = mocked.enqueue.mock.calls[0][0].payload.body as string;
    expect(body.includes("near home")).toBe(ageHours === 73);
    expect(from).not.toHaveBeenCalledWith("user_location_snapshots");
    expect(select).toHaveBeenCalledWith(expect.stringContaining("captured_at"));
    expect(select).toHaveBeenCalledWith(expect.stringContaining("notif_forecast_alerts"));
    expect(loadOutlook.mock.calls[0][0].notifForecastAlerts).toBe(true);
    const loaded = loadOutlook.mock.calls[0][0];
    const expectedAnchor = ageHours === 73 ? { lat: home_beach.lat, lon: home_beach.lon } : { lat: 21.28, lon: -157.83 };
    expect(loaded.location).toEqual(expectedAnchor);

    jest.mocked(pools.loadUserPool).mockResolvedValue([]);
    const eveningDeps = { ...makeDeps(), loadProfiles: async () => [loaded], evaluatePool: undefined,
      isOutlookEnabled: () => false };
    await runSwellAlertCron({ now: ageHours === 73 ? EVENING : new Date("2026-09-18T03:00:00Z"), supabase: client, deps: eveningDeps });
    expect(pools.loadUserPool).toHaveBeenLastCalledWith(expect.objectContaining({ location: expectedAnchor }));
    jest.mocked(pools.loadUserPool).mockClear();
    const rarityDeps = { ...makeDeps(), loadProfiles: async () => [loaded], assessSwellRarity: undefined,
      loadEngagement: async () => engagement({ consecutiveUnanswered: 3, lastSentAt: hoursAgo(408), pausedSince: hoursAgo(360) }) };
    await runSwellAlertCron({ now: sendAt, supabase: client, deps: rarityDeps });
    expect(pools.loadUserPool).toHaveBeenCalledTimes(1);
    expect(pools.loadUserPool).toHaveBeenCalledWith(expect.objectContaining({ location: expectedAnchor }));
  });

  it("loads without recording an open and forwards one transition to CAS persistence", async () => {
    const list = { runDate: "2026-09-18", swells: [outlookSwell()] };
    const client = {} as SupabaseClient<Database>;
    const load = jest.mocked(states.loadSwellOutlookUserState).mockResolvedValue(null);
    const save = jest.mocked(states.saveSwellOutlookUserState).mockResolvedValue(undefined);
    const loader = jest.mocked(outlookLoader.loadSwellOutlookForUser).mockImplementation(async (args) => {
      args.onList?.(list);
      return { generatedAt: MORNING.toISOString(), ...list, horizonDays: 9, homeBeach: null };
    });
    await runSwellAlertCron({ now: MORNING, supabase: client, deps: { ...makeDeps(),
      loadEngagement: undefined, saveEngagement: undefined, loadOutlook: undefined } });
    expect(load).toHaveBeenCalledWith(client, USER);
    expect(loader).toHaveBeenCalledWith(expect.objectContaining({ recordOpen: false, onList: expect.any(Function) }));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(client, USER, expect.any(Function));
    expect(save.mock.calls[0][2](EMPTY_SWELL_OUTLOOK_USER_STATE)).toMatchObject({ outlookList: list, consecutiveUnanswered: 1 });
  });

  it.each([
    ["rare", true, true, true, true], ["peak not go", true, true, true, false],
    ["no history", true, true, false, true], ["beach absent", false, true, true, true],
    ["peak row absent", true, false, true, true],
  ])("uses the canonical peak verdict and existing history rule: %s", async (_name, beachPresent, peakPresent, historyPresent, peakGo) => {
    const beach = { ...snapshot.beach, id: HOME } as unknown as Beach;
    const pool = jest.mocked(pools.loadUserPool).mockResolvedValue(beachPresent
      ? [{ beach, relation: "home", distanceMiles: null }] : []);
    const peak = { ...snapshot.forecast, id: "peak", beach_id: HOME, forecast_at: outlookSwell().peakAt } as EnhancedForecastEntity;
    const history = { ...peak, id: "history", forecast_at: "2026-09-17T15:00:00.000Z" };
    const rows = [...(historyPresent ? [history] : []), ...(peakPresent ? [peak] : [])];
    const verdict = jest.mocked(verdicts.evaluateForecastVerdict).mockImplementation(({ forecast }) => ({
      score: forecast.id === "peak" ? 90 : 50,
      verdict: forecast.id === "peak" && !peakGo ? "maybe" : "go",
    } as verdicts.ForecastVerdict));
    const query: Record<string, jest.Mock> = {};
    for (const method of ["select", "in", "or", "gte", "lt", "order"]) query[method] = jest.fn(() => query);
    query.range = jest.fn(async (offset: number) => ({ data: offset === 0 ? rows : [], error: null }));
    const from = jest.fn(() => query);
    const client = { from } as unknown as SupabaseClient<Database>;
    const deps = makeDeps({ assessSwellRarity: undefined, loadEngagement: jest.fn(async () => engagement({
      consecutiveUnanswered: 3, lastSentAt: hoursAgo(408), pausedSince: hoursAgo(360),
    })) });
    const summary = await runSwellAlertCron({ now: MORNING, supabase: client, deps });
    const expectedSent = beachPresent && peakPresent && historyPresent && peakGo ? 1 : 0;
    expect(summary.sent).toBe(expectedSent);
    expect(deps.enqueue).toHaveBeenCalledTimes(expectedSent);
    expect(pool).toHaveBeenCalledTimes(1);
    expect(verdict.mock.calls.filter(([args]) => args.forecast.id === "peak").length).toBe(beachPresent && peakPresent ? 1 : 0);
    expect(from.mock.calls.length).toBe(beachPresent ? 2 : 0);
  });
});

describe("swell alert cron: atomic first-sighting claim adapter", () => {
  beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it.each(["claimed", "event_exists", "first_sighting_spacing", "error"])("uses a per-user atomic claim before enqueue: %s", async (outcome) => {
    const rpc = jest.fn(async () => ({ data: { id: outcome === "claimed" ? "claim-1" : null, reason: outcome === "claimed" ? null : outcome },
      error: outcome === "error" ? { message: "claim unavailable" } : null }));
    const from = jest.fn(() => { throw new Error("direct insert bypassed the atomic claim"); });
    const deps = makeDeps({ insertAlert: undefined });
    const summary = await runSwellAlertCron({ now: MORNING,
      supabase: { rpc, from } as unknown as SupabaseClient<Database>, deps });
    expect(rpc).toHaveBeenCalledWith("claim_swell_outlook_first_sighting", expect.objectContaining({
      p_user_id: USER, p_event_key: outlookSwell().id, p_event_keys: [outlookSwell().id, outlookSwell().eventKey],
      p_now: MORNING.toISOString(), p_peak_date: "2026-09-21", p_beach_id: HOME,
    }));
    expect(from).not.toHaveBeenCalled();
    expect(summary.sent).toBe(outcome === "claimed" ? 1 : 0);
    expect(deps.enqueue).toHaveBeenCalledTimes(outcome === "claimed" ? 1 : 0);
    expect(summary.errors).toBe(outcome === "error" ? 1 : 0);
    expect(summary.skippedCounts.event_exists ?? 0).toBe(outcome === "event_exists" ? 1 : 0);
    expect(summary.skippedCounts.first_sighting_spacing ?? 0).toBe(outcome === "first_sighting_spacing" ? 1 : 0);
  });
});

describe("swell alert cron: exception candidate search", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  const paused = engagement({ consecutiveUnanswered: 3, lastSentAt: hoursAgo(408), pausedSince: hoursAgo(360) });
  const early = outlookSwell({ id: "early", eventKey: "early" });
  const later = outlookSwell({ id: "later", eventKey: "later", peakAt: "2026-09-22T15:00:00.000Z" });

  it("sends and records only the first rare candidate, even when the earliest is not rare", async () => {
    const rarity = jest.fn(async (_profile, swell) => swell.id !== "early");
    const deps = makeDeps({ loadEngagement: jest.fn(async () => paused), assessSwellRarity: rarity,
      loadOutlook: jest.fn(async () => [early, later, outlookSwell({ id: "last", peakAt: "2026-09-23T15:00:00.000Z" })]) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(rarity.mock.calls.map(([, swell]) => swell.id)).toEqual(["early", "later"]);
    expect(summary.sent).toBe(1);
    expect(deps.insertAlert).toHaveBeenCalledWith(expect.objectContaining({ eventKey: "later" }));
    expect(deps.enqueue).toHaveBeenCalledTimes(1);
    expect(deps.enqueue).toHaveBeenCalledWith(expect.objectContaining({
      type: "swell_watch", payload: expect.objectContaining({ kind: "coming" }),
    }));
    expect(deps.saveEngagement).toHaveBeenCalledTimes(1);
    expect(savedState(deps, { ...EMPTY_SWELL_OUTLOOK_USER_STATE, ...paused })).toMatchObject({
      lastExceptionAt: MORNING.toISOString(), consecutiveUnanswered: 4, pausedSince: paused.pausedSince,
    });
  });

  it("assesses both non-rare candidates and counts one unengaged skip", async () => {
    const deps = makeDeps({ loadEngagement: jest.fn(async () => paused),
      loadOutlook: jest.fn(async () => [early, later]) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(deps.assessSwellRarity).toHaveBeenCalledTimes(2);
    expect(deps.enqueue).not.toHaveBeenCalled();
    expect(summary.skippedCounts.skipped_unengaged).toBe(1);
    expect(summary.skippedCounts.first_sighting_none).toBeUndefined();
  });

  it("caps rarity work at three candidates per user per run", async () => {
    const deps = makeDeps({ loadEngagement: jest.fn(async () => paused),
      loadOutlook: jest.fn(async () => Array.from({ length: 6 }, (_, index) => outlookSwell({
        id: `candidate-${index}`, peakAt: `2026-09-${21 + index}T15:00:00.000Z`,
      }))) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(deps.assessSwellRarity).toHaveBeenCalledTimes(3);
    expect(summary.skippedCounts.skipped_unengaged).toBe(1);
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it("loads one pool and one paginated forecast input set for several rarity candidates", async () => {
    const pool = jest.mocked(pools.loadUserPool).mockResolvedValue([
      { beach: { ...snapshot.beach, id: HOME } as unknown as Beach, relation: "home", distanceMiles: null },
    ]);
    const history = { ...snapshot.forecast, id: "history", beach_id: HOME, forecast_at: "2026-09-17T15:00:00.000Z" } as EnhancedForecastEntity;
    const rows = [history, { ...history, id: "early", forecast_at: early.peakAt },
      { ...history, id: "later", forecast_at: later.peakAt }];
    jest.mocked(verdicts.evaluateForecastVerdict).mockImplementation(({ forecast }) => ({
      score: forecast.id === "later" ? 90 : 50, verdict: "go",
    } as verdicts.ForecastVerdict));
    const query: Record<string, jest.Mock> = {};
    for (const method of ["select", "in", "or", "gte", "lt", "order"]) query[method] = jest.fn(() => query);
    query.range = jest.fn(async (offset: number) => ({ data: offset === 0 ? rows : [], error: null }));
    const from = jest.fn(() => query);
    const deps = makeDeps({ loadEngagement: jest.fn(async () => paused), assessSwellRarity: undefined,
      loadOutlook: jest.fn(async () => [early, later]) });
    const summary = await runSwellAlertCron({ now: MORNING, supabase: { from } as unknown as SupabaseClient<Database>, deps });
    expect(summary.sent).toBe(1);
    expect(deps.insertAlert).toHaveBeenCalledWith(expect.objectContaining({ eventKey: "later" }));
    expect(pool).toHaveBeenCalledTimes(1);
    expect(query.range.mock.calls.map(([offset]) => offset)).toEqual([0, 3]);
    expect(from.mock.calls).toEqual([["enhanced_forecasts"], ["enhanced_forecasts"]]);
  });

  it("never assesses rarity when exception spacing is closed", async () => {
    const deps = makeDeps({ loadEngagement: jest.fn(async () => ({ ...paused, lastFirstSightingAt: hoursAgo(1) })),
      loadOutlook: jest.fn(async () => [early, later]) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.skippedCounts.first_sighting_spacing).toBe(1);
    expect(deps.assessSwellRarity).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it("keeps the earliest-candidate behavior without rarity work for an engaged user", async () => {
    const deps = makeDeps({ loadOutlook: jest.fn(async () => [later, early]) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.sent).toBe(1);
    expect(deps.insertAlert).toHaveBeenCalledWith(expect.objectContaining({ eventKey: "early" }));
    expect(deps.assessSwellRarity).not.toHaveBeenCalled();
  });

  it("counts a missing location anchor and sends neither first sightings nor follow-ups", async () => {
    const deps = makeDeps({ loadProfiles: jest.fn(async () => [profile({ homeBeachId: null, location: null, anchorSource: "none" })]),
      loadFollowupStates: jest.fn(async () => [pinnedState()]), evaluatePinned: jest.fn(async () => biggerPinned()) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.skippedCounts.skipped_no_location_anchor).toBe(1);
    expect(deps.loadOutlook).not.toHaveBeenCalled();
    expect(deps.evaluatePinned).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
  });
});

describe("swell alert cron: exception eligibility filters", () => {
  beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it("keeps an exception inside forecast and in-range filters", async () => {
    const deps = makeDeps({
      loadEngagement: jest.fn(async () => engagement({ consecutiveUnanswered: 3,
        lastSentAt: hoursAgo(408), pausedSince: hoursAgo(360) })),
      assessSwellRarity: jest.fn(async () => true),
      loadOutlook: jest.fn(async () => [
        outlookSwell({ id: "other", beach: { id: "ffffffff-0000-4000-8000-000000000002", name: "Elsewhere" } }),
        outlookSwell({ id: "shrinking", status: "shrinking" }),
        outlookSwell({ id: "faded", status: "faded" }),
        outlookSwell({ id: "rideable", fit: { status: "rideable", boards: [] } }),
        outlookSwell({ id: "home" }),
      ]) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.sent).toBe(1);
    expect(deps.assessSwellRarity).toHaveBeenCalledTimes(1);
    expect(deps.assessSwellRarity).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: "other" }), MORNING);
    expect(deps.insertAlert).toHaveBeenCalledWith(expect.objectContaining({ eventKey: "other", leadBeachId: "ffffffff-0000-4000-8000-000000000002" }));
  });

  it("does not assess or send an exception outside send hours", async () => {
    const deps = makeDeps({ loadEngagement: jest.fn(async () => engagement({ consecutiveUnanswered: 3,
      lastSentAt: hoursAgo(408), pausedSince: hoursAgo(360) })), assessSwellRarity: jest.fn(async () => true) });
    const summary = await runSwellAlertCron({ now: new Date("2026-09-18T10:00:00.000Z"), deps });
    expect(summary.skippedCounts.first_sighting_window_closed).toBe(1);
    expect(deps.loadOutlook).not.toHaveBeenCalled();
    expect(deps.assessSwellRarity).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it("keeps a rare exception behind the atomic spacing claim", async () => {
    const rpc = jest.fn(async () => ({ data: { id: null, reason: "first_sighting_spacing" }, error: null }));
    const deps = makeDeps({ insertAlert: undefined, loadEngagement: jest.fn(async () => engagement({
      consecutiveUnanswered: 3, lastSentAt: hoursAgo(408), pausedSince: hoursAgo(360),
    })), assessSwellRarity: jest.fn(async () => true) });
    const summary = await runSwellAlertCron({ now: MORNING, supabase: { rpc } as unknown as SupabaseClient<Database>, deps });
    expect(summary.skippedCounts.first_sighting_spacing).toBe(1);
    expect(summary.skippedCounts.event_exists).toBeUndefined();
    expect(deps.assessSwellRarity).toHaveBeenCalledTimes(1);
    expect(deps.enqueue).not.toHaveBeenCalled();
    expect(deps.saveEngagement).not.toHaveBeenCalled();
  });

  it("continues processing other users after an outlook read failure", async () => {
    const deps = makeDeps({ loadProfiles: jest.fn(async () => [profile(), profile({ id: "second-user" })]),
      loadOutlook: jest.fn().mockRejectedValueOnce(new Error("network failure")).mockResolvedValue([outlookSwell()]) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.errors).toBe(1);
    expect(summary.sent).toBe(1);
    expect(deps.enqueue.mock.calls.map(([args]) => args.recipientUserId)).toEqual(["second-user"]);
  });
});

describe('swell first-sighting tide-window flag', () => {
  const oldFlag = process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED;
  afterEach(() => {
    if (oldFlag === undefined) delete process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED;
    else process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED = oldFlag;
    jest.restoreAllMocks();
  });
  const surfWindow = { state: 'recommended' as const,
    window: { start: '2026-10-08T17:00:00.000Z', end: '2026-10-08T19:00:00.000Z', localDate: '2026-10-08',
      timezone: 'America/Los_Angeles', faceHeightFt: { min: 3, max: 4 } },
    reasons: ['high_tide_outside_preference', 'better_tide_after_peak'] };

  it('does no window I/O for a follow-up denied by the engagement gate', async () => {
    process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED = 'true';
    const loadSurfWindow = jest.fn(async () => surfWindow);
    const deps = makeDeps({ loadSurfWindow,
      loadEngagement: jest.fn(async () => engagement({ consecutiveUnanswered: 3,
        lastSentAt: hoursAgo(120), pausedSince: hoursAgo(72) })),
      loadFollowupStates: jest.fn(async () => [pinnedState()]),
      evaluatePinned: jest.fn(async () => biggerPinned()),
      loadOutlook: jest.fn(async () => []),
    });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.skippedCounts.skipped_unengaged).toBe(1);
    expect(deps.evaluatePinned).toHaveBeenCalledTimes(1);
    expect(loadSurfWindow).not.toHaveBeenCalled();
    expect(deps.resolveHeldBeaches).not.toHaveBeenCalled();
    expect(deps.claimFollowup).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it('includes the computed window when enabled', async () => {
    process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED = 'true';
    const compute = jest.fn(async () => surfWindow);
    const deps = makeDeps({ loadSurfWindow: compute });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.sent).toBe(1);
    expect(compute).toHaveBeenCalledWith(profile(), { beachId: HOME, arrivalAt: outlookSwell().arrivalAt, peakAt: outlookSwell().peakAt, fadeAt: null }, MORNING);
    const payload = deps.enqueue.mock.calls[0][0].payload;
    expect(payload.surf_window).toMatchObject({ state: 'recommended', local_date: '2026-10-08', timezone: 'America/Los_Angeles' });
    expect(payload.body).toContain('Best window Thu 10 AM–12 PM.');
    expect(payload.body.length).toBeLessThanOrEqual(300);
    expect(payload.forecast_at).toBe(outlookSwell().peakAt);
  });

  it('checks the lead beach for holds over the window the push names, before claiming', async () => {
    process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED = 'true';
    const resolveHeldBeaches = jest.fn(async ({ candidates }: { candidates: Array<{ candidateId: string }> }) =>
      new Map(candidates.map((candidate) => [candidate.candidateId, 'major_event_hold'])));
    const deps = makeDeps({ loadSurfWindow: jest.fn(async () => surfWindow), resolveHeldBeaches });

    const summary = await runSwellAlertCron({ now: MORNING, deps });

    expect(resolveHeldBeaches.mock.calls[0][0].candidates[0]).toEqual({
      candidateId: 'lead', beachId: HOME, startsAt: surfWindow.window.start, endsAt: surfWindow.window.end,
    });
    expect(deps.insertAlert).not.toHaveBeenCalled();
    expect(summary.skippedCounts.held_major_event_hold).toBe(1);
  });

  it.each([undefined, 'false', 'TRUE', '1'])('keeps flag-off payloads byte-identical: %s', async (flag) => {
    if (flag === undefined) delete process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED;
    else process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED = flag;
    const compute = jest.fn(async () => surfWindow);
    const deps = makeDeps({ loadSurfWindow: compute });
    await runSwellAlertCron({ now: MORNING, deps });
    const baseline = makeDeps();
    await runSwellAlertCron({ now: MORNING, deps: baseline });
    expect(JSON.stringify(deps.enqueue.mock.calls[0][0].payload)).toBe(JSON.stringify(baseline.enqueue.mock.calls[0][0].payload));
    expect(compute).not.toHaveBeenCalled();
  });

  it('still sends the unchanged push when window computation throws', async () => {
    process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED = 'true';
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const deps = makeDeps({ loadSurfWindow: jest.fn(() => { throw new Error('window failed'); }) });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.sent).toBe(1);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('window'), expect.any(Error));
    process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED = 'false';
    const baseline = makeDeps();
    await runSwellAlertCron({ now: MORNING, deps: baseline });
    expect(deps.enqueue.mock.calls[0][0].payload).toEqual(baseline.enqueue.mock.calls[0][0].payload);
  });
});

it('waits for a macrotask window result before building the first-sighting payload', async () => {
  const oldFlag = process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED;
  process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED = 'true';
  try {
    const loadWindow = jest.fn(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      return { state: 'recommended' as const,
        window: { start: '2026-10-08T17:00:00.000Z', end: '2026-10-08T19:00:00.000Z', localDate: '2026-10-08',
          timezone: 'America/Los_Angeles', faceHeightFt: { min: 3, max: 4 } },
        reasons: ['high_tide_outside_preference', 'better_tide_after_peak'] };
    });
    const deps = makeDeps({ loadSurfWindow: loadWindow });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.sent).toBe(1);
    expect(loadWindow).toHaveBeenCalledTimes(1);
    expect(deps.enqueue.mock.calls[0][0].payload.surf_window).toMatchObject({ state: 'recommended' });
    expect(deps.enqueue.mock.calls[0][0].payload.body).toContain('Best window Thu 10 AM–12 PM.');
  } finally {
    if (oldFlag === undefined) delete process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED;
    else process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED = oldFlag;
  }
});

it.each(['recommended', 'throws'])('handles the lead-beach window in the default adapter: %s', async (outcome) => {
  jest.clearAllMocks();
  const oldFlag = process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED;
  process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED = 'true';
  const rows = Array.from({ length: 24 }, (_, hour) => ({ ...snapshot.forecast, id: `hour-${hour}`, beach_id: HOME,
    forecast_at: new Date(Date.parse('2026-09-21T07:00:00.000Z') + hour * 3_600_000).toISOString(),
    wave_height: '3-4 ft', tide_height: hour >= 10 && hour < 12 ? '2' : '5', wind_speed: '3 mph' } as EnhancedForecastEntity));
  const tideRows = [...rows, { ...rows[0], forecast_at: '2026-09-22T07:00:00.000Z' }]
    .map((row) => ({ beach_id: HOME, ts: row.forecast_at, tide_ft: row.id === 'hour-12' ? 3 : Number(row.tide_height), tide_height_m: null, source: 'noaa', station_id: '9410230', created_at: MORNING.toISOString() }));
  const spot = { ...snapshot.beach, id: HOME, timezone: 'America/Los_Angeles', preferred_tide_ft_min: 0, preferred_tide_ft_max: 3 } as unknown as Beach;
  let releaseHazard: (value: null) => void = () => { throw new Error('hazard read not started'); };
  const hazard = new Promise<null>((resolve) => { releaseHazard = resolve; });
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
  const realFind = jest.requireActual<typeof tideWindow>('@/lib/alerts/surf-window/tide-aware-window').findTideAwareWindow;
  const find = jest.spyOn(tideWindow, 'findTideAwareWindow').mockImplementation((args) => {
    if (outcome === 'throws') {
      releaseHazard(null);
      throw new Error('window function failed');
    }
    const result = realFind(args);
    releaseHazard(null);
    return result;
  });
  const verdict = jest.mocked(verdicts.evaluateForecastVerdict).mockImplementation(({ forecast }) => ({
    forecast, score: 90, verdict: Number(forecast.tide_height) <= 3 ? 'go' : 'no',
  } as verdicts.ForecastVerdict));
  const queries: Record<string, Record<string, jest.Mock>> = {};
  const from = jest.fn((table: string) => {
    const query: Record<string, jest.Mock> = {};
    for (const method of ['select', 'eq', 'in', 'or', 'gte', 'lt', 'order']) query[method] = jest.fn(() => query);
    query.maybeSingle = jest.fn(async () => ({ data: spot, error: null }));
    query.range = jest.fn(async (offset: number) => ({ data: offset === 0 ? rows : [], error: null }));
    if (table === 'tide_forecasts') query.range = jest.fn(async (offset: number) => ({ data: offset === 0 ? tideRows : [], error: null }));
    queries[table] = query;
    return query;
  });
  try {
    const swell = outlookSwell({ fadeAt: '2026-09-22T03:00:00.000Z' });
    const traveler = profile({ timezone: 'Pacific/Honolulu' });
    const deps = makeDeps({ loadProfiles: jest.fn(async () => [traveler]), loadOutlook: jest.fn(async () => [swell]),
      loadFirstSightingHazard: jest.fn(() => hazard) });
    // 10:00 in Honolulu, inside the traveller's send hours.
    const sendAt = new Date(MORNING.getTime() + 3 * 3_600_000);
    const summary = await runSwellAlertCron({ now: sendAt, supabase: { from } as unknown as SupabaseClient<Database>, deps });
    expect(summary.sent).toBe(1);
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ timezone: 'America/Los_Angeles', skillLevel: 'advanced', beach: spot,
      isTideReasonEligible: isTideReasonEligibleBeach }));
    const failureCalls = [[expect.stringContaining('window computation failed'), expect.any(Error)]];
    expect(warning.mock.calls).toEqual(outcome === 'throws' ? failureCalls : []);
    expect(verdict.mock.calls.map(([args]) => ({ timezone: args.timezone, experienceLevel: args.experienceLevel })))
      .toEqual(outcome === 'throws' ? [] : rows.map(() => ({ timezone: 'America/Los_Angeles', experienceLevel: 'advanced' })));
    expect(queries.enhanced_forecasts.order).toHaveBeenCalledWith('forecast_at', { ascending: true });
    expect(queries.tide_forecasts.in).toHaveBeenCalledWith('beach_id', [HOME]);
    expect(deps.enqueue.mock.calls[0][0].payload.surf_window).toEqual(outcome === 'throws' ? undefined : {
      state: 'recommended', start: '2026-09-21T17:00:00.000Z', end: '2026-09-21T19:00:00.000Z',
      local_date: '2026-09-21', timezone: 'America/Los_Angeles', reasons: ['high_tide_outside_preference', 'better_tide_after_peak'] });
    expect(deps.enqueue.mock.calls[0][0].payload.body.includes('Best window Mon 10 AM–12 PM.')).toBe(outcome === 'recommended');
  } finally {
    if (oldFlag === undefined) delete process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED;
    else process.env.SWELL_OUTLOOK_TIDE_WINDOW_ENABLED = oldFlag;
    jest.restoreAllMocks();
  }
});

describe("Daily Call ownership for outlook swells", () => {
  const originalEnv = { ...process.env };
  beforeEach(() => {
    process.env.DAILY_CALL_ENABLED = "true";
    process.env.DAILY_CALL_USER_ALLOWLIST = "";
  });
  afterEach(() => { process.env = { ...originalEnv }; });

  it.each([
    { forecastAlerts: true, enabled: true, allowed: true, sends: 0 },
    { forecastAlerts: false, enabled: true, allowed: true, sends: 1 },
    { forecastAlerts: null, enabled: true, allowed: true, sends: 1 },
    { forecastAlerts: true, enabled: false, allowed: true, sends: 1 },
    { forecastAlerts: true, enabled: true, allowed: false, sends: 1 },
  ])("gates a same-day first sighting with $forecastAlerts/$enabled/$allowed", async ({ forecastAlerts, enabled, allowed, sends }) => {
    process.env.DAILY_CALL_ENABLED = String(enabled);
    process.env.DAILY_CALL_USER_ALLOWLIST = allowed ? "" : "another-user";
    const deps = makeDeps({
      loadProfiles: jest.fn(async () => [profile({ notifForecastAlerts: forecastAlerts })]),
      loadOutlook: jest.fn(async () => [outlookSwell({ notable: true, peakAt: "2026-09-19T05:00:00.000Z" })]),
    });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(deps.enqueue).toHaveBeenCalledTimes(sends);
    expect(deps.insertAlert).toHaveBeenCalledTimes(sends);
    expect(deps.saveFirstTold).toHaveBeenCalledTimes(sends);
    expect(summary.skippedCounts.skipped_daily_call_owns_today ?? 0).toBe(sends === 0 ? 1 : 0);
    expect(deps.saveEngagement).toHaveBeenCalledTimes(sends);
  });

  it("still sends and pins a days-ahead first sighting to a Daily Call recipient", async () => {
    const deps = makeDeps({
      loadProfiles: jest.fn(async () => [profile({ notifForecastAlerts: true })]),
      loadOutlook: jest.fn(async () => [outlookSwell({ notable: true })]),
    });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.sentByKind).toEqual({ coming: 1 });
    expect(deps.enqueue).toHaveBeenCalledTimes(1);
    expect(deps.saveFirstTold).toHaveBeenCalledTimes(1);
    expect(savedState(deps)).toMatchObject({ consecutiveUnanswered: 1, lastFirstSightingAt: MORNING.toISOString() });
  });

  it("withholds a moved follow-up whose told peak is today without recording a send", async () => {
    const state = { ...pinnedState(), lastPeakAt: "2026-09-18T22:00:00.000Z" };
    const event = beachSwellEvent({ beachId: HOME, eventKey: state.eventKey, peakAt: "2026-09-20T15:00:00.000Z" });
    const deps = makeDeps({
      loadProfiles: jest.fn(async () => [profile({ notifForecastAlerts: true })]),
      loadFollowupStates: jest.fn(async () => [state]),
      evaluatePinned: jest.fn(async () => ({ ...biggerPinned(), event })),
      loadOutlook: jest.fn(async () => []),
    });
    const summary = await runSwellAlertCron({ now: MORNING, deps });
    expect(summary.skippedCounts.skipped_daily_call_owns_today).toBe(1);
    expect(deps.enqueue).not.toHaveBeenCalled();
    expect(deps.claimFollowup).not.toHaveBeenCalled();
    expect(deps.saveEngagement).not.toHaveBeenCalled();
  });
});

describe("swell alert cron: held beaches", () => {
  beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  const OTHER = "ffffffff-0000-4000-8000-000000000002";
  const HELD_OPTION = "ffffffff-0000-4000-8000-000000000003";

  function holding(beachIds: string[]): jest.Mock {
    return jest.fn(async ({ candidates }: { candidates: Array<{ candidateId: string; beachId: string }> }) =>
      new Map(candidates
        .filter((candidate) => beachIds.includes(candidate.beachId))
        .map((candidate) => [candidate.candidateId, "water_quality_hold"])));
  }

  it("skips a first sighting whose lead beach is held before claiming it, and tells the next swell", async () => {
    const clear = outlookSwell({
      id: `${OTHER}:NW:2026-09-21:p`, eventKey: `${OTHER}:NW:2026-09-21:p`,
      beach: { id: OTHER, name: "Osprey" }, faceHeightFt: { min: 3, max: 4 },
    });
    const deps = makeDeps({
      loadOutlook: jest.fn(async () => [outlookSwell(), clear]),
      resolveHeldBeaches: holding([HOME]),
    });

    const summary = await runSwellAlertCron({ now: MORNING, deps });

    expect(deps.resolveHeldBeaches).toHaveBeenCalledWith(expect.objectContaining({
      profileExperience: "advanced", asOf: MORNING,
    }));
    expect(deps.insertAlert).toHaveBeenCalledTimes(1);
    expect(deps.insertAlert).toHaveBeenCalledWith(expect.objectContaining({ leadBeachId: OTHER }));
    expect(summary.skippedCounts.held_water_quality_hold).toBe(1);
  });

  it("drops a held alternative from the push's beaches and its Also line", async () => {
    const deps = makeDeps({
      loadOutlook: jest.fn(async () => [outlookSwell({
        options: [
          { beachId: HELD_OPTION, beachName: "Held Spot", relation: "nearby", faceHeightFt: { min: 3, max: 4 } },
          { beachId: OTHER, beachName: "Osprey", relation: "favorite", faceHeightFt: { min: 2, max: 3 } },
        ],
      })]),
      resolveHeldBeaches: holding([HELD_OPTION]),
    });

    await runSwellAlertCron({ now: MORNING, deps });

    const payload = deps.enqueue.mock.calls[0][0].payload as {
      body: string;
      beaches: Array<{ beach_id: string }>;
    };
    expect(payload.beaches.map(({ beach_id }) => beach_id)).toEqual([HOME, OTHER]);
    expect(payload.body).toContain(" and 3 ft at Osprey.");
    expect(payload.body).not.toContain("Held Spot");

    const evaluateCandidates = jest.fn(async ({ candidates }) =>
      (candidates as MajorEventHoldCandidate[]).map((value) => ({
        candidateId: value.candidateId,
        evaluation: { outcome: "allow" as const, holdIds: [], holdEpoch: "epoch" },
        recommendationAvailability: { state: "available" as const, holdEpoch: "epoch" },
      })));
    const delivery = await resolveNotificationMajorEventHold(
      { eventId: "event-1", type: "swell_watch", payload, profileExperience: "beginner", mode: "enforce" },
      { evaluateCandidates },
    );
    expect(delivery.status).toBe("allowed");
    expect(evaluateCandidates.mock.calls[0][0].candidates.map((value: MajorEventHoldCandidate) => value.beachId))
      .toEqual([HOME, OTHER]);
  });

  it("does not claim or send a follow-up for a held pinned beach", async () => {
    const deps = makeDeps({
      loadFollowupStates: jest.fn(async () => [pinnedState()]),
      evaluatePinned: jest.fn(async () => biggerPinned()),
      loadOutlook: jest.fn(async () => []),
      resolveHeldBeaches: holding([HOME]),
    });

    const summary = await runSwellAlertCron({ now: MORNING, deps });

    expect(deps.claimFollowup).not.toHaveBeenCalled();
    expect(deps.enqueue).not.toHaveBeenCalled();
    expect(summary.skippedCounts.held_water_quality_hold).toBe(1);
  });
});

describe("first-sighting push with the swell_story_push switch on", () => {
  beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());
  const STORY: PushRegionStory = {
    regionEventKey: "San Diego:WNW:2026-09-21", storyKey: "7-4-2026-09-21", storySource: "written",
    story: "A west-northwest long-period groundswell arrives and peaks Monday: chest-high at most spots.",
    directionLabel: "WNW", kind: "swell", periodS: 14, peakAt: "2026-09-21T15:00:00.000Z",
  };
  const on = (overrides: Record<string, unknown> = {}) => makeDeps({ isStoryPushEnabled: jest.fn(async () => true),
    loadPushStory: jest.fn(async () => STORY), ...overrides });

  it("sends the new title and body under today's keys and dedupe", async () => {
    const today = makeDeps({ isStoryPushEnabled: jest.fn(async () => false) });
    await runSwellAlertCron({ now: MORNING, deps: today as never });
    const deps = on();
    await runSwellAlertCron({ now: MORNING, deps: deps as never });
    const swell = outlookSwell();

    expect(deps.loadPushStory).toHaveBeenCalledWith(USER,
      { eventKey: swell.eventKey, beachId: HOME, peakAt: swell.peakAt, directionDeg: 300 }, MORNING, { withoutSize: true });
    const before = today.enqueue.mock.calls[0][0];
    const after = deps.enqueue.mock.calls[0][0];
    expect(after.payload.title).toBe("WNW groundswell on the way, Mon");
    expect(after.payload.body.startsWith(`${STORY.story} Sets to 4.5 ft at Blacks Beach.`)).toBe(true);
    expect(after.payload).toMatchObject({ region_event_key: STORY.regionEventKey, story_key: STORY.storyKey, body_source: "written" });
    expect(after.dedupeKey).toBe(before.dedupeKey);
    expect({ event_key: after.payload.event_key, title_id: after.payload.title_id, share_url: after.payload.share_url }).toEqual(
      { event_key: before.payload.event_key, title_id: before.payload.title_id, share_url: before.payload.share_url });
    expect("body_source" in before.payload).toBe(false);
  });

  it("reports an unexpected story error and sends today's text, marked template", async () => {
    const today = makeDeps({ isStoryPushEnabled: jest.fn(async () => false) });
    await runSwellAlertCron({ now: MORNING, deps: today as never });
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const bug = new TypeError("Cannot read properties of undefined (reading 'directionLabel')");
    const deps = on({ loadPushStory: jest.fn(async () => { throw bug; }) });
    await runSwellAlertCron({ now: MORNING, deps: deps as never });
    expect(Sentry.captureException).toHaveBeenCalledWith(bug, expect.objectContaining({
      tags: expect.objectContaining({ component: "swell-push-story" }) }));
    expect(deps.enqueue.mock.calls[0][0].payload).toEqual({ ...today.enqueue.mock.calls[0][0].payload, body_source: "template" });
  });

  it("sends today's text, marked template, when the story lookup fails", async () => {
    const today = makeDeps({ isStoryPushEnabled: jest.fn(async () => false) });
    await runSwellAlertCron({ now: MORNING, deps: today as never });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const deps = on({ loadPushStory: jest.fn(async () => { throw new Error("region read failed"); }) });
    await runSwellAlertCron({ now: MORNING, deps: deps as never });
    expect(deps.enqueue.mock.calls[0][0].payload).toEqual({ ...today.enqueue.mock.calls[0][0].payload, body_source: "template" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Push story lookup failed"), expect.any(Error));
  });
});
