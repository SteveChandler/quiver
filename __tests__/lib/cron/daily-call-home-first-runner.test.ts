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

import { expectConsoleWarnings } from "@/__tests__/setup/test-utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PoolBeach } from "@/lib/alerts/user-pool";
import { evaluateForecastVerdict } from "@/lib/alerts/canonical-forecast-verdict";
import { refineWindow } from "@/lib/alerts/window-refiner";
import {
  runDailyCallCron,
  type DailyCallDeps,
  type DailyCallProfile,
  type DailyCallRankingDeps,
} from "@/lib/cron/daily-call-runner";
import { buildCanonicalSessionDecision } from "@/lib/recommendations/canonical-decision";
import { getRecommendationLabel } from "@/lib/services/discovery/response-formatter";
import { selectTitle } from "@/lib/notifications/copy/select-title";
import { NOTIFICATION_REGISTRY } from "@/lib/notifications/registry";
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

function mockVerdicts(scoreFor: (beachId: string) => number): void {
  verdict.mockImplementation((args) => {
    const score = scoreFor(args.beach.id);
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

const spot = (beachId: string) => ({ beachId, beachName: beachId, conditionScore: 90, rankingScore: 90,
  verdict: "worth_it", personalVerdict: "go", personalLabel: "GOOD", forecast: {} });

/** Osprey, the favorite, is the day pick; the home break is also a go. */
const bothGood = (home: Partial<WeekScoutWindowResponse> = {}): WeekScoutDayResponse => scoutDay([
  goAfternoon(ospreyId, { rankingScore: 95, rankedSpots: [spot(shoresId)] } as Partial<WeekScoutWindowResponse>),
  goAfternoon(shoresId, { rankingScore: 85, rankedSpots: [spot(ospreyId)], ...home } as Partial<WeekScoutWindowResponse>),
]);

/** Only Osprey is a go; the home break's best is a no. */
const homeNotGood = (): WeekScoutDayResponse => bothGood({ personalVerdict: "no", personalLabel: "MEH" });

/** The day's rows with per-beach overrides. */
function rowsFor(overrides: Record<string, Partial<EnhancedForecastEntity>>): Deps["loadBeachDay"] {
  return jest.fn(async ({ beach }) => ({
    forecasts: dayRows(beach.id).map((row) => ({ ...row, ...overrides[beach.id] })), tideSamples: null,
  }));
}

function pushOf(payload: Record<string, unknown>): { title: string; body: string } {
  const push = NOTIFICATION_REGISTRY.daily_call.buildPushPayload(parseDailyCallPayload(payload));
  return { title: push.title, body: push.body };
}

function deps(day: WeekScoutDayResponse = bothGood(), overrides: Deps = {}): Deps {
  return {
    isEnabled: () => true,
    isUserAllowed: () => true,
    isBodyV2Enabled: () => true,
    isFairDayEnabled: () => true,
    isHomeFirstEnabled: () => true,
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
  mockVerdicts(() => 82);
  refiner.mockImplementation(jest.requireActual("@/lib/alerts/window-refiner").refineWindow);
});

describe("home-first Daily Call", () => {
  describe("switch off", () => {
    it.each([
      ["the switch is off", { isHomeFirstEnabled: () => false }],
      ["the v2 body is off", { isBodyV2Enabled: () => false }],
    ])("sends the higher-rated beach, unmarked, when %s", async (_label, overrides) => {
      const { payloads, summary } = await run(deps(undefined, overrides));
      expect(payloads[0].beach_id).toBe(ospreyId);
      expect(payloads[0]).not.toHaveProperty("home_first");
      expect(summary.skippedCounts).not.toHaveProperty("home_led_sent");
    });

    it("reads the real env flag: unset is off", async () => {
      const saved = process.env.DAILY_CALL_HOME_FIRST_ENABLED;
      delete process.env.DAILY_CALL_HOME_FIRST_ENABLED;
      try {
        const { isHomeFirstEnabled: _unused, ...withoutSwitch } = deps();
        expect((await run(withoutSwitch)).payloads[0].beach_id).toBe(ospreyId);
      } finally {
        if (saved !== undefined) process.env.DAILY_CALL_HOME_FIRST_ENABLED = saved;
      }
    });
  });

  describe("home is good", () => {
    it("leads with home under a plain title, and names the higher-rated beach second with its reason", async () => {
      const mocked = deps(undefined, { loadBeachDay: rowsFor({ [ospreyId]: { wave_period: "17", swell_1_period: "17" } }) });
      const { payloads, summary } = await run(mocked);
      expect(payloads).toHaveLength(1);
      expect(payloads[0]).toMatchObject({
        beach_id: shoresId, window_start: START, window_end: END, home_first: "home_led", title_id: "home_first",
      });
      expect(payloads[0].options).toEqual([expect.objectContaining({ beach_id: ospreyId, reason: "with longer 17s swell" })]);
      const push = pushOf(payloads[0]);
      expect(push.title).toBe("La Jolla Shores 1 to 5 PM");
      expect(push.body).toMatch(/^Shoulder high, 4–5 ft at 13s, /);
      expect(push.body).toMatch(/ Also good: Osprey 1–5 PM \(4–5 ft\), with longer 17s swell\.$/);
      expect(summary.skippedCounts).toMatchObject({ home_led_sent: 1 });
      expect(mocked.selectTitle).not.toHaveBeenCalled();
    });

    it("gives no reason when size, period and wind are all close", async () => {
      const { payloads } = await run(deps());
      expect(payloads[0]).toMatchObject({ beach_id: shoresId });
      expect((payloads[0].options as object[])[0]).not.toHaveProperty("reason");
      expect(pushOf(payloads[0]).body).toMatch(/Also good: Osprey 1–5 PM \(4–5 ft\)\.$/);
    });

    it("sends the same push as today when home is already the pick", async () => {
      const day = (): WeekScoutDayResponse => scoutDay([goAfternoon(shoresId), goAfternoon(ospreyId, { rankingScore: 60 })]);
      const on = await run(deps(day()));
      const off = await run(deps(day(), { isHomeFirstEnabled: () => false }));
      expect(on.payloads[0].beach_id).toBe(shoresId);
      expect(JSON.stringify(on.payloads)).toBe(JSON.stringify(off.payloads));
      expect(on.summary.skippedCounts).toEqual(off.summary.skippedCounts);
    });

    it("leads with home, and does not name the pick, when the pick fails its own checks", async () => {
      const { payloads } = await run(deps(undefined, {
        loadBeachDay: jest.fn(async ({ beach }) => ({ forecasts: beach.id === ospreyId ? [] : dayRows(beach.id), tideSamples: null })),
      }));
      expect(payloads[0].beach_id).toBe(shoresId);
      expect(payloads[0]).not.toHaveProperty("options");
    });
  });

  it("leads with home, and records the fault, when the read of the higher-rated beach fails", async () => {
    // Home lists no other beach here, so only the higher-rated beach's own check reads the failing beach.
    const { payloads, summary } = await run(deps(bothGood({ rankedSpots: [] }), {
      loadBeachDay: jest.fn(async ({ beach }) => {
        if (beach.id === ospreyId) throw new Error("read failed");
        return { forecasts: dayRows(beach.id), tideSamples: null };
      }),
    }));
    expect(payloads[0]).toMatchObject({ beach_id: shoresId, home_first: "home_led" });
    expect(payloads[0]).not.toHaveProperty("options");
    expect(summary).toMatchObject({ sent: 1, errors: 0 });
    expect(summary.skippedCounts).toMatchObject({ home_led_sent: 1, home_first_ranked_read_failed: 1 });
    expectConsoleWarnings([/Higher-rated beach read failed/]);
  });

  describe("home cannot lead: the push is the same as with the switch off", () => {
    async function compareWithOff(make: () => Deps): Promise<{ same: boolean; counts: Record<string, number> }> {
      const on = await run(make());
      const off = await run({ ...make(), isHomeFirstEnabled: () => false });
      const same = off.payloads[0]?.beach_id === ospreyId && on.summary.errors === 0
        && JSON.stringify(on.payloads) === JSON.stringify(off.payloads);
      return { same, counts: on.summary.skippedCounts };
    }

    it.each([
      ["a maybe", { personalVerdict: "maybe" as const, personalLabel: "FAIR" as const }],
      ["not safe", { safe: false }],
      ["not rideable", { rideable: false }],
      ["inside the close buffer", { end: "2026-12-06T15:20:00.000Z", displayWindowEnd: "2026-12-06T15:20:00.000Z",
        start: "2026-12-06T13:00:00.000Z", displayWindowStart: "2026-12-06T13:00:00.000Z" }],
    ])("home's window is %s", async (_label, home) => {
      expect((await compareWithOff(() => deps(bothGood(home)))).same).toBe(true);
    });

    it("home is held", async () => {
      const { same, counts } = await compareWithOff(() => deps(undefined, {
        resolveHeldBeaches: jest.fn(async ({ candidates }) => new Map(candidates
          .filter(({ beachId }: { beachId: string }) => beachId === shoresId)
          .map(({ candidateId }: { candidateId: string }) => [candidateId, "water_quality_hold" as const]))),
      }));
      expect(same).toBe(true);
      expect(counts.home_first_skipped_no_clear_window).toBe(1);
    });

    it("home's rows disagree with the ranking", async () => {
      mockVerdicts((beachId) => beachId === shoresId ? 20 : 82);
      const { same, counts } = await compareWithOff(() => deps());
      expect(same).toBe(true);
      expect(counts.home_first_skipped_no_in_window_row).toBe(1);
      expect(counts.no_in_window_row).toBe(0);
    });

    it("home has no wind reading", async () => {
      const { same, counts } = await compareWithOff(() => deps(undefined, {
        loadBeachDay: rowsFor({ [shoresId]: { wind_speed: null as unknown as string } }),
      }));
      expect(same).toBe(true);
      expect(Object.keys(counts).some((key) => key.startsWith("home_first_skipped_"))).toBe(true);
    });

    it("the surfer is away from home", async () => {
      const away = { ...profile, location: { lat: 21.3, lon: -157.8, captured_at: now.toISOString() } } as DailyCallProfile;
      expect((await compareWithOff(() => deps(undefined, { loadProfiles: jest.fn(async () => [away]) }))).same).toBe(true);
    });

    it("there is no home break", async () => {
      const none = { ...profile, homeBeachId: null, homeBeach: null } as DailyCallProfile;
      expect((await compareWithOff(() => deps(undefined, { loadProfiles: jest.fn(async () => [none]) }))).same).toBe(true);
    });

    it("sends nothing new on a day whose pick is not a go", async () => {
      const day = (): WeekScoutDayResponse => scoutDay([fairMorning(), goAfternoon()]);
      const on = await run(deps(day()));
      const off = await run(deps(day(), { isHomeFirstEnabled: () => false }));
      expect(on.payloads).toEqual([]);
      expect(on.summary.skippedCounts).toEqual(off.summary.skippedCounts);
    });
  });

  it("a fault in the home read alone does not cost the push", async () => {
    // The home comparison is left out here, so only the home-first read touches the failing beach.
    const day = bothGood({ isBeachDayBest: false });
    const { payloads, summary } = await run(deps(day, {
      loadBeachDay: jest.fn(async ({ beach }) => {
        if (beach.id === shoresId) throw new Error("read failed");
        return { forecasts: dayRows(beach.id), tideSamples: null };
      }),
    }));
    expect(payloads[0].beach_id).toBe(ospreyId);
    expect(summary).toMatchObject({ sent: 1, errors: 0 });
    expect(summary.skippedCounts.home_first_skipped_failed).toBe(1);
    expectConsoleWarnings([/Home-first read failed/]);
  });

  describe("home is small", () => {
    const small = { [shoresId]: { wave_height: "2.4" } };

    it("opens with home's size, then the beach that is good", async () => {
      const { payloads, summary } = await run(deps(homeNotGood(), { loadBeachDay: rowsFor(small) }));
      expect(payloads[0]).toMatchObject({ beach_id: ospreyId, home_first: "home_small" });
      expect(pushOf(payloads[0]).body).toMatch(/^La Jolla Shores is small today, 2–3 ft\. Osprey is shoulder high, 4–5 ft at 13s, /);
      expect(pushOf(payloads[0]).body).not.toContain("Bigger than");
      expect(summary.skippedCounts).toMatchObject({ home_small_sent: 1 });
    });

    it.each([
      ["home is not small", { [shoresId]: { wave_height: "4.5" } }],
      ["the other beach is not a foot bigger", { [shoresId]: { wave_height: "2.4" }, [ospreyId]: { wave_height: "3" } }],
      ["a home row has no size", { [shoresId]: { wave_height: null as unknown as string } }],
    ])("does not call home small when %s", async (_label, rows) => {
      const { payloads } = await run(deps(homeNotGood(), { loadBeachDay: rowsFor(rows) }));
      expect(payloads[0].beach_id).toBe(ospreyId);
      expect(payloads[0]).not.toHaveProperty("home_first");
      expect(payloads[0].reason).not.toContain("today, ");
    });

    it("is not marked or counted when the sentence does not fit the push", async () => {
      const longName = { ...profile, homeBeach: { ...profile.homeBeach!, name: "P".repeat(220), short_name: null } } as DailyCallProfile;
      const { payloads, summary } = await run(deps(homeNotGood(), {
        loadBeachDay: rowsFor(small), loadProfiles: jest.fn(async () => [longName]),
      }));
      expect(payloads[0]).toMatchObject({ beach_id: ospreyId });
      expect(payloads[0]).not.toHaveProperty("home_first");
      expect(payloads[0].reason).toMatch(/^Shoulder high, /);
      expect(summary.skippedCounts).not.toHaveProperty("home_small_sent");
    });

    it("does not name a home break the app withholds", async () => {
      const { payloads } = await run(deps(homeNotGood(), {
        loadBeachDay: rowsFor(small),
        resolveHeldBeaches: jest.fn(async ({ candidates }) => new Map(candidates
          .filter(({ beachId }: { beachId: string }) => beachId === shoresId)
          .map(({ candidateId }: { candidateId: string }) => [candidateId, "water_quality_hold" as const]))),
      }));
      expect(payloads[0]).not.toHaveProperty("home_first");
      expect(payloads[0].reason).not.toContain("La Jolla Shores");
    });
  });
});
