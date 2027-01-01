/** @jest-environment node */
import { bulkForecastHandler } from "@/app/api/forecasts/bulk/route";
import { bulkRecommendationLabel, bulkSessionDecision, fetchBulkDecisionContext, type BulkDecisionContext } from "@/lib/services/forecast/bulk-decision-context";
import { buildCanonicalDecisionFromSurfDiscovery } from "@/lib/recommendations/canonical-decision/discovery-adapter";
import { recommendationLabelForVerdict } from "@/lib/recommendations/canonical-decision/engine";
import { resolveRecommendationLabel } from "@/lib/services/discovery/recommendation-label";
import { matchSlotKey } from "@/lib/services/discovery/similarity-layer";
import {
  forecastRowIntervalEnd,
  isDaylightInterval,
} from "@/lib/services/discovery/daylight-eligibility";
import { resolveWaterQualityHolds } from "@/lib/recommendations/major-event-hold/water-quality";
import { surfCallWaterQuality } from "@/lib/services/surf-call/water-quality-notice";
import { createMockRequest } from "@/test-utils/api-test-helpers";
import { getCachedRateLimiter } from "@/lib/utils/enhanced-rate-limiter";
import { RATE_LIMITS } from "@/lib/api/rate-limit-config";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type {
  SimilarityRecommendation,
  SurfDiscoveryRecommendation,
} from "@/types/personalization";
import { featureAccessOff, featureAccessOn } from "@/__tests__/setup/founding-access";

const NOW = new Date("2026-09-23T18:00:00Z");
const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const beach = (n: number): Beach =>
  ({
    id: id(n),
    name: `Beach ${n}`,
    timezone: "America/Los_Angeles",
    skill_level: "beginner",
    break_type: "beach",
    lat: 32.8,
    lon: -117.2,
    wind_offshore_deg: 90,
    wind_offshore_tol_deg: 45,
    swell_window_min_deg: 200,
    swell_window_max_deg: 300,
    shoaling_factors: null,
  }) as Beach;
const forecast = (n: number, at = NOW.toISOString()): EnhancedForecastEntity =>
  ({
    id: id(n + 100),
    beach_id: id(n),
    forecast_at: at,
    wave_height: "3 ft",
    wave_period: "12s",
    wave_direction: "W",
    wind_speed: "5 mph",
    wind_direction: "E",
    wind_direction_deg: 90,
    tide_height: "2.5 ft",
    tide_status: "Rising",
    confidence_score: 90,
  }) as EnhancedForecastEntity;
const learned = (label: string): SimilarityRecommendation => ({
  state: "ready",
  score: 5,
  label,
  confidence: "high",
  sessionCount: 25,
  reason: "Session history",
  reasons: ["Session history"],
  bonusApplied: 0,
});
const mockRpc = jest.fn();
const mockFrom = jest.fn();
/** Table reads outside the RPC, without the one small days read a signed-in request makes. */
const readsWithoutSmallDays = (): string[] =>
  mockFrom.mock.calls.map(([table]) => table as string).filter((table) => table !== "sessions");
const mockResolveFeatureAccess = jest.fn(featureAccessOff);
jest.mock("@/lib/flags/founding-access", () => ({
  resolveFeatureAccess: (...args: Parameters<typeof featureAccessOff>) =>
    mockResolveFeatureAccess(...args),
}));
jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: () => ({ rpc: mockRpc, from: mockFrom }),
}));
jest.mock("@/lib/services/forecast/v5-display-gate", () => ({
  applyV51DisplayOverrideToForecasts: async (rows: unknown[]) => rows,
}));
jest.mock("@/lib/recommendations/major-event-hold/config", () => ({
  MAJOR_EVENT_HOLD_MODE: "off",
}));

function query(data: unknown): unknown {
  const chain: unknown = new Proxy(
    {},
    {
      get: (_, key) =>
        key === "then"
          ? (resolve: (result: unknown) => unknown) =>
              Promise.resolve(resolve({ data, error: null }))
          : () => chain,
    },
  );
  return chain;
}
function rpcData(count: number, at: string): Record<string, unknown> {
  return {
    beaches: Array.from({ length: count }, (_, i) => beach(i + 1)),
    profile: { experience_level: "Advanced" },
    boards: [{ board_type: "longboard" }],
    sun_times: Array.from({ length: count }, (_, i) => ({
      beach_id: id(i + 1),
      sunrise_utc: "2026-09-23T13:40:00Z",
      sunset_utc: "2026-09-24T01:45:00Z",
    })),
    personalization: {
      entitlement: {
        is_pro: true,
        is_trialing: false,
        billing_issue: false,
        expires_at: null,
      },
      matches: Array.from({ length: count }, (_, i) => ({
        beach_id: id(i + 1),
        forecast_at: at,
        result: {
          state: "ready",
          score: 3,
          label: "MEH",
          confidence: "high",
          sessions_in_profile: 25,
          reason_bullets: ["Session history"],
        },
      })),
    },
    water_quality: {
      county_beach_advisory_runs: [
        {
          id: id(900),
          fetched_at: NOW.toISOString(),
          status: "completed",
          source_identifier: "county-san-diego-dehq-sdbeachinfo",
        },
      ],
    },
  };
}
beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  jest.clearAllMocks();
  mockResolveFeatureAccess.mockImplementation(featureAccessOff);
});
afterEach(() => jest.useRealTimers());
afterAll(() =>
  getCachedRateLimiter("forecast-bulk", RATE_LIMITS["forecast-bulk"]).destroy(),
);

// Exercises the real route, context loader, canonical engine and safety resolver.
// Only the PostgREST transport and unrelated display calibration are mocked.
it.each(
  [1, 20, 50].flatMap((count) =>
    [false, true].flatMap((signedIn) =>
      [false, true].map((selected) => ({ count, signedIn, selected })),
    ),
  ),
)(
  "uses no more reads than the baseline: %j",
  async ({ count, signedIn, selected }) => {
    const rows = Array.from({ length: count }, (_, i) => forecast(i + 1));
    mockFrom.mockImplementation((table) => query(table === "enhanced_forecasts" ? rows : []));
    const data = rpcData(count, NOW.toISOString());
    if (!signedIn) {
      data.profile = null;
      data.boards = [];
      data.personalization = null;
    }
    mockRpc.mockReturnValue(query(data));
    const response = await bulkForecastHandler(
      createMockRequest(
        "GET",
        `http://localhost/api/forecasts/bulk?beachIds=${rows.map((r) => r.beach_id)}${selected ? `&forecastAt=${NOW.toISOString()}` : ""}`,
      ),
      {
        params: {},
        user: signedIn ? { id: id(800) } : null,
        supabase: { from: mockFrom },
      } as never,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()).data;
    expect(body.conditionScores[id(1)]).toEqual(expect.any(Number));
    expect(body.recommendationLabels[id(1)]).toBe(
      resolveRecommendationLabel({
            beach: beach(1),
            forecast: rows[0],
            score: body.conditionScores[id(1)],
          }).label,
    );
    expect(readsWithoutSmallDays()).toEqual(["enhanced_forecasts"]);
    // One flat read for small days, however many beaches are asked for.
    expect(mockFrom).toHaveBeenCalledTimes(signedIn ? 2 : 1);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith(
      "get_bulk_forecast_decision_context",
      expect.objectContaining({
        p_user_id: signedIn ? id(800) : null,
        p_slots: expect.any(Array),
      }),
    );
    const baseline = 2 + (signedIn ? 2 : 0) + (selected ? 0 : 1);
    expect(
      mockFrom.mock.calls.length + mockRpc.mock.calls.length,
    ).toBeLessThanOrEqual(baseline);
  },
);

it.each(["2026-09-23T10:00:00Z", "2026-09-23T06:00:00Z"])(
  "scores the reported 3 AM / 11 PM previews without a daylight veto: %s",
  async (at) => {
    mockFrom.mockReturnValue(query([forecast(1, at)]));
    const data = rpcData(1, at);
    data.personalization = null; // Darkness is metadata, not a verdict veto.
    mockRpc.mockReturnValue(query(data));
    const response = await bulkForecastHandler(
      createMockRequest(
        "GET",
        `http://localhost/api/forecasts/bulk?beachIds=${id(1)}&forecastAt=${at}`,
      ),
      {
        params: {},
        user: { id: id(800) },
        supabase: { from: mockFrom },
      } as never,
    );
    expect(response.status).toBe(200);
    expect((await response.json()).data.recommendationLabels[id(1)]).toBe(
      "Worth it",
    );
    expect(mockRpc).toHaveBeenCalledTimes(1);
  },
);

const profiles = [
  null,
  "beginner",
  "intermediate",
  "advanced",
  "expert",
] as const;
it.each(
  profiles.flatMap((skill) =>
    [0, 39, 40, 54, 55, 64, 69, 70, 79, 80, 100].flatMap((score) =>
      [null, "GOOD", "FAIR", "MEH"].map((label) => ({ skill, score, label })),
    ),
  ),
)(
  "matches the surf-call adapter for score, skill and learned evidence: %j",
  ({ skill, score, label }) => {
    const row = forecast(1);
    const spot = beach(1);
    const similarity = label ? learned(label) : null;
    const context = {
      skillLevel: skill,
      boardClasses: ["longboard"],
      sunTimes: new Map(),
      matches: new Map([[matchSlotKey(row.beach_id, row.forecast_at), similarity]]),
      rowDurationsMs: new Map([[`${row.beach_id}:${row.forecast_at}`, 60 * 60_000]]),
    } as BulkDecisionContext;
    const end = new Date(NOW.getTime() + 60 * 60_000);
    const call = buildCanonicalDecisionFromSurfDiscovery({
      anchorTime: NOW.toISOString(),
      scope: {
        kind: "plan_next_session",
        windowStart: NOW.toISOString(),
        windowEnd: end.toISOString(),
        timezone: spot.timezone!,
      },
      profileExperience: skill,
      recommendationAvailability: { state: "available", holdEpoch: "test" },
      recommendations: [
        {
          recommendationId: "test",
          beach: spot,
          forecast: row,
          score,
          similarity,
          window: { start: NOW, end, timezone: spot.timezone },
          recommendationLabel: resolveRecommendationLabel({
            beach: spot,
            forecast: row,
            score,
          }).label,
        } as SurfDiscoveryRecommendation,
      ],
    });
    expect(bulkRecommendationLabel(context, spot, row, score, NOW)).toBe(
      recommendationLabelForVerdict(call.verdict),
    );
  },
);

it.each([
  ["ON", featureAccessOn, true],
  ["OFF", featureAccessOff, false],
] as const)(
  "founding access %s decides whether a free user's match evidence is kept",
  async (_name, access, kept) => {
    mockResolveFeatureAccess.mockImplementation(access);
    const data = rpcData(1, NOW.toISOString());
    (data.personalization as { entitlement: unknown }).entitlement = null;
    mockRpc.mockReturnValue(query(data));
    const context = await fetchBulkDecisionContext(id(800), [id(1)], [forecast(1)], NOW, NOW);
    expect(mockResolveFeatureAccess).toHaveBeenCalledWith(id(800), false, { billingIssue: false });
    const match = context.matches.get(matchSlotKey(id(1), NOW.toISOString()));
    expect(match?.state === "ready" ? match.score : null).toBe(kept ? 3 : null);
  },
);

it("sends each bulk slot's data_source and wave_period_om, omitting them when the row has none", async () => {
  mockRpc.mockReturnValue(query(rpcData(1, NOW.toISOString())));
  const openMeteo = { ...forecast(1), data_source: "OPEN_METEO", wave_period: "5s", wave_period_om: 9.9 } as EnhancedForecastEntity;
  await fetchBulkDecisionContext(id(800), [id(1), id(2)], [openMeteo, forecast(2)], NOW, NOW);
  const slots = mockRpc.mock.calls[mockRpc.mock.calls.length - 1][1].p_slots;
  expect(slots[0]).toMatchObject({ beach_id: id(1), wave_period: "5", data_source: "OPEN_METEO", wave_period_om: "9.9" });
  expect(slots[1]).not.toHaveProperty("data_source");
  expect(slots[1]).not.toHaveProperty("wave_period_om");
});

it.each([
  ["2026-09-23T10:00:00Z", false],
  ["2026-09-23T10:15:00Z", false],
  ["2026-09-23T06:00:00Z", false],
  ["2026-09-23T13:00:00Z", true],
  ["2026-09-23T13:10:00Z", true],
  ["2026-09-24T01:45:00Z", true],
  ["2026-09-24T02:05:00Z", false],
  ["2026-09-24T02:06:00Z", false],
] as const)(
  "uses the shared interval daylight boundary at %s",
  async (at, allowed) => {
    mockRpc.mockReturnValue(query(rpcData(1, at)));
    const context = await fetchBulkDecisionContext(
      id(800),
      [id(1)],
      [forecast(1, at)],
      NOW,
      NOW,
    );
    context.matches.clear();
    const start = new Date(at);
    const end = forecastRowIntervalEnd(start);
    expect(
      isDaylightInterval(start, end, beach(1).timezone!, context.sunTimes.get(id(1))),
    ).toBe(allowed);
    expect(
      bulkRecommendationLabel(
        context,
        beach(1),
        forecast(1, at),
        90,
        new Date(at),
      ),
    ).toBe("Worth it");
  },
);

it("applies loaded water-quality holds with no network reads", async () => {
  const data = rpcData(1, NOW.toISOString());
  (data.water_quality as Record<string, unknown>).water_quality_held_beaches = [
    { beach_id: id(1) },
  ];
  mockRpc.mockReturnValue(query(data));
  const context = await fetchBulkDecisionContext(
    id(800),
    [id(1)],
    [forecast(1)],
    NOW,
    NOW,
  );
  const result = await resolveWaterQualityHolds(
    [
      {
        candidateId: "test",
        beachId: id(1),
        startsAt: NOW.toISOString(),
        endsAt: new Date(NOW.getTime() + 3600000).toISOString(),
      },
    ],
    { client: context.waterQuality, now: NOW },
  );
  expect(result.heldBeachIds).toContain(id(1));
  expect(readsWithoutSmallDays()).toEqual([]);
  expect(mockRpc).toHaveBeenCalledTimes(1);
});

// The bulk snapshot answers the resolver's beach-coordinate read from the RPC's
// own beaches, so a stale County feed withholds only the beaches it covers.
it("withholds only County-covered beaches from the bulk snapshot when the County run is stale", async () => {
  const data = rpcData(2, NOW.toISOString());
  const [sanDiego, orangeCounty] = data.beaches as Array<Record<string, unknown>>;
  Object.assign(sanDiego, { lat: 32.747, lon: -117.254 });
  Object.assign(orangeCounty, { lat: 33.655, lon: -118.004 });
  (data.water_quality as Record<string, Array<Record<string, unknown>>>).county_beach_advisory_runs[0].fetched_at =
    new Date(NOW.getTime() - 3 * 3600000).toISOString();
  mockRpc.mockReturnValue(query(data));
  const context = await fetchBulkDecisionContext(
    id(800),
    [id(1), id(2)],
    [forecast(1), forecast(2)],
    NOW,
    NOW,
  );
  const window = {
    startsAt: NOW.toISOString(),
    endsAt: new Date(NOW.getTime() + 3600000).toISOString(),
  };

  const result = await resolveWaterQualityHolds(
    [
      { candidateId: "sd", beachId: id(1), ...window },
      { candidateId: "oc", beachId: id(2), ...window },
    ],
    { client: context.waterQuality, now: NOW },
  );

  expect(result.state).toBe("resolved");
  expect(result.unverifiedBeachIds).toEqual([id(1)]);
  expect(readsWithoutSmallDays()).toEqual([]);
});

it.each([false, true])(
  "shares one context RPC across current and hourly conditions (timeline only: %s)",
  async (only) => {
    mockFrom.mockReturnValue(query([forecast(1)]));
    mockRpc.mockReturnValue(query(rpcData(1, NOW.toISOString())));
    const response = await bulkForecastHandler(
      createMockRequest(
        "GET",
        `http://localhost/api/forecasts/bulk?beachIds=${id(1)}&timeline=hourly&timelineOnly=${only}&timelineStart=${NOW.toISOString()}&timelineHours=1&includeConditions=true`,
      ),
      {
        params: {},
        user: { id: id(800) },
        supabase: { from: mockFrom },
      } as never,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()).data;
    expect(
      body.hourlySwellTimeline.partitionsByBeach[id(1)][0].recommendationLabel,
    ).toBe("Worth it");
    expect(readsWithoutSmallDays()).toHaveLength(only ? 2 : 3);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(
      mockFrom.mock.calls.length + mockRpc.mock.calls.length,
    ).toBeLessThanOrEqual(only ? 5 : 8);
  },
);

it.each([
  { skill: "beginner", wave: "8 ft", beachSkill: "beginner" },
  { skill: "beginner", wave: "3 ft", beachSkill: "expert" },
  { skill: "advanced", wave: "3 ft", beachSkill: null },
  { skill: "advanced", wave: null, beachSkill: "beginner" },
] as const)(
  "applies canonical safety vetoes: %j",
  ({ skill, wave, beachSkill }) => {
    const spot = { ...beach(1), skill_level: beachSkill };
    const row = { ...forecast(1), wave_height: wave };
    const context = {
      skillLevel: skill,
      sunTimes: new Map(),
      matches: new Map(),
      rowDurationsMs: new Map(),
    } as BulkDecisionContext;
    expect(bulkRecommendationLabel(context, spot, row, 90, NOW)).toBe("Skip");
  },
);

it("ignores learned matches for expired paid access", async () => {
  const data = rpcData(1, NOW.toISOString());
  (
    data.personalization as { entitlement: Record<string, unknown> }
  ).entitlement.expires_at = "2026-09-01T00:00:00Z";
  mockRpc.mockReturnValue(query(data));
  const context = await fetchBulkDecisionContext(
    id(800),
    [id(1)],
    [forecast(1)],
    NOW,
    NOW,
  );
  expect(context.matches.get(`${id(1)}:${NOW.getTime()}`)).toBeNull();
  expect(context.boardClasses).toEqual(["longboard"]);
  expect(context.skillLevel).toBe("advanced");
  expect(bulkRecommendationLabel(context, beach(1), forecast(1), 90, NOW)).toBe(
    "Worth it",
  );
});

it("reproduces score 64 for Advanced / Southpoint longboard 2+1 as MAYBE", () => {
  const row = forecast(1);
  const context = {
    skillLevel: "advanced",
    boardClasses: ["longboard"],
    sunTimes: new Map(),
    matches: new Map([[matchSlotKey(row.beach_id, row.forecast_at), learned("FAIR")]]),
    rowDurationsMs: new Map(),
  } as BulkDecisionContext;
  expect(bulkRecommendationLabel(context, beach(1), row, 64, NOW)).toBe(
    "Maybe",
  );
});


it.each([false, true])('feature-detects board history with one RPC (present: %s)', async (hasHistory) => {
  const data = rpcData(1, NOW.toISOString());
  const board = { id: id(500), name: 'Twin pin', board_type: 'thruster', sessions: [] };
  if (hasHistory) (data.personalization as Record<string, unknown>).boards = [board];
  mockRpc.mockReturnValue(query(data));
  const context = await fetchBulkDecisionContext(id(800), [id(1)], [forecast(1)], NOW, NOW);
  expect(context.boards).toEqual(hasHistory ? [board] : []);
  expect(mockRpc).toHaveBeenCalledTimes(1);
  expect(readsWithoutSmallDays()).toEqual([]);
});

describe("board class order under skill-aware go checks", () => {
  const savedEnabled = process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
  const savedAllowlist = process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;

  afterEach(() => {
    if (savedEnabled === undefined) delete process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
    else process.env.SKILL_AWARE_GO_CHECKS_ENABLED = savedEnabled;
    if (savedAllowlist === undefined) delete process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;
    else process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = savedAllowlist;
  });

  it.each([
    [false, ["shortboard", "longboard"]],
    [true, ["longboard", "shortboard"]],
  ] as const)("flag on %s gives board classes %j", async (on, expected) => {
    if (on) {
      process.env.SKILL_AWARE_GO_CHECKS_ENABLED = "true";
      process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = id(800);
    } else {
      delete process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
      delete process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;
    }
    const data = rpcData(1, NOW.toISOString());
    data.boards = [{ board_type: "shortboard" }, { board_type: "longboard" }];
    mockRpc.mockReturnValue(query(data));

    const context = await fetchBulkDecisionContext(id(800), [id(1)], [forecast(1)], NOW, NOW);

    expect(context.boardClasses).toEqual(expected);
  });
});

describe("skillAware", () => {
  const key = (row: EnhancedForecastEntity): string => `${row.beach_id}:${row.forecast_at}`;
  const spot = beach(1);
  const mixed25 = {
    ...forecast(1),
    wave_height: "2.5 ft",
    wave_period: "9s",
    wind_speed: "3 mph",
    wind_direction_deg: 90,
  } as EnhancedForecastEntity;
  const context = {
    skillLevel: null,
    boardClasses: [] as BulkDecisionContext["boardClasses"],
    sunTimes: new Map(),
    matches: new Map(),
    rowDurationsMs: new Map([[key(mixed25), 3_600_000]]),
  } as BulkDecisionContext;

  it("has a medium-mixed fixture (precondition)", () => {
    // precondition
    expect(
      resolveRecommendationLabel({ beach: spot, forecast: mixed25, score: 72 }).character?.category,
    ).toBe("medium-mixed");
  });

  it("labels a learner's 2.5 ft medium-mixed row at 72 Worth it only with skillAware", () => {
    const withBoards = { ...context, boardClasses: ["longboard"] } as BulkDecisionContext;
    expect(bulkSessionDecision(withBoards, spot, mixed25, 72, NOW).verdict).toBe("maybe");
    expect(
      bulkSessionDecision({ ...withBoards, skillAware: true }, spot, mixed25, 72, NOW).verdict,
    ).toBe("go");
  });

  it("rates a no-skill user as beginner in the engine with skillAware only", () => {
    expect(bulkSessionDecision(context, spot, mixed25, 72, NOW).skillEligibility.skill).toBe("unknown");
    expect(
      bulkSessionDecision({ ...context, skillAware: true }, spot, mixed25, 72, NOW).skillEligibility.skill,
    ).toBe("beginner");
  });
});

describe("bulk timeline daylight gate", () => {
  // 2026-09-23 San Diego: sunrise 06:39 PT, sunset 18:44 PT.
  const sun = {
    sunrises: [new Date("2026-09-23T13:39:00Z")],
    sunsets: [new Date("2026-09-24T01:44:00Z")],
  };
  const contextFor = (row: EnhancedForecastEntity): BulkDecisionContext => ({
    skillLevel: "advanced",
    boardClasses: ["longboard"],
    sunTimes: new Map([[row.beach_id, sun]]),
    matches: new Map(),
    rowDurationsMs: new Map([[`${row.beach_id}:${row.forecast_at}`, 60 * 60_000]]),
  }) as BulkDecisionContext;

  it("gives a dark future timeline hour no call but keeps the current hour ungated", () => {
    const at = new Date("2026-09-23T09:00:00Z"); // 02:00 PT
    const row = { ...forecast(1), forecast_at: at.toISOString() };
    const context = contextFor(row);
    expect(bulkRecommendationLabel(context, beach(1), row, 94, at, { daylightOnly: true })).toBe("Skip");
    expect(bulkRecommendationLabel(context, beach(1), row, 94, at)).not.toBe("Skip");
  });

  it("keeps a dawn timeline hour that overlaps first light", () => {
    const at = new Date("2026-09-23T13:00:00Z"); // 06:00 PT, first light 06:09
    const row = { ...forecast(1), forecast_at: at.toISOString() };
    const context = contextFor(row);
    expect(bulkRecommendationLabel(context, beach(1), row, 94, at, { daylightOnly: true }))
      .toBe(bulkRecommendationLabel(context, beach(1), row, 94, at));
  });
});

describe("includeWaterQuality=true", () => {
  const rainEvent = {
    id: "55555555-5555-4555-8555-555555555555", region: "san_diego_gauges", source: "metar_runoff",
    status: "active", started_at: "2026-09-23T12:00:00Z", last_rain_at: "2026-09-23T11:00:00Z",
    expires_at: "2026-09-26T11:00:00Z", ended_at: null, end_reason: null,
    sources: { metar: { stations: ["KSAN"], total_in: 0.23 } },
    created_at: "2026-09-23T12:00:00Z", updated_at: "2026-09-23T12:00:00Z",
  };

  function liveTables(count: number, raining: boolean) {
    const rows = Array.from({ length: count }, (_, i) => forecast(i + 1));
    const tables: Record<string, unknown[]> = {
      enhanced_forecasts: rows,
      beach_water_quality: [],
      water_quality_held_beaches: [],
      county_beach_advisory_runs: [{ id: id(900), fetched_at: NOW.toISOString(), status: "completed", advisory_count: 0, source_identifier: "county-san-diego-dehq-sdbeachinfo" }],
      county_beach_advisories: [],
      rain_advisory_events: raining ? [rainEvent] : [],
      rainfall_runoff_readings: [],
      beaches: Array.from({ length: count }, (_, i) => ({ id: id(i + 1), lat: 32.8, lon: -117.2 })),
    };
    mockFrom.mockImplementation((table: string) => {
      if (!(table in tables)) throw new Error(`unexpected read: ${table}`);
      return query(tables[table]);
    });
    mockRpc.mockReturnValue(query(rpcData(count, NOW.toISOString())));
    return rows;
  }

  async function bulk(rows: EnhancedForecastEntity[]) {
    const response = await bulkForecastHandler(
      createMockRequest("GET", `http://localhost/api/forecasts/bulk?beachIds=${rows.map((r) => r.beach_id)}&includeWaterQuality=true`),
      { params: {}, user: null, supabase: { from: mockFrom } } as never,
    );
    expect(response.status).toBe(200);
    return (await response.json()).data;
  }

  it.each([false, true])("matches the surf call's notice and keeps the rating (raining: %s)", async (raining) => {
    const rows = liveTables(2, raining);
    const body = await bulk(rows);
    const surfCall = surfCallWaterQuality(
      await resolveWaterQualityHolds([{ candidateId: "surf-call", beachId: id(1), startsAt: NOW.toISOString(), endsAt: NOW.toISOString() }], { now: NOW }),
      id(1),
    );
    expect(body.waterQuality[id(1)]).toEqual(surfCall);
    const expected = { status: "advisory", source: "rain", rainAdvisory: { startedAt: rainEvent.started_at, lastRainAt: rainEvent.last_rain_at, expiresAt: rainEvent.expires_at } };
    expect(body.waterQuality[id(1)]).toEqual(raining ? expected : null);
    expect(body.conditionScores[id(1)]).toEqual(expect.any(Number));
    expect(body.recommendationLabels[id(1)]).not.toBeNull();
    expect(body.recommendationHolds ?? {}).toEqual({});
  });

  it.each([
    { count: 1, raining: false }, { count: 50, raining: false },
    { count: 1, raining: true }, { count: 50, raining: true },
  ])("pins the extra reads of the opt-in: %j", async ({ count, raining }) => {
    const rows = liveTables(count, raining);
    await bulk(rows);
    const extraTables = mockFrom.mock.calls.map(([table]) => table).filter((table) => table !== "enhanced_forecasts");
    expect(mockRpc).toHaveBeenCalledTimes(1);
    // Five small reads, one more (beach points) while rain is active; flat in the beach count.
    expect(extraTables.length).toBe(raining ? 6 : 5);
    expect([...new Set(extraTables)].sort()).toEqual([
      "beach_water_quality",
      ...(raining ? ["beaches"] : []),
      "county_beach_advisories",
      "county_beach_advisory_runs",
      "rain_advisory_events",
      "water_quality_held_beaches",
    ]);
  });
});
