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
  runDailyCallCron,
  selectBestOpenGoWindow,
  type DailyCallDeps,
  type DailyCallProfile,
  type DailyCallRankingDeps,
  type FairRowFacts,
} from "@/lib/cron/daily-call-runner";
import { buildCanonicalSessionDecision } from "@/lib/recommendations/canonical-decision";
import { getRecommendationLabel } from "@/lib/services/discovery/response-formatter";
import { selectTitle } from "@/lib/notifications/copy/select-title";
import { parseDailyCallPayload } from "@/lib/notifications/types/daily-call";
import type {
  CanonicalWeekScoutResponse,
  WeekScoutDayResponse,
  WeekScoutWindowResponse,
} from "@/lib/services/discovery/week-scout";
import type { Database } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

const verdict = jest.mocked(evaluateForecastVerdict);
const refiner = jest.mocked(refineWindow);

// Sunday 2026-12-06, 7 AM PST.
const now = new Date("2026-12-06T15:00:00.000Z");
const alertDate = "2026-12-06";
const userId = "10000000-0000-4000-8000-000000000001";
const shoresId = "20000000-0000-4000-8000-000000000001";
const ospreyId = "20000000-0000-4000-8000-000000000002";
const outsideId = "20000000-0000-4000-8000-000000000009";
const supabase = {} as SupabaseClient<Database>;

function poolBeach(id: string, name: string, relation: PoolBeach["relation"], lat = 32.86): PoolBeach {
  return {
    beach: {
      id, name, short_name: name, slug: name.toLowerCase(), timezone: "America/Los_Angeles",
      skill_level: "intermediate", break_type: "beach", lat, lon: -117.25,
      wind_offshore_deg: 90, wind_offshore_tol_deg: 45, aspect_deg: 270,
    } as PoolBeach["beach"],
    relation,
    distanceMiles: null,
  };
}

const home = poolBeach(shoresId, "La Jolla Shores", "home");
const favorite = poolBeach(ospreyId, "Osprey", "favorite", 33.2);

const profile: DailyCallProfile = {
  id: userId,
  homeBeachId: shoresId,
  timezone: "America/Los_Angeles",
  dailyCallTime: "07:00",
  notifPushEnabled: true,
  notifForecastAlerts: true,
  experienceLevel: "advanced",
  maxDriveMinutes: null,
  location: null,
  homeBeach: home.beach,
};

// The morning day pick, 6 to 8 AM PST, and the afternoon go window, 1 to 5 PM PST.
const MORNING_START = "2026-12-06T14:00:00.000Z";
const MORNING_END = "2026-12-06T16:00:00.000Z";
const START = "2026-12-06T21:00:00.000Z";
const END = "2026-12-07T01:00:00.000Z";

function forecastRow(beachId: string, hourUtc: number): EnhancedForecastEntity {
  const at = new Date(Date.UTC(2026, 11, 6, hourUtc)).toISOString();
  return {
    id: `${beachId}-${hourUtc}`,
    beach_id: beachId,
    forecast_at: at,
    forecast_date: alertDate,
    forecast_time: `${String((hourUtc + 16) % 24).padStart(2, "0")}:00:00`,
    wave_height: "4.5",
    wave_period: "13",
    swell_1_period: "13",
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
  };
}

/** Hourly rows from 6 AM to 6 PM PST. */
function dayRows(beachId: string): EnhancedForecastEntity[] {
  return Array.from({ length: 13 }, (_, index) => forecastRow(beachId, 14 + index));
}

function fairMorning(beachId = shoresId, overrides: Partial<WeekScoutWindowResponse> = {}): WeekScoutWindowResponse {
  return {
    id: `morning-${beachId}`,
    beachId,
    start: MORNING_START,
    end: MORNING_END,
    displayWindowStart: MORNING_START,
    displayWindowEnd: MORNING_END,
    peakTime: "2026-12-06T15:00:00.000Z",
    conditionScore: 62,
    rankingScore: 62,
    personalVerdict: "maybe",
    personalLabel: "FAIR",
    isBeachDayBest: false,
    safe: true,
    rideable: true,
    rankedSpots: [],
    ...overrides,
  } as WeekScoutWindowResponse;
}

function goAfternoon(beachId = shoresId, overrides: Partial<WeekScoutWindowResponse> = {}): WeekScoutWindowResponse {
  return fairMorning(beachId, {
    id: `afternoon-${beachId}`,
    start: START,
    end: END,
    displayWindowStart: START,
    displayWindowEnd: END,
    peakTime: "2026-12-06T23:00:00.000Z",
    conditionScore: 91,
    rankingScore: 91,
    personalVerdict: "go",
    personalLabel: "GOOD",
    isBeachDayBest: true,
    ...overrides,
  });
}

/** The day pick is the first window, as the session-time preference picks the morning. */
function scoutDay(windows: WeekScoutWindowResponse[], exclusionReasons: string[] = []): WeekScoutDayResponse {
  return {
    localDate: alertDate,
    windows,
    bestWindowId: windows[0]?.id ?? null,
    bestDayWindow: windows[0] ?? null,
    exclusionReasons,
  } as WeekScoutDayResponse;
}

function mockVerdicts(score: number): void {
  verdict.mockImplementation((args) => {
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

type Deps = Partial<DailyCallDeps & DailyCallRankingDeps>;

/** The fair path's inputs for a morning fair window: a short-swell weak part and a tide that rises through it. */
const fairMorningInputs: Deps = {
  fairRowFacts: jest.fn(({ score }: { score: number }): FairRowFacts => ({
    bandLabel: getRecommendationLabel(score),
    characterLabel: getRecommendationLabel(score),
    learnerLabel: getRecommendationLabel(score),
    facts: { components: { waveFit: 45, period: (9 / 13) * 18, wind: 25, tide: 9 }, appliedEffects: [], idealMinFt: 3, idealMaxFt: 8 },
  })),
  loadStationTideTurns: jest.fn(async () => [
    { at: "2026-12-06T12:00:00.000Z", type: "low" as const },
    { at: "2026-12-06T18:30:00.000Z", type: "high" as const },
  ]),
};

const silentMorningDay = (): WeekScoutDayResponse => scoutDay([fairMorning(), goAfternoon()]);

function deps(day: WeekScoutDayResponse = silentMorningDay(), overrides: Deps = {}): Deps {
  return {
    isEnabled: () => true,
    isUserAllowed: () => true,
    isBodyV2Enabled: () => true,
    isFairDayEnabled: () => true,
    isBestGoWindowEnabled: () => true,
    usesSharedRanking: () => true,
    loadProfiles: jest.fn(async () => [profile]),
    resolveTimezone: () => "America/Los_Angeles",
    getSunrise: () => null,
    loadPool: jest.fn(async () => [home, favorite]),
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
      { at: "2026-12-06T19:30:00.000Z", type: "low" as const },
      { at: "2026-12-07T03:21:00.000Z", type: "high" as const },
    ]),
    ...overrides,
  };
}

async function run(mocked: Deps, at = now) {
  const summary = await runDailyCallCron({ now: at, supabase, deps: mocked });
  const calls = jest.mocked(mocked.enqueue!).mock.calls;
  return { summary, payloads: calls.map(([args]) => args.payload as Record<string, unknown>) };
}

beforeEach(() => {
  mockVerdicts(82);
  refiner.mockImplementation(jest.requireActual("@/lib/alerts/window-refiner").refineWindow);
});

describe("best go window Daily Call", () => {
  describe("flag off", () => {
    it("stays silent, as today, when the day pick is fair and a go window is open later", async () => {
      const mocked = deps(undefined, { isBestGoWindowEnabled: () => false });
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary).toMatchObject({ sent: 0, silent: 1, errors: 0 });
      expect(summary.skippedCounts).toMatchObject({ no_go_window: 1, fair_go_window_open: 1 });
      expect(summary.skippedCounts).not.toHaveProperty("best_go_window_sent");
      expect(mocked.loadBeachDay).not.toHaveBeenCalled();
    });

    it("gives the same summary and sends with the flag off as with no switch at all", async () => {
      const off = await run(deps(undefined, { isBestGoWindowEnabled: () => false, isFairDayEnabled: () => false }));
      const { isBestGoWindowEnabled: _unused, ...withoutSwitch } = deps(undefined, { isFairDayEnabled: () => false });
      const unset = await run(withoutSwitch);
      expect(off.payloads).toEqual([]);
      expect(unset.payloads).toEqual([]);
      expect(off.summary.skippedCounts).toEqual(unset.summary.skippedCounts);
      expect(off.summary.skippedCounts.no_go_window).toBe(1);
    });

    it("reads the real env flag: unset is off", async () => {
      const saved = process.env.DAILY_CALL_BEST_GO_WINDOW_ENABLED;
      delete process.env.DAILY_CALL_BEST_GO_WINDOW_ENABLED;
      try {
        const { isBestGoWindowEnabled: _unused, ...withoutSwitch } = deps();
        const { payloads, summary } = await run(withoutSwitch);
        expect(payloads).toEqual([]);
        expect(summary.skippedCounts.no_go_window).toBe(1);
      } finally {
        if (saved !== undefined) process.env.DAILY_CALL_BEST_GO_WINDOW_ENABLED = saved;
      }
    });
  });

  describe("flag on", () => {
    it("names the open go window through the go path, with call_kind go, and counts it", async () => {
      const mocked = deps();
      const { payloads, summary } = await run(mocked);
      expect(summary).toMatchObject({ sent: 1, silent: 0, errors: 0 });
      expect(summary.skippedCounts).toMatchObject({ best_go_window_sent: 1, no_go_window: 0 });
      expect(summary.skippedCounts).not.toHaveProperty("fair_go_window_open");
      expect(summary.skippedCounts).not.toHaveProperty("fair_sent");
      expect(payloads[0]).toMatchObject({
        beach_id: shoresId, window_start: START, window_end: END, call_kind: "go", body_version: "v2",
      });
      expect(String(payloads[0].title_id)).toMatch(/^d\d\d$/);
      expect(String(payloads[0].title)).toContain("La Jolla Shores");
      expect(parseDailyCallPayload(payloads[0]).call_kind).toBe("go");
      expect(payloads[0].session_decision).toMatchObject({ verdict: "go" });
      expect(mocked.loadRecentCalls).not.toHaveBeenCalled();
    });

    it("sends no call_kind when the fair flag is off, as the go path does", async () => {
      const { payloads, summary } = await run(deps(undefined, { isFairDayEnabled: () => false }));
      expect(payloads[0]).toMatchObject({ beach_id: shoresId, window_start: START });
      expect(payloads[0]).not.toHaveProperty("call_kind");
      expect(summary.skippedCounts.best_go_window_sent).toBe(1);
    });

    it("sends the go pick unchanged, and does not count it, when the day pick is a go", async () => {
      const day = (): WeekScoutDayResponse => scoutDay([goAfternoon(), fairMorning()]);
      const on = await run(deps(day()));
      const off = await run(deps(day(), { isBestGoWindowEnabled: () => false }));
      expect(JSON.stringify(on.payloads)).toBe(JSON.stringify(off.payloads));
      expect(on.summary.skippedCounts).toEqual(off.summary.skippedCounts);
      expect(on.summary.skippedCounts).not.toHaveProperty("best_go_window_sent");
    });

    it("stays silent on a major-event hold day", async () => {
      const mocked = deps(scoutDay([fairMorning(), goAfternoon()], ["major_event_hold"]));
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts).toMatchObject({ no_clear_window: 1, no_go_window: 0 });
      expect(mocked.loadBeachDay).not.toHaveBeenCalled();
    });

    it("stays silent, with no fair push, when the go window is held", async () => {
      const mocked = deps(undefined, {
        resolveHeldBeaches: jest.fn(async () => new Map([["daily-call:0", "water_quality_hold" as const]])),
      });
      const { payloads, summary } = await run(mocked);
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts).toMatchObject({ no_clear_window: 1, held_water_quality_hold: 1 });
      expect(summary.skippedCounts).not.toHaveProperty("fair_sent");
    });

    it("keeps the cron-row gate: no go row in the window means no push", async () => {
      mockVerdicts(20);
      const { payloads, summary } = await run(deps());
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts).toMatchObject({ no_in_window_row: 1, no_go_window: 0 });
      expect(summary.skippedCounts).not.toHaveProperty("best_go_window_sent");
    });

    it.each([
      ["inside the close buffer", { end: "2026-12-06T15:20:00.000Z", displayWindowEnd: "2026-12-06T15:20:00.000Z" }],
      ["not safe", { safe: false }],
      ["not rideable", { rideable: false }],
      ["a maybe", { personalVerdict: "maybe" as const, personalLabel: "FAIR" as const }],
    ])("does not name a go window that is %s", async (_label, overrides) => {
      const { payloads, summary } = await run(deps(scoutDay([fairMorning(), goAfternoon(shoresId, overrides)]), {
        isFairDayEnabled: () => false,
      }));
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts.no_go_window).toBe(1);
    });

    it("keeps the fair push, with both flags on, when no go window is open", async () => {
      mockVerdicts(62);
      const fairOnly = scoutDay([fairMorning(shoresId, { isBeachDayBest: true })]);
      const { payloads, summary } = await run(deps(fairOnly, fairMorningInputs));
      expect(payloads[0]).toMatchObject({ beach_id: shoresId, call_kind: "fair" });
      expect(summary.skippedCounts).toMatchObject({ fair_sent: 1 });
      expect(summary.skippedCounts).not.toHaveProperty("best_go_window_sent");
    });

    it("lets the fair push run, with both flags on, when the only go window is inside the close buffer", async () => {
      mockVerdicts(62);
      const closing = goAfternoon(shoresId, { end: "2026-12-06T15:20:00.000Z", displayWindowEnd: "2026-12-06T15:20:00.000Z" });
      const { payloads, summary } = await run(deps(scoutDay([fairMorning(shoresId, { isBeachDayBest: true }), closing]), fairMorningInputs));
      expect(payloads[0]).toMatchObject({ beach_id: shoresId, call_kind: "fair", window_start: MORNING_START });
      expect(summary.skippedCounts).not.toHaveProperty("best_go_window_sent");
      expect(summary.skippedCounts).not.toHaveProperty("fair_go_window_open");
    });

    it("leaves the day to the fair path, as before, when the best go window fails a later check", async () => {
      mockVerdicts(20);
      const on = await run(deps());
      const off = await run(deps(undefined, { isBestGoWindowEnabled: () => false }));
      expect(on.payloads).toEqual([]);
      expect(on.summary.skippedCounts).toMatchObject({ no_in_window_row: 1, fair_go_window_open: 1 });
      // Today's run reaches the same fair check: an open go window keeps the fair push silent.
      expect(off.summary.skippedCounts.fair_go_window_open).toBe(1);
      expect(on.summary.skippedCounts).not.toHaveProperty("best_go_window_sent");
    });

    it("hands a held best go window to the fair path, which sees the same open go window", async () => {
      const mocked = deps(undefined, {
        resolveHeldBeaches: jest.fn(async () => new Map([["daily-call:0", "water_quality_hold" as const]])),
      });
      const { summary } = await run(mocked);
      expect(summary.skippedCounts).toMatchObject({ no_clear_window: 1, fair_go_window_open: 1 });
    });

    it("lists no alternative or home window that has already closed", async () => {
      const closedMorning = { start: "2026-12-06T12:00:00.000Z", end: "2026-12-06T14:00:00.000Z",
        displayWindowStart: "2026-12-06T12:00:00.000Z", displayWindowEnd: "2026-12-06T14:00:00.000Z" };
      const spot = (beachId: string) => ({ beachId, beachName: beachId, conditionScore: 90, rankingScore: 90,
        verdict: "worth_it", personalVerdict: "go", personalLabel: "GOOD", forecast: {} });
      // The best go window is at the favorite; the home break's and a nearby's day-best windows ended at 6 AM.
      const nearby = poolBeach(outsideId, "Scripps", "nearby");
      const day = scoutDay([
        fairMorning(ospreyId),
        goAfternoon(ospreyId, { rankedSpots: [spot(shoresId), spot(outsideId)] } as Partial<WeekScoutWindowResponse>),
        goAfternoon(shoresId, { id: "home-closed", rankingScore: 70, ...closedMorning }),
        goAfternoon(outsideId, { id: "nearby-closed", rankingScore: 70, ...closedMorning }),
      ]);
      const { payloads, summary } = await run(deps(day, { loadPool: jest.fn(async () => [home, favorite, nearby]) }));
      expect(summary.skippedCounts.best_go_window_sent).toBe(1);
      expect(payloads[0]).toMatchObject({ beach_id: ospreyId, window_start: START, comparison: null });
      expect(payloads[0]).not.toHaveProperty("options");
      // An open companion is still listed.
      const openDay = scoutDay([
        fairMorning(ospreyId),
        goAfternoon(ospreyId, { rankedSpots: [spot(outsideId)] } as Partial<WeekScoutWindowResponse>),
        goAfternoon(outsideId, { id: "nearby-open", rankingScore: 70 }),
      ]);
      const open = await run(deps(openDay, { loadPool: jest.fn(async () => [home, favorite, nearby]) }));
      expect(open.payloads[0].options).toEqual([expect.objectContaining({ beach_id: outsideId, window_start: START })]);
    });

    it("does not name a go window at a beach outside the pool", async () => {
      const { payloads, summary } = await run(deps(scoutDay([fairMorning(), goAfternoon(outsideId)]), {
        isFairDayEnabled: () => false,
      }));
      expect(payloads).toEqual([]);
      expect(summary.skippedCounts.no_go_window).toBe(1);
    });
  });

  describe("selectBestOpenGoWindow", () => {
    const pool = [home, favorite];

    it("ranks by ranking score, not condition score", () => {
      const day = scoutDay([
        fairMorning(),
        goAfternoon(shoresId, { id: "ten", conditionScore: 95, rankingScore: 80 }),
        goAfternoon(ospreyId, { id: "four", conditionScore: 85, rankingScore: 91 }),
      ]);
      expect(selectBestOpenGoWindow(day, pool, null, now)?.id).toBe("four");
    });

    it("breaks a ranking-score tie by the earlier start, then the id", () => {
      const later = goAfternoon(shoresId, { id: "b-late", rankingScore: 85 });
      const earlier = goAfternoon(shoresId, {
        id: "c-early", rankingScore: 85,
        start: "2026-12-06T18:00:00.000Z", displayWindowStart: "2026-12-06T18:00:00.000Z",
      });
      const sameStart = goAfternoon(shoresId, { id: "a-late", rankingScore: 85 });
      expect(selectBestOpenGoWindow(scoutDay([later, earlier, sameStart]), pool, null, now)?.id).toBe("c-early");
      expect(selectBestOpenGoWindow(scoutDay([later, sameStart]), pool, null, now)?.id).toBe("a-late");
    });

    it("prefers the nearer beach within Week Scout's score band when there is an anchor", () => {
      const day = scoutDay([
        goAfternoon(ospreyId, { id: "far", rankingScore: 86 }),
        goAfternoon(shoresId, { id: "near", rankingScore: 85 }),
      ]);
      expect(selectBestOpenGoWindow(day, pool, null, now)?.id).toBe("far");
      expect(selectBestOpenGoWindow(day, pool, { lat: 32.86, lon: -117.25 }, now)?.id).toBe("near");
    });

    it("skips a window with no finite ranking score", () => {
      const day = scoutDay([
        goAfternoon(shoresId, { id: "unranked", rankingScore: null as unknown as number, conditionScore: 99 }),
        goAfternoon(ospreyId, { id: "nan", rankingScore: Number.NaN }),
        goAfternoon(ospreyId, { id: "ranked", rankingScore: 60 }),
      ]);
      expect(selectBestOpenGoWindow(day, pool, null, now)?.id).toBe("ranked");
    });

    it("returns null when no go window is open", () => {
      expect(selectBestOpenGoWindow(scoutDay([fairMorning()]), pool, null, now)).toBeNull();
      expect(selectBestOpenGoWindow(scoutDay([goAfternoon()]), pool, null, new Date(Date.parse(END) - 10 * 60_000))).toBeNull();
    });
  });
});

describe("choppy wind (Steven, 2026-12-31)", () => {
  // 19 mph from the SSE is side-shore at a west-facing beach.
  const choppy = { windSpeed: "19 mph", windDirection: "SSE" } as WeekScoutWindowResponse["forecast"];
  const calm = { windSpeed: "3 mph", windDirection: "E" } as WeekScoutWindowResponse["forecast"];
  const rowsWithWind = (windByBeach: Record<string, string>) => jest.fn(async ({ beach }: { beach: { id: string } }) => ({
    forecasts: dayRows(beach.id).map((row) => ({
      ...row, wind_speed: windByBeach[beach.id] ?? "3 mph", wind_direction: "SSE", wind_direction_deg: 158,
    })),
    tideSamples: null,
  }));

  it("stays silent, and says why in the summary, when the only go beach is choppy", async () => {
    const { payloads, summary } = await run(deps(scoutDay([goAfternoon(shoresId, { forecast: choppy })])));
    expect(payloads).toEqual([]);
    expect(summary).toMatchObject({ sent: 0, silent: 1, errors: 0 });
    expect(summary.skippedCounts).toMatchObject({ choppy_wind: 1, no_go_window: 0 });
  });

  it("names the cleaner go beach instead, with the best-go-window flag off", async () => {
    const { payloads } = await run(deps(scoutDay([
      goAfternoon(shoresId, { forecast: choppy }),
      goAfternoon(ospreyId, { forecast: calm, conditionScore: 75, rankingScore: 75 }),
    ]), { isBestGoWindowEnabled: () => false, loadBeachDay: rowsWithWind({ [shoresId]: "19 mph" }) as Deps["loadBeachDay"] }));
    expect(payloads).toHaveLength(1);
    expect(payloads[0]).toMatchObject({ beach_id: ospreyId });
    expect(payloads[0]).not.toHaveProperty("options");
  });

  it("sends no fair push for a choppy beach", async () => {
    mockVerdicts(62);
    const { payloads, summary } = await run(deps(scoutDay([fairMorning(shoresId, { forecast: choppy })]), fairMorningInputs));
    expect(payloads).toEqual([]);
    expect(summary).toMatchObject({ sent: 0, silent: 1, errors: 0 });
  });

  it("stays silent when the stored rows are choppy and Week Scout's window is not", async () => {
    const { payloads, summary } = await run(deps(scoutDay([goAfternoon(shoresId, { forecast: calm })]), {
      loadBeachDay: rowsWithWind({ [shoresId]: "19 mph" }) as Deps["loadBeachDay"],
    }));
    expect(payloads).toEqual([]);
    expect(summary).toMatchObject({ sent: 0, silent: 1, errors: 0 });
  });
});
