/**
 * @jest-environment node
 */

jest.mock("@/lib/alerts/canonical-forecast-verdict", () => {
  const actual = jest.requireActual("@/lib/alerts/canonical-forecast-verdict");
  return { ...actual, evaluateForecastVerdict: jest.fn(actual.evaluateForecastVerdict) };
});

jest.mock("@/lib/alerts/window-refiner", () => {
  const actual = jest.requireActual("@/lib/alerts/window-refiner");
  return { ...actual, refineWindow: jest.fn(actual.refineWindow) };
});

import type { SupabaseClient } from "@supabase/supabase-js";
import type { PoolBeach } from "@/lib/alerts/user-pool";
import { evaluateForecastVerdict } from "@/lib/alerts/canonical-forecast-verdict";
import { refineWindow } from "@/lib/alerts/window-refiner";
import {
  createDailyCallHistoryLoader,
  runDailyCallCron,
  type DailyCallDeps,
  type DailyCallHistoryEntry,
  type DailyCallProfile,
  type DailyCallRankingDeps,
  type FairRowFacts,
} from "@/lib/cron/daily-call-runner";
import { buildCanonicalSessionDecision } from "@/lib/recommendations/canonical-decision";
import { getRecommendationLabel } from "@/lib/services/discovery/response-formatter";
import { selectTitle } from "@/lib/notifications/copy/select-title";
import { FAIR_PLAIN_CLOSES, FAIR_VERDICTS } from "@/lib/notifications/copy/daily-call-fair-body";
import { parseDailyCallPayload } from "@/lib/notifications/types/daily-call";
import { NOTIFICATION_REGISTRY } from "@/lib/notifications/registry";
import titlePool from "@/lib/notifications/copy/surf-titles.v1.json";
import type {
  CanonicalWeekScoutResponse,
  WeekScoutDayResponse,
  WeekScoutWindowResponse,
} from "@/lib/services/discovery/week-scout";
import type { Database } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

const actualVerdict = jest.requireActual<typeof import("@/lib/alerts/canonical-forecast-verdict")>(
  "@/lib/alerts/canonical-forecast-verdict",
).evaluateForecastVerdict;
const verdict = jest.mocked(evaluateForecastVerdict);
const refiner = jest.mocked(refineWindow);

// Monday 2026-12-07, 7 AM PST.
const now = new Date("2026-12-07T15:00:00.000Z");
const alertDate = "2026-12-07";
const userId = "10000000-0000-4000-8000-000000000001";
const blacksId = "20000000-0000-4000-8000-000000000001";
const ospreyId = "20000000-0000-4000-8000-000000000002";
const scrippsId = "20000000-0000-4000-8000-000000000003";
const supabase = {} as SupabaseClient<Database>;

function poolBeach(id: string, name: string, relation: PoolBeach["relation"]): PoolBeach {
  return {
    beach: {
      id, name, short_name: name, slug: name.toLowerCase(), timezone: "America/Los_Angeles",
      skill_level: "intermediate", break_type: "beach", lat: 32.88, lon: -117.25,
      wind_offshore_deg: 90, wind_offshore_tol_deg: 45, aspect_deg: 270,
    } as PoolBeach["beach"],
    relation,
    distanceMiles: relation === "nearby" ? 4 : null,
  };
}

const home = poolBeach(blacksId, "Blacks", "home");
const favorite = poolBeach(ospreyId, "Osprey", "favorite");
const nearby = poolBeach(scrippsId, "Scripps", "nearby");

const profile: DailyCallProfile = {
  id: userId,
  homeBeachId: blacksId,
  timezone: "America/Los_Angeles",
  dailyCallTime: "07:00",
  notifPushEnabled: true,
  notifForecastAlerts: true,
  experienceLevel: "advanced",
  maxDriveMinutes: null,
  location: null,
  homeBeach: home.beach,
};

// 1:00 to 5:03 PM PST.
const START = "2026-12-07T21:00:00.000Z";
const END = "2026-12-08T01:03:00.000Z";
const TIDE = "Rising tide the whole window, high at 7:21 PM.";

function forecastRow(beachId: string, hourUtc: number, overrides: Partial<EnhancedForecastEntity> = {}): EnhancedForecastEntity {
  const at = new Date(Date.UTC(2026, 11, 7, hourUtc)).toISOString();
  return {
    id: `${beachId}-${hourUtc}`,
    beach_id: beachId,
    forecast_at: at,
    forecast_date: alertDate,
    forecast_time: `${String((hourUtc + 16) % 24).padStart(2, "0")}:00:00`,
    wave_height: "4.5",
    wave_period: "9",
    swell_1_period: "9",
    wave_direction: "W",
    wind_speed: "0",
    wind_direction: "E",
    wind_direction_deg: 90,
    tide_height: "3",
    tide_status: "Rising",
    water_temp: "60",
    confidence_score: 80,
    data_source: "NOAA_NWS",
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
    ...overrides,
  };
}

/** Hourly rows from noon to 6 PM PST. */
function dayRows(beachId: string, overrides: Partial<EnhancedForecastEntity> = {}): EnhancedForecastEntity[] {
  return [20, 21, 22, 23, 24, 25, 26].map((hour) => forecastRow(beachId, hour, overrides));
}

function scoutWindow(beachId: string, overrides: Partial<WeekScoutWindowResponse> = {}): WeekScoutWindowResponse {
  return {
    id: `window-${beachId}`,
    beachId,
    start: START,
    end: END,
    displayWindowStart: START,
    displayWindowEnd: END,
    peakTime: "2026-12-07T23:00:00.000Z",
    conditionScore: 62,
    personalVerdict: "maybe",
    personalLabel: "FAIR",
    isBeachDayBest: true,
    rankedSpots: [],
    ...overrides,
  } as WeekScoutWindowResponse;
}

function scoutDay(windows: WeekScoutWindowResponse[], exclusionReasons: string[] = [], bestWindowId?: string): WeekScoutDayResponse {
  const best = windows.find((window) => window.id === bestWindowId) ?? windows[0] ?? null;
  return {
    localDate: alertDate,
    windows,
    bestWindowId: best?.id ?? null,
    bestDayWindow: best,
    exclusionReasons,
  } as WeekScoutDayResponse;
}

/** Scores the evaluator mock gives each row id; a row not listed scores `fallback`. */
let rowScores: Record<string, number> = {};
let fallbackScore = 62;

function mockVerdicts(): void {
  verdict.mockImplementation((args) => {
    const score = rowScores[args.forecast.id] ?? fallbackScore;
    const decision = buildCanonicalSessionDecision({
      anchorTime: args.now.toISOString(),
      scope: {
        kind: "plan_next_session",
        windowStart: args.forecast.forecast_at,
        windowEnd: new Date(Date.parse(args.forecast.forecast_at) + 3_600_000).toISOString(),
        timezone: args.timezone,
      },
      profileExperience: "advanced",
      recommendationAvailability: { state: "available", holdEpoch: "daily-call", resolutionAsOf: args.now.toISOString() },
      candidates: [{
        candidateId: `daily-call:${args.forecast.id}`,
        beachId: args.beach.id,
        beachName: args.beach.name,
        beachSkillLevel: "intermediate",
        windowStart: args.forecast.forecast_at,
        windowEnd: new Date(Date.parse(args.forecast.forecast_at) + 3_600_000).toISOString(),
        timezone: args.timezone,
        forecastId: args.forecast.id,
        forecastAt: args.forecast.forecast_at,
        waveHeight: args.forecast.wave_height,
        utilityScore: score,
        recommendationLabel: getRecommendationLabel(score),
      }],
    });
    return { forecast: args.forecast, score, verdict: decision.verdict, decision };
  });
}

/** A 9 s swell is the clearly weakest part: the reason is the short swell. */
function shortSwellFacts({ score }: { score: number }): FairRowFacts {
  return {
    bandLabel: getRecommendationLabel(score),
    characterLabel: getRecommendationLabel(score),
    learnerLabel: getRecommendationLabel(score),
    facts: {
      components: { waveFit: 45, period: (9 / 13) * 18, wind: 25, tide: 9 },
      appliedEffects: [],
      idealMinFt: 3,
      idealMaxFt: 8,
    },
  };
}

type Deps = Partial<DailyCallDeps & DailyCallRankingDeps>;

function deps(day = scoutDay([scoutWindow(blacksId)]), overrides: Deps = {}): Deps {
  return {
    isEnabled: () => true,
    isUserAllowed: () => true,
    isBodyV2Enabled: () => true,
    isFairDayEnabled: () => true,
    usesSharedRanking: () => true,
    loadProfiles: jest.fn(async () => [profile]),
    resolveTimezone: () => "America/Los_Angeles",
    getSunrise: () => null,
    loadPool: jest.fn(async () => [home, favorite, nearby]),
    buildCandidates: jest.fn(async () => { throw new Error("legacy path must not run"); }),
    rankDay: jest.fn(async () => ({ days: [day] }) as CanonicalWeekScoutResponse),
    loadBeachDay: jest.fn(async ({ beach }) => ({ forecasts: dayRows(beach.id), tideSamples: null })),
    resolveHeldBeaches: jest.fn(async () => new Map()),
    alreadySentToday: jest.fn(async () => false),
    loadSwellEventKey: jest.fn(async () => null),
    loadRecentTitleIds: jest.fn(async () => []),
    loadRecentCalls: jest.fn(async () => []),
    selectTitle: jest.fn(selectTitle),
    enqueue: jest.fn(async () => ({ enqueued: true as const, eventId: "event-1" })),
    loadHazard: jest.fn(async () => null),
    loadWaterAdvisory: jest.fn(async () => null),
    loadBoardsForPicks: jest.fn(async () => []),
    loadStationTideTurns: jest.fn(async () => [
      { at: "2026-12-07T19:30:00.000Z", type: "low" as const },
      { at: "2026-12-08T03:21:00.000Z", type: "high" as const },
    ]),
    fairRowFacts: jest.fn(shortSwellFacts),
    ...overrides,
  };
}

async function run(mocked: Deps, at = now) {
  const summary = await runDailyCallCron({ now: at, supabase, deps: mocked });
  const calls = jest.mocked(mocked.enqueue!).mock.calls;
  return { summary, payloads: calls.map(([args]) => args.payload as Record<string, unknown>), calls };
}

const FAIR_TITLE_TEXT = titlePool.daily_fair.map((entry) => entry.title.replace(" {beach} {window}", ""));
const GO_TITLE_TEXT = titlePool.daily.map((entry) => entry.title.replace(" {beach} {window}", ""));
const FAIR_MARKER = new RegExp([...Object.values(FAIR_VERDICTS), ...Object.values(FAIR_PLAIN_CLOSES), "short at", "a bit jumbled"]
  .map((text) => text.replace(/[.,]/g, "\\$&")).join("|"));

function history(entries: Array<Partial<DailyCallHistoryEntry> & { hoursAgo: number }>): DailyCallHistoryEntry[] {
  return entries.map(({ hoursAgo, ...entry }): DailyCallHistoryEntry => ({
    titleId: null, callKind: "go", fairParts: [], ...entry,
    createdAt: new Date(now.getTime() - hoursAgo * 3_600_000).toISOString(),
  })).sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
}

beforeEach(() => {
  rowScores = {};
  fallbackScore = 62;
  mockVerdicts();
  refiner.mockImplementation(jest.requireActual("@/lib/alerts/window-refiner").refineWindow);
});

describe("fair-day Daily Call", () => {
  it("sends a fair push for the home break on a day with no go pick", async () => {
    const mocked = deps();
    const { summary, payloads } = await run(mocked);
    expect(summary).toMatchObject({ sent: 1, silent: 0, errors: 0 });
    expect(summary.skippedCounts).toMatchObject({ fair_sent: 1, no_go_window: 0 });
    const payload = payloads[0];
    expect(payload).toMatchObject({
      beach_id: blacksId, call_kind: "fair", body_version: "v2", window_start: START, window_end: END,
      comparison: null, swell_event_key: null,
    });
    expect(payload).not.toHaveProperty("options");
    expect(payload.fair_parts).toEqual(expect.arrayContaining([expect.stringMatching(/^s-/)]));
    expect(String(payload.title_id)).toMatch(/^f\d\d$/);
    expect(FAIR_TITLE_TEXT.some((text) => String(payload.title).startsWith(`${text} Blacks`))).toBe(true);
    expect(GO_TITLE_TEXT.some((text) => String(payload.title).startsWith(text))).toBe(false);
    expect(payload.reason).toContain(TIDE);
    expect(payload.reason).toMatch(FAIR_MARKER);
    expect(String(payload.reason).length).toBeLessThanOrEqual(240);
    expect(payload.session_decision).toMatchObject({ verdict: "maybe" });
    // The stored payload keeps the fair fields, and the push opens Beach Detail at that beach.
    const parsed = parseDailyCallPayload(payload);
    expect(parsed).toMatchObject({ call_kind: "fair", fair_parts: payload.fair_parts });
    const push = NOTIFICATION_REGISTRY.daily_call.buildPushPayload(parsed);
    expect(push).toMatchObject({ title: payload.title, body: payload.reason, data: { type: "daily_call", beach_id: blacksId, window_start: START } });
    expect(jest.mocked(mocked.enqueue!).mock.calls[0][0]).toMatchObject({
      type: "daily_call", recipientUserId: userId, dedupeKey: `daily_call:${userId}:${alertDate}`,
    });
    expect(mocked.loadBoardsForPicks).not.toHaveBeenCalled();
  });

  it("writes the 9 s reason and the window's tide into the body", async () => {
    const { payloads } = await run(deps());
    expect(payloads[0].reason).toMatch(/9s/);
    expect((payloads[0].reason as string).match(/9s/g)).toHaveLength(1);
  });

  it("decides fair from real scoring on a full beach row, and skips a weak part whose fact does not hold", async () => {
    verdict.mockImplementation(actualVerdict);
    // 3.5 ft at 9 s with 2 mph wind scores a real 64 maybe for an advanced surfer.
    const mocked = deps(undefined, {
      fairRowFacts: undefined,
      loadBeachDay: jest.fn(async ({ beach }) => ({ forecasts: dayRows(beach.id, { wave_height: "3.5", wind_speed: "2" }), tideSamples: null })),
    });
    const { summary, payloads } = await run(mocked);
    expect(summary.skippedCounts.fair_sent).toBe(1);
    expect(payloads[0].session_decision).toMatchObject({ verdict: "maybe" });
    // Wave size is the weakest part, but 3.5 ft sits inside the advanced ideal range: no "small" claim.
    // The next weak part is the 9 s period, and its fact holds.
    const parts = payloads[0].fair_parts as string[];
    expect(parts.some((part) => part.startsWith("r-small"))).toBe(false);
    expect(parts).toEqual(expect.arrayContaining([expect.stringMatching(/^r-short-/)]));
    expect(payloads[0].reason).toContain("Chest high, 3–4 ft");
  });

  describe("flags", () => {
    async function silentDay(flags: { fair: boolean; v2: boolean }) {
      const mocked = deps(undefined, { isFairDayEnabled: () => flags.fair, isBodyV2Enabled: () => flags.v2 });
      return { ...(await run(mocked)), mocked };
    }

    it.each([
      { fair: false, v2: false }, { fair: true, v2: false }, { fair: false, v2: true },
    ])("keeps today's silent day with fair $fair and v2 $v2", async (flags) => {
      const { summary, payloads, mocked } = await silentDay(flags);
      expect(payloads).toEqual([]);
      expect(summary).toMatchObject({ sent: 0, silent: 1, errors: 0 });
      expect(summary.skippedCounts).toEqual(expect.objectContaining({ no_go_window: 1 }));
      expect(Object.keys(summary.skippedCounts).filter((key) => key.startsWith("fair_"))).toEqual([]);
      expect(mocked.loadRecentCalls).not.toHaveBeenCalled();
      expect(mocked.loadBeachDay).not.toHaveBeenCalled();
      expect(mocked.resolveHeldBeaches).not.toHaveBeenCalled();
    });

    it("reads the real env flag: unset is off", async () => {
      const saved = process.env.DAILY_CALL_FAIR_DAY_ENABLED;
      delete process.env.DAILY_CALL_FAIR_DAY_ENABLED;
      try {
        const { isFairDayEnabled: _unused, ...withoutSwitch } = deps();
        const { payloads, summary } = await run(withoutSwitch);
        expect(payloads).toEqual([]);
        expect(summary.skippedCounts.no_go_window).toBe(1);
      } finally {
        if (saved !== undefined) process.env.DAILY_CALL_FAIR_DAY_ENABLED = saved;
      }
    });

    function goDay(): Deps {
      fallbackScore = 82;
      return deps(scoutDay([scoutWindow(blacksId, { conditionScore: 82, personalVerdict: "go" })]), {
        selectTitle: jest.fn(selectTitle),
      });
    }

    it.each([
      { fair: true, v2: false },
    ])("sends the same go payload, byte for byte, with fair $fair and v2 $v2 as with both off", async (flags) => {
      const off = await run({ ...goDay(), isFairDayEnabled: () => false, isBodyV2Enabled: () => false });
      const on = await run({ ...goDay(), isFairDayEnabled: () => flags.fair, isBodyV2Enabled: () => flags.v2 });
      expect(JSON.stringify(on.payloads)).toBe(JSON.stringify(off.payloads));
      expect(on.summary.skippedCounts).toEqual(off.summary.skippedCounts);
      expect(off.payloads[0]).not.toHaveProperty("call_kind");
    });

    it("sends the v2 go payload unchanged with fair off, and only adds call_kind go with both on", async () => {
      const v2Only = await run({ ...goDay(), isFairDayEnabled: () => false });
      const both = await run(goDay());
      expect(v2Only.payloads[0]).not.toHaveProperty("call_kind");
      expect(both.payloads[0]).toEqual({ ...v2Only.payloads[0], call_kind: "go" });
      expect(both.summary.skippedCounts).toEqual(v2Only.summary.skippedCounts);
      expect(String(both.payloads[0].title_id)).toMatch(/^d\d\d$/);
      expect(both.payloads[0].reason).not.toMatch(FAIR_MARKER);
      expect(both.payloads[0]).not.toHaveProperty("fair_parts");
      expect(parseDailyCallPayload(both.payloads[0]).call_kind).toBe("go");
    });

    it("does not touch the legacy ranking path", async () => {
      const mocked = deps(undefined, {
        usesSharedRanking: () => false,
        buildCandidates: jest.fn(async () => ({ candidates: [], hadForecasts: true, noInWindowRowCount: 0 })),
      });
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts.no_go_window).toBe(1);
      expect(mocked.loadRecentCalls).not.toHaveBeenCalled();
    });
  });

  describe("which beach", () => {
    it("stays silent when only a nearby beach that is not saved is fair", async () => {
      const mocked = deps(scoutDay([scoutWindow(scrippsId)]));
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary).toMatchObject({ silent: 1, skippedCounts: expect.objectContaining({ no_go_window: 1 }) });
      expect(mocked.loadRecentCalls).not.toHaveBeenCalled();
    });

    it("sends for a favorite when home has no fair window, and prefers home over a higher favorite", async () => {
      const onlyFavorite = await run(deps(scoutDay([scoutWindow(ospreyId)])));
      expect(onlyFavorite.payloads[0]?.beach_id).toBe(ospreyId);
      // The day pick is a nearby beach that is not saved: home's best window comes before a higher favorite.
      const both = await run(deps(scoutDay([
        scoutWindow(scrippsId, { conditionScore: 75 }),
        scoutWindow(ospreyId, { conditionScore: 68 }), scoutWindow(blacksId, { conditionScore: 58 }),
      ], [], `window-${scrippsId}`)));
      expect(both.payloads[0]?.beach_id).toBe(blacksId);
    });

    it("names the day pick when it is a fair window at a favorite, even when home is fair too", async () => {
      const mocked = deps(scoutDay([
        scoutWindow(blacksId, { conditionScore: 66 }), scoutWindow(ospreyId, { conditionScore: 58, isBeachDayBest: false }),
      ], [], `window-${ospreyId}`));
      const { payloads } = await run(mocked);
      expect(payloads[0]?.beach_id).toBe(ospreyId);
      expect(jest.mocked(mocked.loadBeachDay!).mock.calls.map(([args]) => args.beach.id)).toEqual([ospreyId]);
    });

    it("stays silent, with fair_go_window_open, when a go window is still open at any pool beach", async () => {
      const mocked = deps(scoutDay([
        scoutWindow(ospreyId, { conditionScore: 92 }),
        scoutWindow(scrippsId, { conditionScore: 78, personalVerdict: "go", personalLabel: "GOOD" }),
      ], [], `window-${ospreyId}`));
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary).toMatchObject({ silent: 1, skippedCounts: expect.objectContaining({ fair_go_window_open: 1, no_go_window: 1 }) });
      expect(mocked.loadRecentCalls).not.toHaveBeenCalled();
      expect(mocked.loadBeachDay).not.toHaveBeenCalled();
    });

    it("reads a go window's end as selectDayCall does when its display pair is not valid", async () => {
      // The display end is before the display start, so the raw end (still open) is the window's end.
      const mocked = deps(scoutDay([
        scoutWindow(ospreyId),
        scoutWindow(scrippsId, {
          id: "raw-go", personalVerdict: "go", personalLabel: "GOOD", conditionScore: 80,
          displayWindowStart: END, displayWindowEnd: START,
        }),
      ], [], `window-${ospreyId}`));
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts.fair_go_window_open).toBe(1);
    });

    it("does not let a go window that is inside the close buffer block the fair push", async () => {
      const mocked = deps(scoutDay([
        scoutWindow(ospreyId),
        scoutWindow(scrippsId, {
          id: "early-go", personalVerdict: "go", personalLabel: "GOOD", conditionScore: 80,
          start: "2026-12-07T14:00:00.000Z", displayWindowStart: "2026-12-07T14:00:00.000Z",
          end: "2026-12-07T15:20:00.000Z", displayWindowEnd: "2026-12-07T15:20:00.000Z",
        }),
      ], [], `window-${ospreyId}`));
      const { payloads, summary } = await run(mocked);
      expect(payloads[0]?.beach_id).toBe(ospreyId);
      expect(summary.skippedCounts.fair_go_window_open).toBeUndefined();
    });

    it("skips a held beach and tries the next one", async () => {
      const mocked = deps(scoutDay([scoutWindow(blacksId), scoutWindow(ospreyId)]), {
        resolveHeldBeaches: jest.fn(async () => new Map([["daily-call-fair:0", "water_quality_hold" as const]])),
      });
      const { payloads, summary } = await run(mocked);
      expect(payloads[0]?.beach_id).toBe(ospreyId);
      expect(summary.skippedCounts).toMatchObject({ fair_held: 1, fair_sent: 1 });
      expect(jest.mocked(mocked.loadBeachDay!).mock.calls.map(([args]) => args.beach.id)).toEqual([ospreyId]);
    });

    it("stays silent when the only fair beach is held", async () => {
      const mocked = deps(undefined, {
        resolveHeldBeaches: jest.fn(async () => new Map([["daily-call-fair:0", "major_event_hold" as const]])),
      });
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts).toMatchObject({ fair_held: 1, no_go_window: 1 });
      expect(mocked.loadBeachDay).not.toHaveBeenCalled();
    });

    it("stays silent, as today, on a major-event hold day", async () => {
      const mocked = deps(scoutDay([scoutWindow(blacksId)], ["major_event_hold"]));
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts).toMatchObject({ no_clear_window: 1, no_go_window: 0 });
      expect(mocked.loadRecentCalls).not.toHaveBeenCalled();
    });

    it("skips a window that closes within 30 minutes", async () => {
      const { payloads } = await run(deps(), new Date(Date.parse(END) - 29 * 60_000));
      expect(payloads).toEqual([]);
    });
  });

  describe("which windows are fair", () => {
    it("sends a fair push for a 92 maybe/FAIR window at a favorite when no go window is open", async () => {
      // Replaces the old "70+ stays silent" case: fair is the label Week Scout prints, not a score band.
      fallbackScore = 92;
      const { payloads, summary } = await run(deps(scoutDay([scoutWindow(ospreyId, { conditionScore: 92 })])));
      expect(summary.skippedCounts.fair_sent).toBe(1);
      expect(payloads[0]).toMatchObject({ beach_id: ospreyId, call_kind: "fair" });
    });

    it("sends a fair push, with fair words and a daily_fair title, when the cron row reads go at 92", async () => {
      fallbackScore = 92;
      const { payloads } = await run(deps(scoutDay([scoutWindow(ospreyId, { conditionScore: 92 })])));
      expect(payloads[0].session_decision).toMatchObject({ verdict: "go" });
      expect(payloads[0]).toMatchObject({ call_kind: "fair" });
      expect(String(payloads[0].title_id)).toMatch(/^f\d\d$/);
      expect(GO_TITLE_TEXT.some((text) => String(payloads[0].title).startsWith(text))).toBe(false);
      expect(payloads[0].reason).toMatch(FAIR_MARKER);
    });

    it.each([
      { label: "a RIDEABLE maybe", window: { conditionScore: 50, personalLabel: "RIDEABLE" as const } },
      { label: "a maybe with no label", window: { personalLabel: undefined } },
    ])("stays silent for $label without reading the forecast", async ({ window }) => {
      const mocked = deps(scoutDay([scoutWindow(blacksId, window)]));
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(mocked.loadRecentCalls).not.toHaveBeenCalled();
      expect(summary.skippedCounts.fair_below_floor).toBeUndefined();
    });

    it("counts fair_below_floor when Week Scout says fair but the cron rows score below 55", async () => {
      fallbackScore = 54;
      const { payloads, summary } = await run(deps());
      expect(payloads).toEqual([]);
      expect(summary).toMatchObject({ silent: 1, skippedCounts: expect.objectContaining({ fair_below_floor: 1, no_go_window: 1 }) });
    });

    it("stays silent when only the learner gate makes the row a Maybe", async () => {
      fallbackScore = 80;
      const mocked = deps(undefined, {
        fairRowFacts: jest.fn(({ score }) => ({
          ...shortSwellFacts({ score }), bandLabel: "Worth it" as const, characterLabel: "Worth it" as const, learnerLabel: "Maybe" as const,
        })),
      });
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts).toMatchObject({ fair_learner_gate: 1, no_go_window: 1 });
      expect(summary.skippedCounts.fair_below_floor).toBeUndefined();
    });

    it("sends a character-gated Maybe with the short-swell clause at 9 s", async () => {
      fallbackScore = 92;
      const mocked = deps(undefined, {
        fairRowFacts: jest.fn(({ score }) => {
          const base = shortSwellFacts({ score });
          return {
            ...base, bandLabel: "Worth it" as const, characterLabel: "Maybe" as const, learnerLabel: "Maybe" as const,
            facts: { ...base.facts!, components: { waveFit: 44, period: 12, wind: 25, tide: 9 }, characterGated: true },
          };
        }),
      });
      const { payloads } = await run(mocked);
      expect(payloads[0].fair_parts).toEqual(expect.arrayContaining([expect.stringMatching(/^r-short-/)]));
      expect(payloads[0].reason).toMatch(/9s/);
    });

    it("sends a character-gated Maybe with no clause when no fact holds", async () => {
      fallbackScore = 92;
      const mocked = deps(undefined, {
        loadBeachDay: jest.fn(async ({ beach }) => ({ forecasts: dayRows(beach.id, { wave_period: "12", swell_1_period: "12" }), tideSamples: null })),
        fairRowFacts: jest.fn(({ score }) => {
          const base = shortSwellFacts({ score });
          return {
            ...base, bandLabel: "Worth it" as const, characterLabel: "Maybe" as const, learnerLabel: "Maybe" as const,
            facts: { ...base.facts!, components: { waveFit: 44, period: 15, wind: 25, tide: 9 }, characterGated: true },
          };
        }),
      });
      const { payloads } = await run(mocked);
      expect(payloads[0].call_kind).toBe("fair");
      expect((payloads[0].fair_parts as string[]).some((part) => part.startsWith("r-"))).toBe(false);
    });

    it("never sends fair for a beach whose skill is above the surfer (a no)", async () => {
      verdict.mockImplementation(actualVerdict);
      const beginner = { ...profile, experienceLevel: "beginner" };
      const bigBlacks = poolBeach(blacksId, "Blacks", "home");
      bigBlacks.beach = { ...bigBlacks.beach, skill_level: "advanced" } as PoolBeach["beach"];
      const mocked = deps(undefined, {
        loadProfiles: jest.fn(async () => [beginner]),
        loadPool: jest.fn(async () => [bigBlacks]),
        fairRowFacts: undefined,
      });
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts.fair_below_floor).toBe(1);
    });

    it("stays silent when the row nearest the peak is a no, and counts fair_peak_no", async () => {
      rowScores = { [`${blacksId}-23`]: 20 };
      const { payloads, summary } = await run(deps());
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts).toMatchObject({ fair_peak_no: 1, no_go_window: 1 });
      expect(summary.skippedCounts.fair_below_floor).toBeUndefined();
    });

    it("counts fair_no_rows when the beach has no forecast rows", async () => {
      const { payloads, summary } = await run(deps(undefined, { loadBeachDay: jest.fn(async () => ({ forecasts: [], tideSamples: null })) }));
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts).toMatchObject({ fair_no_rows: 1, no_go_window: 1 });
      expect(summary.skippedCounts.fair_below_floor).toBeUndefined();
    });

    it("takes the row nearest the peak as the source when it is fair or better", async () => {
      // The 4 PM row scores higher, but the 3 PM row is nearest the peak: the reason describes it.
      rowScores = { [`${blacksId}-23`]: 60, [`${blacksId}-24`]: 90 };
      const mocked = deps();
      const { payloads } = await run(mocked);
      expect(jest.mocked(mocked.fairRowFacts!).mock.calls[0][0]).toMatchObject({ forecast: { id: `${blacksId}-23` }, score: 60 });
      expect(payloads[0]).toMatchObject({ call_kind: "fair" });
    });

    it("takes the best serving row as the source when the peak row is under the floor", async () => {
      rowScores = { [`${blacksId}-23`]: 50, [`${blacksId}-24`]: 90 };
      const mocked = deps();
      await run(mocked);
      expect(jest.mocked(mocked.fairRowFacts!).mock.calls[0][0]).toMatchObject({ forecast: { id: `${blacksId}-24` }, score: 90 });
    });
  });

  describe("weekly limit", () => {
    it("stays silent after three fair pushes in the last 7 days, before any forecast read", async () => {
      const mocked = deps(undefined, {
        loadRecentCalls: jest.fn(async () => history([
          { hoursAgo: 24, callKind: "fair", titleId: "f01" },
          { hoursAgo: 48, callKind: "fair", titleId: "f02" },
          { hoursAgo: 167, callKind: "fair", titleId: "f03" },
        ])),
      });
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts).toMatchObject({ fair_weekly_limit: 1, no_go_window: 1 });
      expect(mocked.loadBeachDay).not.toHaveBeenCalled();
      expect(mocked.resolveHeldBeaches).not.toHaveBeenCalled();
    });

    it("sends again once the oldest of the three is more than 7 days old", async () => {
      const mocked = deps(undefined, {
        loadRecentCalls: jest.fn(async () => history([
          { hoursAgo: 24, callKind: "fair", titleId: "f01" },
          { hoursAgo: 48, callKind: "fair", titleId: "f02" },
          { hoursAgo: 169, callKind: "fair", titleId: "f03" },
        ])),
      });
      expect((await run(mocked)).summary.skippedCounts.fair_sent).toBe(1);
    });

    it("does not count go pushes", async () => {
      const mocked = deps(undefined, {
        loadRecentCalls: jest.fn(async () => history([
          ...[1, 2, 3, 4, 5].map((day) => ({ hoursAgo: day * 24, callKind: "go" as const, titleId: "d29" })),
          { hoursAgo: 30, callKind: "fair", titleId: "f01" },
          { hoursAgo: 60, callKind: "fair", titleId: "f02" },
        ])),
      });
      expect((await run(mocked)).summary.skippedCounts.fair_sent).toBe(1);
    });
  });

  describe("titles", () => {
    it("reuses the least recently sent fitting title when every fitting title is spent", async () => {
      // Fitting on this Monday home window: the four generic titles, Okay at home and Beats the desk.
      const mocked = deps(undefined, {
        loadRecentCalls: jest.fn(async () => history([
          { hoursAgo: 200, callKind: "fair", titleId: "f06" },
          { hoursAgo: 300, callKind: "fair", titleId: "f10" },
          { hoursAgo: 400, callKind: "fair", titleId: "f01" },
          { hoursAgo: 500, callKind: "fair", titleId: "f02" },
          { hoursAgo: 600, callKind: "fair", titleId: "f04" },
          { hoursAgo: 700, callKind: "fair", titleId: "f03" },
        ])),
      });
      const { payloads } = await run(mocked);
      expect(payloads[0]).toMatchObject({ title_id: "f03", title: "Fun, not epic. Blacks 1 to 5:03 PM" });
      expect(payloads[0].reason).not.toMatch(/fun|not epic/i);
    });

    it("uses the verdict-first body when the title falls back to the short form", async () => {
      const longName = poolBeach(blacksId, "Sunset Cliffs North Garbage Beach", "home");
      const mocked = deps(undefined, { loadPool: jest.fn(async () => [longName]) });
      const { payloads } = await run(mocked);
      expect(payloads[0].title_id).toBe("fallback");
      expect([...String(payloads[0].title)].length).toBeLessThanOrEqual(40);
      expect((payloads[0].fair_parts as string[])[0]).toBe("s-verdict");
      expect(payloads[0].reason).toMatch(new RegExp(`^(${Object.values(FAIR_VERDICTS).map((text) => text.replace(/[.,]/g, "\\$&")).join("|")})`));
    });

    it("rotates the body parts with the surfer's fair history", async () => {
      const verdicts = Object.keys(FAIR_VERDICTS).filter((id) => id !== "v-average");
      const mocked = deps(undefined, {
        loadRecentCalls: jest.fn(async () => history([{ hoursAgo: 200, callKind: "fair", titleId: "f01", fairParts: ["s-reason", "s-size", ...verdicts] }])),
      });
      const { payloads } = await run(mocked);
      expect(payloads[0].fair_parts).toEqual(expect.arrayContaining(["s-verdict", "v-average"]));
      expect(payloads[0].reason).toMatch(/^Average day\. Average is fine\./);
    });
  });

  describe("body failures", () => {
    it("sends nothing, and never the go template, when the writer returns null", async () => {
      const { payloads, summary } = await run(deps(undefined, { writeFairBody: jest.fn(() => null) }));
      expect(payloads).toEqual([]);
      expect(summary).toMatchObject({ sent: 0, silent: 1, errors: 0 });
      expect(summary.skippedCounts).toMatchObject({ fair_no_body: 1, no_go_window: 1 });
    });

    it("sends nothing when the writer throws, and counts it", async () => {
      const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        const { payloads, summary } = await run(deps(undefined, { writeFairBody: jest.fn(() => { throw new Error("writer bug"); }) }));
        expect(payloads).toEqual([]);
        expect(summary).toMatchObject({ errors: 0, skippedCounts: expect.objectContaining({ fair_no_body: 1 }) });
      } finally {
        warn.mockRestore();
      }
    });

    it("sends nothing when no tide sentence can be written", async () => {
      const mocked = deps(undefined, {
        loadStationTideTurns: jest.fn(async () => null),
        loadBeachDay: jest.fn(async ({ beach }) => ({
          forecasts: dayRows(beach.id).map((row, index) => ({ ...row, tide_status: index % 2 ? "Falling" : "Rising" })),
          tideSamples: null,
        })),
      });
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts.fair_no_body).toBe(1);
    });

    it("never sends a go title on a fair push", async () => {
      const mocked = deps(undefined, {
        selectTitle: jest.fn(() => ({ id: "d29", title: "One good window. Blacks 1 to 5:03 PM", body: "go words", fallback: false })),
      });
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts.fair_no_body).toBe(1);
    });

    it("still counts an enqueue failure as an error", async () => {
      const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const enqueueFails = await run(deps(undefined, { enqueue: jest.fn(async () => { throw new Error("queue down"); }) }));
        expect(enqueueFails.summary).toMatchObject({ sent: 0, errors: 1 });
        expect(enqueueFails.summary.skippedCounts.fair_no_body).toBeUndefined();
        expect(enqueueFails.summary.skippedCounts.fair_failed).toBeUndefined();
      } finally {
        error.mockRestore();
      }
    });

    it.each([
      { read: "history", override: { loadRecentCalls: jest.fn(async () => { throw new Error("db down"); }) } },
      { read: "holds", override: { resolveHeldBeaches: jest.fn(async () => { throw new Error("db down"); }) } },
      { read: "forecast", override: { loadBeachDay: jest.fn(async () => { throw new Error("db down"); }) } },
    ])("keeps today's silent day, not an error, when the $read read fails", async ({ override }) => {
      const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        const { payloads, summary } = await run(deps(undefined, override as Deps));
        expect(payloads).toEqual([]);
        expect(summary).toMatchObject({ sent: 0, silent: 1, errors: 0 });
        expect(summary.skippedCounts).toMatchObject({ fair_failed: 1, no_go_window: 1 });
      } finally {
        warn.mockRestore();
      }
    });

    it("moves on to the next window when one window's forecast read fails", async () => {
      const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        const mocked = deps(scoutDay([scoutWindow(blacksId), scoutWindow(ospreyId)]), {
          loadBeachDay: jest.fn(async ({ beach }) => {
            if (beach.id === blacksId) throw new Error("db down");
            return { forecasts: dayRows(beach.id), tideSamples: null };
          }),
        });
        const { payloads, summary } = await run(mocked);
        expect(payloads[0]?.beach_id).toBe(ospreyId);
        expect(summary).toMatchObject({ errors: 0, skippedCounts: expect.objectContaining({ fair_failed: 1, fair_sent: 1 }) });
      } finally {
        warn.mockRestore();
      }
    });

    it("moves on to the next window when the first has no fair body (no tide)", async () => {
      const mocked = deps(scoutDay([scoutWindow(blacksId), scoutWindow(ospreyId)]), {
        loadStationTideTurns: jest.fn(async ({ beachId }) => beachId === blacksId ? null : [
          { at: "2026-12-07T19:30:00.000Z", type: "low" as const },
          { at: "2026-12-08T03:21:00.000Z", type: "high" as const },
        ]),
        loadBeachDay: jest.fn(async ({ beach }) => ({
          forecasts: beach.id === blacksId
            ? dayRows(beach.id).map((row, index) => ({ ...row, tide_status: index % 2 ? "Falling" : "Rising" }))
            : dayRows(beach.id),
          tideSamples: null,
        })),
      });
      const { payloads, summary } = await run(mocked);
      expect(payloads[0]?.beach_id).toBe(ospreyId);
      expect(summary.skippedCounts).toMatchObject({ fair_no_body: 1, fair_sent: 1 });
    });

    it("counts an enqueue duplicate as already sent, not as a fair send", async () => {
      const { summary } = await run(deps(undefined, { enqueue: jest.fn(async () => ({ enqueued: false as const, reason: "duplicate" as const })) }));
      expect(summary).toMatchObject({ sent: 0, skippedCounts: expect.objectContaining({ already_sent_today: 1 }) });
      expect(summary.skippedCounts.fair_sent).toBeUndefined();
    });
  });

  describe("hazards", () => {
    it("adds the hazard sentence and still sends", async () => {
      const { payloads } = await run(deps(undefined, { loadHazard: jest.fn(async () => "high_rip_current" as const) }));
      expect(payloads[0].reason).toMatch(/NWS beach hazards statement out for rip currents\.$/);
    });

    it("still sends, without the hazard sentence, when the hazard read fails", async () => {
      const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        const { payloads, summary } = await run(deps(undefined, { loadHazard: jest.fn(async () => { throw new Error("NWS down"); }) }));
        expect(summary.skippedCounts).toMatchObject({ fair_sent: 1, hazard_load_failed: 1 });
        expect(payloads[0].reason).not.toContain("NWS");
      } finally {
        warn.mockRestore();
      }
    });

    it("still sends after a hazard read that never answers runs out its budget", async () => {
      jest.useFakeTimers({ now });
      const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        const mocked = deps(undefined, { loadHazard: jest.fn(() => new Promise<never>(() => undefined)) });
        const running = runDailyCallCron({ now, supabase, deps: mocked });
        await jest.advanceTimersByTimeAsync(3_000);
        const summary = await running;
        expect(summary.skippedCounts).toMatchObject({ fair_sent: 1, hazard_load_failed: 1 });
      } finally {
        warn.mockRestore();
        jest.useRealTimers();
      }
    });
  });

  it("keeps refined drivers only within 15 minutes of an edge, reading fair rows as inside the window", async () => {
    refiner.mockImplementation((args) => {
      const inside = args.forecasts.filter((row) => args.verdictAt(row) === "go").length;
      expect(inside).toBeGreaterThan(0);
      return {
        start: START, end: END, minutes: 243,
        drivers: [
          { kind: "wind", edge: "end", at: "2026-12-08T00:55:00.000Z", approximate: false, label: "wind reaches 10mph" },
          { kind: "tide", edge: "start", at: "2026-12-07T20:00:00.000Z", approximate: false, label: "rising past 2ft" },
        ],
      };
    });
    const { payloads } = await run(deps());
    expect(payloads[0].drivers).toEqual([
      { kind: "wind", edge: "end", at: "2026-12-08T00:55:00.000Z", approximate: false, label: "wind reaches 10mph" },
    ]);
  });
});

describe("createDailyCallHistoryLoader", () => {
  function fakeSupabase(rows: Array<{ payload: unknown; created_at: string }>) {
    const calls: string[] = [];
    interface Query {
      select: (columns: string) => Query;
      eq: () => Query;
      gte: () => Promise<{ data: typeof rows; error: null }>;
    }
    const query: Query = {
      select: jest.fn((columns: string) => { calls.push(columns); return query; }),
      eq: jest.fn(() => query),
      gte: jest.fn(async () => ({ data: rows, error: null })),
    };
    return { client: { from: jest.fn(() => query) } as unknown as SupabaseClient<Database>, calls, query };
  }

  it("reads the payload history newest first, with the fair fields, and keeps no copy between reads", async () => {
    const { client, calls } = fakeSupabase([
      { payload: { title_id: "d29" }, created_at: "2026-12-01T15:00:00.000Z" },
      { payload: { title_id: "f02", call_kind: "fair", fair_parts: ["s-verdict", "v-fun", 3] }, created_at: "2026-12-05T15:00:00.000Z" },
      { payload: null, created_at: "2026-12-04T15:00:00.000Z" },
    ]);
    const load = createDailyCallHistoryLoader(client);
    const since = new Date("2026-11-07T15:00:00.000Z");
    const [first, second] = await Promise.all([load(userId, since), load(userId, since)]);
    expect(first).not.toBe(second);
    expect(second).toEqual(first);
    expect(calls).toEqual(["payload, created_at", "payload, created_at"]);
    expect(first).toEqual([
      { titleId: "f02", createdAt: "2026-12-05T15:00:00.000Z", callKind: "fair", fairParts: ["s-verdict", "v-fun"] },
      { titleId: "d29", createdAt: "2026-12-01T15:00:00.000Z", callKind: "go", fairParts: [] },
    ]);
  });
});
