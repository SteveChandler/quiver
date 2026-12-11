/** @jest-environment node */

/**
 * Unit tests for condition-alert-evaluate — A4.2 flat-query rewrite.
 *
 * Covers:
 * 1. Happy path: 1 rule + matching forecast => 1 alert_queue upsert, queued >= 1.
 * 2. Empty rules: 0 rules => message "No rules to evaluate", no DB writes after rules query.
 * 3. Missing profile: rule exists but profile lookup returns empty => rule skipped,
 *    summary.errors incremented, route does not crash.
 * 4. Existing delivery for a beach today: that beach's rules are skipped.
 *
 * Mocking strategy: per-table chain factory matching the established pattern in
 * condition-alert-deliver.test.ts. Each Supabase table gets its own chain that
 * simulates the fluent filter API and resolves from a seeded store.
 */

// Polyfill Response.json for Jest node env
if (typeof (globalThis as any).Response?.json !== "function") {
  (globalThis as any).Response.json = (data: any, init?: ResponseInit) =>
    new Response(JSON.stringify(data), {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers || {}) },
    });
}

import { GET } from "@/app/api/cron/condition-alert-evaluate/route";
import { readFileSync } from "fs";
import { getRegistryEntry } from "@/lib/notifications/registry";

// ---- Mocks ----

jest.mock("@/lib/middleware/api-wrappers", () => ({
  validateCronRequest: jest.fn(() => true),
}));

// Keep route behavior tests focused on alert evaluation; outcome persistence
// has dedicated tests in __tests__/lib/cron/outcome.test.ts.
jest.mock("@/lib/cron/outcome", () => ({
  withCronOutcome: jest.fn(async (_options: unknown, handler: () => Promise<unknown>) =>
    handler()
  ),
}));

// Mock window-finder + sunrise + timezone-utils so we control matching behaviour.
// jest.fn<TReturn, TArgs extends any[]> accepts variadic args so the (...args)
// spread in the jest.mock factory below typechecks cleanly.
const mockFindMatchingWindows = jest.fn<any, any[]>();
const mockFilterToDaylight = jest.fn<any, any[]>((...args: any[]) => args[0]);
const mockGetDaylightWindow = jest.fn<any, any[]>(() => ({
  sunrise: new Date("2026-04-26T13:00:00Z"),
  sunset: new Date("2026-04-27T02:00:00Z"),
}));
const mockGetUtcDayBounds = jest.fn<any, any[]>(() => ({
  start: "2026-04-26T00:00:00.000Z",
  end: "2026-04-27T00:00:00.000Z",
}));
const mockResolveEntitlement = jest.fn<any, any[]>(() => "free" as const);
const mockSelectBestWindow = jest.fn<any, any[]>();
const mockComputeSurfCall = jest.fn<any, any[]>();
const mockSelectActionableAlertWindow = jest.fn<any, any[]>(
  (windows: any[]) => windows[0] ?? null
);
const mockResolveNotificationMajorEventHold = jest.fn();
const mockDiscoverSurfSpots = jest.fn();

jest.mock("@/lib/alerts/window-finder", () => ({
  findMatchingWindows: (...args: any[]) => mockFindMatchingWindows(...args),
}));
jest.mock("@/lib/alerts/sunrise", () => ({
  filterToDaylight: (...args: any[]) => mockFilterToDaylight(...args),
  getDaylightWindow: (...args: any[]) => mockGetDaylightWindow(...args),
}));
jest.mock("@/lib/alerts/timezone-utils", () => ({
  ...jest.requireActual("@/lib/alerts/timezone-utils"),
  getUtcDayBounds: (...args: any[]) => mockGetUtcDayBounds(...args),
}));
jest.mock("@/lib/alerts/entitlements", () => ({
  resolveEntitlement: (...args: any[]) => mockResolveEntitlement(...args),
  CAPS: {
    free: { beaches: 1, rulesPerBeach: 3, totalRules: 3 },
    premium: { beaches: 10, rulesPerBeach: 5, totalRules: 50 },
  },
}));
const mockGetFoundingAccessSettings = jest.fn<
  Promise<{ enabled: boolean; accountsCreatedBefore: Date | null }>,
  []
>();
jest.mock("@/lib/flags/founding-access", () => ({
  getFoundingAccessSettings: () => mockGetFoundingAccessSettings(),
  foundingAccessAppliesTo: jest.requireActual("@/lib/flags/founding-access").foundingAccessAppliesTo,
}));
jest.mock("@/lib/alerts/actionable-window-selector", () => ({
  selectActionableAlertWindow: (...args: any[]) =>
    mockSelectActionableAlertWindow(...args),
}));
jest.mock("@/lib/services/discovery", () => ({
  selectBestWindow: (...args: any[]) => mockSelectBestWindow(...args),
}));
jest.mock("@/lib/utils/surf-call-logic", () => {
  const actual = jest.requireActual("@/lib/utils/surf-call-logic");
  return {
    ...actual,
    computeSurfCall: (...args: any[]) => mockComputeSurfCall(...args),
  };
});
jest.mock("@/lib/recommendations/major-event-hold/adapters/notification", () => ({
  resolveNotificationMajorEventHold: (...args: unknown[]) =>
    mockResolveNotificationMajorEventHold(...args),
}));
jest.mock("@/lib/services/surf-discovery-service", () => ({
  discoverSurfSpots: (...args: unknown[]) => mockDiscoverSurfSpots(...args),
}));

// ---- Store + mock Supabase ----

const USER_A = "00000000-0000-0000-0000-000000000001";
const RULE_1 = "00000000-0000-0000-0000-0000000000a1";
const BEACH_1 = "00000000-0000-0000-0000-0000000000b1";
const BEACH_2 = "00000000-0000-0000-0000-0000000000b2";
const TEST_NOW = new Date("2026-04-26T12:00:00Z");

interface Store {
  rules: any[];
  profiles: any[];
  beaches: any[];
  entitlements: any[];
  deliveries: any[]; // alert_deliveries
  deliveriesError: Error | null;
  forecasts: any[]; // enhanced_forecasts
  forecastsError: Error | null;
  tides: any[]; // tide_forecasts
  sessions: any[];
  queueUpserts: any[];
  ruleUpdates: Array<{ id: string; [key: string]: unknown }>;
}

const store: Store = {
  rules: [],
  profiles: [],
  beaches: [],
  entitlements: [],
  deliveries: [],
  deliveriesError: null,
  forecasts: [],
  forecastsError: null,
  tides: [],
  sessions: [],
  queueUpserts: [],
  ruleUpdates: [],
};

/**
 * Builds a minimal Supabase query chain. Supports the fluent methods used by
 * condition-alert-evaluate: select, eq, in, gte, lt, order, limit, upsert, update.
 * Resolves via `rowsResolver()` so seeding after chain creation is fine.
 */
function makeChain(rowsResolver: () => any[], onUpsert?: (row: any) => void) {
  const matchesOrFilter = (row: any, filter: string): boolean => {
    if (filter === "preset_type.is.null,preset_type.neq.similarity_match") {
      return (
        row?.preset_type == null ||
        (row?.preset_type != null && row.preset_type !== "similarity_match")
      );
    }
    return true;
  };

  const chain: any = {
    _filters: {} as Record<string, any>,
    _neqFilters: {} as Record<string, any>,
    _orFilters: [] as string[],
    _limit: null as number | null,
    select: jest.fn(() => chain),
    eq: jest.fn((_col: string, val: any) => { chain._filters[_col] = val; return chain; }),
    is: jest.fn((_col: string, val: any) => { chain._filters[_col] = val; return chain; }),
    neq: jest.fn((_col: string, val: any) => { chain._neqFilters[_col] = val; return chain; }),
    or: jest.fn((filter: string) => { chain._orFilters.push(filter); return chain; }),
    in: jest.fn((_col: string, vals: any[]) => { chain._filters[`${_col}__in`] = vals; return chain; }),
    gte: jest.fn(() => chain),
    lte: jest.fn(() => chain),
    lt: jest.fn(() => chain),
    order: jest.fn(() => chain),
    limit: jest.fn((value: number) => { chain._limit = value; return chain; }),
    range: jest.fn(() => chain),
    upsert: jest.fn((row: any, _opts?: any) => {
      onUpsert?.(row);
      return Promise.resolve({ error: null });
    }),
    update: jest.fn((vals: any) => {
      const updateChain: any = {
        eq: jest.fn((_col: string, val: any) => {
          store.ruleUpdates.push({ id: val, ...vals });
          return Promise.resolve({ error: null });
        }),
      };
      return updateChain;
    }),
    // Promise resolution (then is the terminal for most selects)
    then: jest.fn((resolve: any) => {
      const rows = rowsResolver().filter((row) =>
          Object.entries(chain._neqFilters).every(
            ([col, val]) => row?.[col] != null && row[col] !== val
          ) &&
          chain._orFilters.every((filter: string) => matchesOrFilter(row, filter))
        );
      return resolve({
        data: chain._limit == null ? rows : rows.slice(0, chain._limit),
        error: null,
      });
    }),
    single: jest.fn(() => Promise.resolve({ data: rowsResolver()[0] ?? null, error: null })),
    maybeSingle: jest.fn(() => Promise.resolve({ data: rowsResolver()[0] ?? null, error: null })),
  };
  return chain;
}

function mockFrom(table: string) {
  switch (table) {
    case "alert_rules": {
      const chain = makeChain(() => store.rules);
      // Also handle update (for last_matched_at)
      chain.update = jest.fn((vals: any) => ({
        eq: jest.fn((_col: string, val: any) => {
          store.ruleUpdates.push({ id: val, ...vals });
          return Promise.resolve({ error: null });
        }),
      }));
      return chain;
    }
    case "profiles":
      return makeChain(() => store.profiles);
    case "beaches":
      return makeChain(() => store.beaches);
    case "user_entitlements":
      return makeChain(() => store.entitlements);
    case "alert_deliveries":
      if (store.deliveriesError) {
        const chain = makeChain(() => []);
        chain.then = jest.fn((resolve: any) =>
          resolve({ data: null, error: store.deliveriesError })
        );
        return chain;
      }
      return makeChain(() => store.deliveries);
    case "enhanced_forecasts":
      if (store.forecastsError) {
        const chain = makeChain(() => []);
        chain.then = jest.fn((resolve: any) =>
          resolve({ data: null, error: store.forecastsError })
        );
        return chain;
      }
      return makeChain(() => store.forecasts);
    case "tide_forecasts":
      return makeChain(() => store.tides);
    case "sessions":
      return makeChain(() => store.sessions);
    case "alert_queue":
      return makeChain(() => [], (row) => store.queueUpserts.push(row));
    default:
      return makeChain(() => []);
  }
}

const mockSupabase = { from: jest.fn(mockFrom) };
let consoleLogSpy: jest.SpyInstance;
let consoleWarnSpy: jest.SpyInstance;

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(() => Promise.resolve(mockSupabase)),
}));

// ---- Seed helpers ----

function seedRule(overrides: Partial<any> = {}) {
  store.rules.push({
    id: RULE_1,
    user_id: USER_A,
    beach_id: BEACH_1,
    name: "Test Rule",
    conditions: { swell_height_min: 2 },
    notify_email: true,
    notify_push: false,
    preset_type: "glass_off",
    created_at: "2026-04-01T00:00:00Z",
    ...overrides,
  });
}

function seedProfile(overrides: Partial<any> = {}) {
  store.profiles.push({
    id: USER_A,
    home_beach_id: BEACH_1,
    notif_forecast_alerts: true,
    notif_email_enabled: true,
    notif_push_enabled: false,
    experience_level: "beginner",
    ...overrides,
  });
}

function seedBeach(overrides: Partial<any> = {}) {
  store.beaches.push({
    id: BEACH_1,
    name: "Test Beach",
    slug: "test-beach",
    lat: 34.0,
    lon: -118.5,
    timezone: "America/Los_Angeles",
    wind_offshore_deg: 270,
    wind_offshore_tol_deg: 45,
    aspect_deg: 270,
    preferred_tide_ft_min: null,
    preferred_tide_ft_max: null,
    preferred_tide_direction: null,
    swell_window_center_deg: null,
    swell_window_halfwidth_deg: null,
    break_type: "beach",
    skill_level: "",
    ...overrides,
  });
}

function seedForecast() {
  store.forecasts.push({
    forecast_at: "2026-04-26T14:00:00Z",
    wave_height: "3.5",
    wave_period: "12s",
    swell_1_height: "3",
    swell_1_period: "12s",
    swell_1_direction: "270",
    wind_speed: "5 mph",
    wind_direction_deg: 270,
    tide_height: "2.1",
    tide_status: "rising",
  });
}

function seedMatchingWindow(bestScore = 0.9) {
  mockFindMatchingWindows.mockReturnValueOnce([
    {
      rule_id: RULE_1,
      rule_name: "Test Rule",
      beach_id: BEACH_1,
      beach_name: "Test Beach",
      beach_timezone: "America/Los_Angeles",
      window_start: "2026-04-26T14:00:00Z",
      window_end: "2026-04-26T16:00:00Z",
      best_hour: "2026-04-26T15:00:00Z",
      best_score: bestScore,
      conditions_snapshot: { wave_height: 3.5 },
      notify_email: true,
      notify_push: false,
    },
  ]);
}

function makeRequest(): Request {
  return new Request("https://quiversurf.app/api/cron/condition-alert-evaluate", {
    method: "GET",
    headers: { authorization: "Bearer dummy" },
  });
}

// ---- Reset ----

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(TEST_NOW);
  jest.clearAllMocks();
  consoleLogSpy = jest.spyOn(console, "log").mockImplementation(() => {});
  consoleWarnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
  // mockReset drains any `mockReturnValueOnce` queue left over from a prior
  // test (jest.clearAllMocks does NOT clear that queue, only call records).
  mockFindMatchingWindows.mockReset();
  mockFilterToDaylight.mockReset();
  mockSelectActionableAlertWindow.mockReset();
  mockSelectBestWindow.mockReset();
  mockComputeSurfCall.mockReset();
  store.rules = [];
  store.profiles = [];
  store.beaches = [];
  store.entitlements = [];
  store.deliveries = [];
  store.deliveriesError = null;
  store.forecasts = [];
  store.forecastsError = null;
  store.tides = [];
  store.sessions = [];
  store.queueUpserts = [];
  store.ruleUpdates = [];

  // Stable defaults — tests that need different behaviour override these.
  mockFindMatchingWindows.mockReturnValue([]);
  mockFilterToDaylight.mockImplementation((hours: any[]) => hours);
  mockGetDaylightWindow.mockReturnValue({
    sunrise: new Date("2026-04-26T13:00:00Z"),
    sunset: new Date("2026-04-27T02:00:00Z"),
  });
  mockGetUtcDayBounds.mockReturnValue({
    start: "2026-04-26T00:00:00.000Z",
    end: "2026-04-27T00:00:00.000Z",
  });
  mockResolveEntitlement.mockReturnValue("free");
  mockGetFoundingAccessSettings.mockReset();
  mockGetFoundingAccessSettings.mockResolvedValue({ enabled: false, accountsCreatedBefore: null });
  mockResolveNotificationMajorEventHold.mockResolvedValue({
    status: "allowed",
    candidate: null,
  });
  mockDiscoverSurfSpots.mockResolvedValue({ recommendations: [] });
  mockSelectActionableAlertWindow.mockImplementation(
    (windows: any[]) => windows[0] ?? null
  );
  mockSelectBestWindow.mockImplementation(({ forecasts }: any) => {
    const forecast = forecasts[0];
    return {
      start: new Date("2026-04-26T16:00:00Z"),
      end: new Date("2026-04-26T18:00:00Z"),
      tide: forecast?.tide_status ?? "Unknown",
      wind: forecast?.wind_speed ?? "Unknown",
      waveHeight: forecast?.wave_height ?? "Unknown",
      wavePeriod: forecast?.wave_period ?? "Unknown",
      dataSource: forecast?.data_source ?? "TEST",
      confidence: forecast?.confidence_score ?? 80,
      score: 90,
      peakTime: new Date("2026-04-26T17:00:00Z"),
      sourceForecast: forecast,
    };
  });
  mockComputeSurfCall.mockImplementation((window: any) => ({
    bestWindowStart: window?.start?.toISOString() ?? null,
    bestWindowEnd: window?.end?.toISOString() ?? null,
    peakTime: window?.peakTime?.toISOString() ?? null,
  }));

  // Reset the mockSupabase.from implementation so per-test seeds are isolated.
  mockSupabase.from.mockImplementation(mockFrom);
});

afterEach(() => {
  consoleLogSpy.mockRestore();
  consoleWarnSpy.mockRestore();
  jest.useRealTimers();
});

// ---- Tests ----

describe("condition-alert-evaluate — upcoming local surf day", () => {
  let queries: Record<string, ReturnType<typeof makeChain>[]>;

  beforeEach(() => {
    jest.setSystemTime(new Date("2026-10-09T09:00:00Z"));
    queries = {};
    const actual = jest.requireActual<typeof import("@/lib/alerts/timezone-utils")>(
      "@/lib/alerts/timezone-utils",
    );
    mockGetUtcDayBounds.mockImplementation(actual.getUtcDayBounds);
    mockSupabase.from.mockImplementation((table: string) => {
      const chain = mockFrom(table);
      (queries[table] ??= []).push(chain);
      if (!["beaches", "alert_deliveries", "enhanced_forecasts"].includes(table)) return chain;
      chain.gte.mockImplementation((col: string, value: string) => {
        chain._filters[`${col}__gte`] = value;
        return chain;
      });
      chain.lt.mockImplementation((col: string, value: string) => {
        chain._filters[`${col}__lt`] = value;
        return chain;
      });
      chain.then.mockImplementation((resolve: (value: unknown) => unknown) => {
        const rows = table === "beaches" ? store.beaches
          : table === "alert_deliveries" ? store.deliveries : store.forecasts;
        return resolve({
          data: rows.filter((row) => Object.entries(chain._filters).every(([key, value]) => {
            if (key.endsWith("__in")) return (value as unknown[]).includes(row[key.slice(0, -4)]);
            if (key.endsWith("__gte")) return row[key.slice(0, -5)] >= String(value);
            if (key.endsWith("__lt")) return row[key.slice(0, -4)] < String(value);
            return row[key] === value;
          })),
          error: null,
        });
      });
      return chain;
    });
  });

  function seedSurfDay(timezone: string, start: string, sunrise: string): void {
    seedRule();
    seedProfile({ timezone: null });
    seedBeach({ timezone });
    seedForecast();
    store.forecasts[0] = { ...store.forecasts[0], beach_id: BEACH_1, forecast_at: start };
    mockGetDaylightWindow.mockReturnValue({ sunrise: new Date(sunrise), sunset: new Date("2026-10-10T04:00:00Z") });
    mockFindMatchingWindows.mockReturnValue([{
      window_start: start,
      window_end: new Date(Date.parse(start) + 2 * 60 * 60 * 1000).toISOString(),
      best_hour: start,
      best_score: 0.9,
      conditions_snapshot: { wave_height: 3.5 },
    }]);
  }

  it.each([
    ["Pacific/Honolulu", "2026-10-09T10:00:00.000Z", "2026-10-10T09:59:59.000Z", "2026-10-09T18:00:00Z", "2026-10-09T16:30:00Z", "2026-10-09T16:30:00.000Z"],
    ["America/Los_Angeles", "2026-10-09T07:00:00.000Z", "2026-10-10T06:59:59.000Z", "2026-10-09T17:00:00Z", "2026-10-09T14:00:00Z", "2026-10-09T15:00:00.000Z"],
    ["America/New_York", "2026-10-09T04:00:00.000Z", "2026-10-10T03:59:59.000Z", "2026-10-09T14:00:00Z", "2026-10-09T11:00:00Z", "2026-10-09T12:00:00.000Z"],
  ])("loads and queues the upcoming day for a %s home at 09:00 UTC", async (timezone, dayStart, dayEnd, start, sunrise, sendAt) => {
    seedSurfDay(timezone, start, sunrise);
    store.forecasts.push({ ...store.forecasts[0], forecast_at: "2026-10-08T18:00:00Z" });
    store.deliveries.push({ user_id: USER_A, beach_id: BEACH_1, alert_date: "2026-10-08" });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ evaluated: 1, queued: 1, errors: 0 });
    expect(mockGetUtcDayBounds).toHaveBeenCalledWith("2026-10-09", timezone);
    expect(queries.enhanced_forecasts[0].gte).toHaveBeenCalledWith("forecast_at", dayStart);
    expect(queries.enhanced_forecasts[0].lt).toHaveBeenCalledWith("forecast_at", dayEnd);
    expect(mockFilterToDaylight.mock.calls[0][0].map((hour: { forecast_at: string }) => hour.forecast_at)).toEqual([start]);
    expect(store.queueUpserts).toHaveLength(1);
    expect(store.queueUpserts[0]).toMatchObject({ alert_date: "2026-10-09", window_start: start, send_at: sendAt });
  });

  it.each(["2026-10-09T09:00:00Z", "2026-10-09T02:00:00Z"])("uses the rule beach timezone without home or profile timezone at %s", async (now) => {
    seedSurfDay("Pacific/Honolulu", "2026-10-09T18:00:00Z", "2026-10-09T16:30:00Z");
    jest.setSystemTime(new Date(now));
    store.profiles[0].home_beach_id = null;

    await GET(makeRequest());

    expect(mockGetUtcDayBounds).toHaveBeenCalledWith("2026-10-09", "Pacific/Honolulu");
    expect(store.queueUpserts).toHaveLength(1);
    expect(store.queueUpserts[0].alert_date).toBe("2026-10-09");
  });

  it("clamps a Hawaii alert to the upcoming day's real sunrise", async () => {
    const windowStart = "2026-10-09T18:00:00Z";
    seedSurfDay("Pacific/Honolulu", windowStart, "2026-10-09T16:30:00Z");
    store.beaches[0].lat = 21.28;
    store.beaches[0].lon = -157.83;
    const actual = jest.requireActual<typeof import("@/lib/alerts/sunrise")>("@/lib/alerts/sunrise");
    mockGetDaylightWindow.mockImplementation(actual.getDaylightWindow);
    const { sunrise } = actual.getDaylightWindow(21.28, -157.83, new Date(windowStart));

    await GET(makeRequest());

    expect(store.queueUpserts).toHaveLength(1);
    expect(store.queueUpserts[0]).toMatchObject({ alert_date: "2026-10-09", send_at: sunrise.toISOString() });
    expect(Date.parse(store.queueUpserts[0].send_at)).toBeGreaterThan(Date.parse(windowStart) - 2 * 60 * 60 * 1000);
  });

  it("uses profile timezone before the rule beach timezone when there is no home", async () => {
    seedSurfDay("Pacific/Honolulu", "2026-10-09T18:00:00Z", "2026-10-09T16:30:00Z");
    jest.setSystemTime(new Date("2026-10-09T01:00:00Z")); // 15:00 HST, 18:00 Pacific
    store.profiles[0].home_beach_id = null;
    store.profiles[0].timezone = "America/Los_Angeles";

    await GET(makeRequest());

    expect(queries.profiles[0].select).toHaveBeenCalledWith(expect.stringContaining("timezone"));
    expect(mockGetUtcDayBounds).toHaveBeenCalledWith("2026-10-09", "Pacific/Honolulu");
    expect(store.queueUpserts).toHaveLength(1);
    expect(store.queueUpserts[0].alert_date).toBe("2026-10-09");
  });

  it("loads a home beach outside the rules and gives it precedence over profile timezone", async () => {
    seedSurfDay("America/Los_Angeles", "2026-10-09T17:00:00Z", "2026-10-09T14:00:00Z");
    jest.setSystemTime(new Date("2026-10-09T01:00:00Z"));
    store.profiles[0].home_beach_id = BEACH_2;
    store.profiles[0].timezone = "Pacific/Honolulu";
    seedBeach({ id: BEACH_2, timezone: "America/Los_Angeles" });

    await GET(makeRequest());

    expect(mockGetUtcDayBounds).toHaveBeenCalledWith("2026-10-09", "America/Los_Angeles");
    expect(store.queueUpserts).toHaveLength(1);
    expect(store.queueUpserts[0].alert_date).toBe("2026-10-09");
  });

  it("dedupes using each rule's date when fallback timezones choose different days", async () => {
    seedSurfDay("Pacific/Honolulu", "2026-10-08T18:00:00Z", "2026-10-08T16:30:00Z");
    jest.setSystemTime(new Date("2026-10-09T01:00:00Z"));
    store.profiles[0].home_beach_id = null;
    seedRule({ id: "rule-2", beach_id: BEACH_2 });
    seedBeach({ id: BEACH_2, timezone: "America/Los_Angeles" });
    store.deliveries.push(
      { user_id: USER_A, beach_id: BEACH_1, alert_date: "2026-10-09" },
      { user_id: USER_A, beach_id: BEACH_2, alert_date: "2026-10-09" },
    );

    const res = await GET(makeRequest());

    await expect(res.json()).resolves.toMatchObject({ evaluated: 1, queued: 1, errors: 0 });
    expect(mockGetUtcDayBounds).toHaveBeenCalledWith("2026-10-08", "Pacific/Honolulu");
    expect(store.queueUpserts).toHaveLength(1);
    expect(store.queueUpserts[0]).toMatchObject({ beach_id: BEACH_1, alert_date: "2026-10-08" });
  });

  it("suppresses a Hawaii rule already delivered on its upcoming surf day", async () => {
    seedSurfDay("Pacific/Honolulu", "2026-10-09T18:00:00Z", "2026-10-09T16:30:00Z");
    store.deliveries.push({ user_id: USER_A, beach_id: BEACH_1, alert_date: "2026-10-09" });

    const res = await GET(makeRequest());

    await expect(res.json()).resolves.toMatchObject({ evaluated: 0, queued: 0, errors: 0 });
    expect(store.queueUpserts).toHaveLength(0);
    expect(mockFindMatchingWindows).not.toHaveBeenCalled();
  });

  it.each([false, true])("uses the upcoming date for watched-call updates (post-window: %s)", async (postWindow) => {
    seedSurfDay("Pacific/Honolulu", "2026-10-09T18:00:00Z", "2026-10-09T16:30:00Z");
    const windowStart = postWindow ? "2026-10-08T18:00:00Z" : "2026-10-09T18:00:00Z";
    const windowEnd = postWindow ? "2026-10-08T20:00:00.000Z" : "2026-10-09T20:00:00.000Z";
    store.rules[0].preset_type = "watched_call";
    store.rules[0].conditions.watched_call = {
      version: 1, recommendationId: "recommendation-1", sourceSurface: "home_hero", mode: "best",
      beachId: BEACH_1, windowStart, windowEnd, forecastAt: windowStart,
      recommendationState: "ready_today", conditionScore: 82, personalMatchScore: 76,
      overallScore: 80, reasonType: "forecast_conditions", dedupeKey: "watched-call.v1:recommendation-1",
    };

    const res = await GET(makeRequest());

    await expect(res.json()).resolves.toMatchObject({ evaluated: 1, queued: 1, errors: 0 });
    expect(store.queueUpserts).toHaveLength(1);
    expect(store.queueUpserts[0]).toMatchObject({
      alert_date: "2026-10-09",
      conditions_snapshot: { alert_type: "watched_call_update", payload: { category: postWindow ? "post_window" : "still_on" } },
    });
  });
});

describe("condition-alert-evaluate — A4.2 flat queries", () => {
  const routeSource = readFileSync("app/api/cron/condition-alert-evaluate/route.ts", "utf8");

  it("uses the API wrapper barrel for cron request validation", () => {
    expect(routeSource).not.toContain("@/lib/api-utils");
    expect(routeSource).toContain("@/lib/middleware/api-wrappers");
    expect(routeSource).toContain("withCronOutcome");
    expect(routeSource).toContain('unit: "alerts_queued"');
  });

  it("1. happy path: 1 rule + matching forecast window => upserts 1 alert_queue row", async () => {
    seedRule();
    seedProfile();
    seedBeach();
    seedForecast();
    seedMatchingWindow(0.73);

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.evaluated).toBe(1);
    expect(body.matched).toBe(1);
    expect(body.queued).toBeGreaterThanOrEqual(1);
    expect(body.status).toBe("ok");
    expect(body.skipped_by_reason).toEqual({
      hold_state_unavailable: 0,
      major_event_hold: 0,
      water_quality_hold: 0,
    });
    expect(body.errors).toBe(0);

    expect(store.queueUpserts).toHaveLength(1);
    expect(store.queueUpserts[0]).toMatchObject({
      user_id: USER_A,
      rule_id: RULE_1,
      beach_id: BEACH_1,
      alert_date: expect.any(String),
      window_start: "2026-04-26T14:00:00Z",
      window_end: "2026-04-26T16:00:00Z",
      best_hour: "2026-04-26T15:00:00Z",
      best_score: 0.73,
      conditions_snapshot: { wave_height: 3.5 },
    });
    expect(mockSelectBestWindow).not.toHaveBeenCalled();
    expect(mockComputeSurfCall).not.toHaveBeenCalled();

    // last_matched_at must be stamped
    expect(store.ruleUpdates).toHaveLength(1);
    expect(store.ruleUpdates[0].id).toBe(RULE_1);
    expect(typeof store.ruleUpdates[0].last_matched_at).toBe("string");

    expect(mockResolveNotificationMajorEventHold).toHaveBeenCalledWith({
      eventId: `condition-alert-evaluate:${RULE_1}:2026-04-26T14:00:00Z`,
      type: "forecast_alert",
      payload: {
        beach_id: BEACH_1,
        configured_beach_id: BEACH_1,
        forecast_at: "2026-04-26T15:00:00Z",
        policy_context: {
          kind: "positive_session_recommendation",
          beach_id: BEACH_1,
          starts_at: "2026-04-26T14:00:00Z",
          ends_at: "2026-04-26T16:00:00Z",
        },
      },
      profileExperience: "beginner",
    });
  });

  it("reports unavailable hold state by reason and degrades when every match is suppressed", async () => {
    seedRule();
    seedProfile();
    seedBeach();
    seedForecast();
    seedMatchingWindow();
    mockResolveNotificationMajorEventHold.mockResolvedValueOnce({
      status: "suppressed",
      reasonCode: "hold_state_unavailable",
      auditCode: "major_event_hold",
      candidate: null,
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({
      status: "degraded",
      matched: 1,
      queued: 0,
      skipped: 1,
      skipped_by_reason: {
        hold_state_unavailable: 1,
        major_event_hold: 0,
      },
    });
    expect(store.queueUpserts).toHaveLength(0);
    expect(store.ruleUpdates).toHaveLength(0);
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      expect.stringContaining("Suppressed matched alert window"),
      expect.objectContaining({ reason_code: "hold_state_unavailable" }),
    );
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      expect.stringContaining("Matched alert windows dropped without a safety hold"),
      expect.objectContaining({ matched: 1, queued: 0 }),
    );
  });

  it("preserves active major-event hold suppression without degrading the run", async () => {
    seedRule();
    seedProfile();
    seedBeach();
    seedForecast();
    seedMatchingWindow();
    mockResolveNotificationMajorEventHold.mockResolvedValueOnce({
      status: "suppressed",
      reasonCode: "major_event_hold",
      auditCode: "major_event_hold",
      candidate: null,
    });

    // A real safety hold suppressing every match is the hold system working as
    // designed — it must NOT page as a failure, or big-swell days alarm falsely.
    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      status: "ok",
      matched: 1,
      queued: 0,
      skipped: 1,
      skipped_by_reason: {
        hold_state_unavailable: 0,
        major_event_hold: 1,
      },
    });
    expect(store.queueUpserts).toHaveLength(0);
    expect(store.ruleUpdates).toHaveLength(0);
    expect(consoleWarnSpy).not.toHaveBeenCalledWith(
      expect.stringContaining("Matched alert windows dropped without a safety hold"),
      expect.anything(),
    );
  });

  it("2. empty rules: 0 enabled rules => no DB writes after rules query, message returned", async () => {
    // No rules seeded — rules store stays empty.

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.message).toBe("No rules to evaluate");
    // The early-return spreads `result` which includes queued:0 — confirm it's 0.
    expect(body.queued).toBe(0);

    // No queue upserts, no rule updates
    expect(store.queueUpserts).toHaveLength(0);
    expect(store.ruleUpdates).toHaveLength(0);
  });

  it.each([
    ["ON", true, 5],
    ["OFF", false, 3],
  ])("founding access %s sets a free user's delivery cap", async (_name, switchOn, evaluated) => {
    mockGetFoundingAccessSettings.mockResolvedValue({ enabled: switchOn, accountsCreatedBefore: null });
    mockResolveEntitlement.mockImplementation(
      (_userId: string, _row: unknown, foundingAccess: boolean) => (foundingAccess ? "premium" : "free"),
    );
    for (let i = 1; i <= 5; i++) {
      seedRule({ id: `00000000-0000-0000-0000-0000000000c${i}`, created_at: `2026-04-0${i}T00:00:00Z` });
    }
    seedProfile();
    seedBeach();
    seedForecast();

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(body.evaluated).toBe(evaluated);
    expect(mockGetFoundingAccessSettings).toHaveBeenCalledTimes(1);
    expect(mockResolveEntitlement).toHaveBeenCalledWith(USER_A, null, switchOn);
    // Delivery caps the rule count only. Presets are gated at creation, so the
    // premium glass_off preset still delivers on the free tier, as for a lapsed Pro user today.
    expect(store.rules.every((rule) => rule.preset_type === "glass_off")).toBe(true);
  });

  it.each([
    ["before", "2026-11-20T10:00:00Z", true, 5],
    ["after", "2026-12-09T05:00:00Z", false, 3],
  ])("signup cutoff: an account made %s the cutoff (%s) gets founding caps = %s", async (_when, createdAt, founding, evaluated) => {
    const profileSelects: string[] = [];
    mockSupabase.from.mockImplementation((table: string) => {
      const chain = mockFrom(table);
      if (table === "profiles") {
        chain.select.mockImplementation((columns: string) => {
          profileSelects.push(columns);
          return chain;
        });
      }
      return chain;
    });
    mockGetFoundingAccessSettings.mockResolvedValue({
      enabled: true,
      accountsCreatedBefore: new Date("2026-12-09T02:00:00Z"),
    });
    mockResolveEntitlement.mockImplementation(
      (_userId: string, _row: unknown, foundingAccess: boolean) => (foundingAccess ? "premium" : "free"),
    );
    for (let i = 1; i <= 5; i++) {
      seedRule({ id: `00000000-0000-0000-0000-0000000000c${i}`, created_at: `2026-04-0${i}T00:00:00Z` });
    }
    seedProfile({ created_at: createdAt });
    seedBeach();
    seedForecast();

    const res = await GET(makeRequest());
    const body = await res.json();

    expect(body.evaluated).toBe(evaluated);
    // A real select returns only the named columns, so the cutoff needs created_at named.
    expect(profileSelects.some((columns) => columns.split(/,\s*/).includes("created_at"))).toBe(true);
    expect(mockResolveEntitlement).toHaveBeenCalledWith(USER_A, null, founding);
  });

  it("2b. excludes similarity_match rules from the generic condition evaluator", async () => {
    seedRule({
      name: "Conditions like your best sessions",
      preset_type: "similarity_match",
      conditions: {},
    });
    seedProfile();
    seedBeach();
    seedForecast();
    seedMatchingWindow();

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.evaluated).toBe(0);
    expect(body.matched).toBe(0);
    expect(body.queued).toBe(0);
    expect(mockFindMatchingWindows).not.toHaveBeenCalled();
    expect(store.queueUpserts).toHaveLength(0);
    expect(store.ruleUpdates).toHaveLength(0);
  });

  it("2c. includes custom condition rules with null preset_type", async () => {
    seedRule({
      name: "Watch custom conditions",
      preset_type: null,
    });
    seedProfile();
    seedBeach();
    seedForecast();
    seedMatchingWindow();

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.evaluated).toBe(1);
    expect(body.matched).toBe(1);
    expect(body.queued).toBe(1);
    expect(mockFindMatchingWindows).toHaveBeenCalledTimes(1);
    expect(store.queueUpserts).toHaveLength(1);
    expect(store.ruleUpdates).toHaveLength(1);
  });

  it("3. missing profile: rule exists but profile lookup returns empty => errors++ and route does not crash", async () => {
    seedRule();
    // No profile seeded — profilesById.get(USER_A) will be undefined.
    seedBeach();

    const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET(makeRequest());
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining("No profile found for user")
    );
    consoleErrorSpy.mockRestore();

    expect(res.status).toBe(200);

    const body = await res.json();
    // Route should complete without crashing and increment errors for the rule
    // where no profile was found.
    expect(body.errors).toBeGreaterThanOrEqual(1);
    // No queue writes since the rule was skipped.
    expect(store.queueUpserts).toHaveLength(0);
  });

  it("4. existing delivery for today: rules for that beach are skipped", async () => {
    seedRule();
    seedProfile();
    seedBeach();
    seedForecast();
    seedMatchingWindow();

    // Put another beach first so a one-row query would miss BEACH_1 and queue
    // it again. The evaluator must load every delivered beach for the day.
    store.deliveries.push(
      {
        id: "00000000-0000-0000-0000-000000000098",
        user_id: USER_A,
        beach_id: BEACH_2,
        alert_date: "2026-04-26",
        channel: "email",
      },
      {
        id: "00000000-0000-0000-0000-000000000099",
        user_id: USER_A,
        beach_id: BEACH_1,
        alert_date: "2026-04-26",
        channel: "email",
      },
    );

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    const body = await res.json();
    // evaluated stays 0 because we never enter the inner rule loop
    expect(body.queued).toBe(0);
    // No queue upserts, no rule updates
    expect(store.queueUpserts).toHaveLength(0);
    expect(store.ruleUpdates).toHaveLength(0);
  });

  it("does not let generic beach delivery dedupe suppress a watched-call update", async () => {
    seedRule({
      preset_type: "watched_call",
      conditions: {
        swell_height_min: 2,
        watched_call: {
          version: 1,
          recommendationId: "recommendation-1",
          sourceSurface: "home_hero",
          mode: "best",
          beachId: BEACH_1,
          windowStart: "2026-04-26T14:00:00Z",
          windowEnd: "2026-04-26T16:00:00Z",
          forecastAt: "2026-04-26T10:00:00Z",
          recommendationState: "ready_today",
          conditionScore: 82,
          personalMatchScore: 76,
          overallScore: 80,
          reasonType: "forecast_conditions",
          dedupeKey: "watched-call.v1:recommendation-1",
        },
      },
    });
    seedProfile();
    seedBeach();
    seedForecast();
    seedMatchingWindow(0.81);
    store.deliveries.push({ user_id: USER_A, beach_id: BEACH_1, alert_date: "2026-04-26" });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ evaluated: 1, queued: 1 });
    expect(store.queueUpserts[0]).toMatchObject({
      conditions_snapshot: {
        alert_type: "watched_call_update",
        payload: { category: "still_on", recommendation_id: "recommendation-1" },
      },
    });
  });

  it("feeds a materially stronger discovery candidate into the watched-call evaluator", async () => {
    seedRule({
      preset_type: "watched_call",
      conditions: {
        swell_height_min: 2,
        watched_call: {
          version: 1,
          recommendationId: "recommendation-1",
          sourceSurface: "home_hero",
          mode: "best",
          beachId: BEACH_1,
          windowStart: "2026-04-26T14:00:00Z",
          windowEnd: "2026-04-26T16:00:00Z",
          forecastAt: "2026-04-26T10:00:00Z",
          recommendationState: "ready_today",
          conditionScore: 80,
          personalMatchScore: 70,
          overallScore: 80,
          reasonType: "forecast_conditions",
          dedupeKey: "watched-call.v1:recommendation-1",
        },
      },
    });
    seedProfile();
    seedBeach();
    seedForecast();
    seedMatchingWindow(0.81);
    mockDiscoverSurfSpots.mockResolvedValueOnce({
      recommendations: [{
        recommendationId: "nearby-1",
        beach: { id: BEACH_2, name: "Nearby Beach" },
        window: {
          start: new Date("2026-04-26T14:30:00Z"),
          end: new Date("2026-04-26T16:30:00Z"),
        },
        forecast: { forecast_at: "2026-04-26T12:00:00Z" },
        score: 95,
        recommendationLabel: "Worth it",
        similarity: { state: "ready", score: 8.5 },
      }],
    });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(store.queueUpserts[0]).toMatchObject({
      beach_id: BEACH_2,
      conditions_snapshot: {
        alert_type: "watched_call_update",
        payload: { category: "better_nearby", recommendation_id: "nearby-1" },
      },
    });
  });

  it("retires a terminal watched call after an in-window session suppresses post-window delivery", async () => {
    seedRule({
      preset_type: "watched_call",
      conditions: {
        watched_call: {
          version: 1,
          recommendationId: "recommendation-1",
          sourceSurface: "beach_detail",
          mode: "beach-detail",
          beachId: BEACH_1,
          windowStart: "2026-04-26T09:00:00Z",
          windowEnd: "2026-04-26T10:00:00Z",
          forecastAt: "2026-04-26T07:00:00Z",
          recommendationState: "ready_today",
          conditionScore: 82,
          personalMatchScore: 76,
          overallScore: 80,
          reasonType: "forecast_conditions",
          dedupeKey: "watched-call.v1:recommendation-1",
        },
      },
    });
    seedProfile();
    seedBeach();
    store.sessions.push({ id: "session-1", status: "completed" });

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(store.queueUpserts).toHaveLength(0);
    expect(store.ruleUpdates).toContainEqual({ id: RULE_1, enabled: false });
  });

  it("queues a post-window watched-call update with the rule id the push schema requires", async () => {
    seedRule({
      preset_type: "watched_call",
      conditions: {
        watched_call: {
          version: 1,
          recommendationId: "recommendation-1",
          sourceSurface: "beach_detail",
          mode: "beach-detail",
          beachId: BEACH_1,
          windowStart: "2026-04-26T09:00:00Z",
          windowEnd: "2026-04-26T10:00:00Z",
          forecastAt: "2026-04-26T07:00:00Z",
          recommendationState: "ready_today",
          conditionScore: 82,
          personalMatchScore: 76,
          overallScore: 80,
          reasonType: "forecast_conditions",
          dedupeKey: "watched-call.v1:recommendation-1",
        },
      },
    });
    seedProfile();
    seedBeach();

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(store.queueUpserts).toHaveLength(1);
    expect(store.queueUpserts[0]).toMatchObject({
      conditions_snapshot: {
        alert_type: "watched_call_update",
        payload: { category: "post_window", alert_rule_id: RULE_1 },
      },
    });
    const { payload } = store.queueUpserts[0].conditions_snapshot as { payload: unknown };
    const validatePayload = getRegistryEntry("watched_call_update").validatePayload;
    expect(typeof validatePayload).toBe("function");
    expect(() =>
      validatePayload!({
        ...(payload as Record<string, unknown>),
        queue_items: [{ queue_id: "queue-1", rule_id: RULE_1 }],
      }),
    ).not.toThrow();
  });

  it("treats alert delivery dedupe lookup failures as errors instead of queueing duplicates", async () => {
    seedRule();
    seedProfile();
    seedBeach();
    seedForecast();
    seedMatchingWindow();
    store.deliveriesError = new Error("dedupe lookup failed");

    const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET(makeRequest());
    consoleErrorSpy.mockRestore();

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.errors).toBe(1);
    expect(body.queued).toBe(0);
    expect(store.queueUpserts).toHaveLength(0);
  });

  it("counts forecast lookup failures as errors instead of silently skipping alerts", async () => {
    seedRule();
    seedProfile();
    seedBeach();
    store.forecastsError = new Error("forecast lookup failed");

    const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET(makeRequest());
    consoleErrorSpy.mockRestore();

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.evaluated).toBe(1);
    expect(body.errors).toBe(1);
    expect(body.queued).toBe(0);
    expect(store.queueUpserts).toHaveLength(0);
  });

  it("queues the matched condition window instead of a separate surf-call window", async () => {
    seedRule();
    seedProfile();
    seedBeach();
    seedForecast();
    mockFindMatchingWindows.mockReturnValueOnce([
      {
        rule_id: RULE_1,
        rule_name: "Test Rule",
        beach_id: BEACH_1,
        beach_name: "Test Beach",
        beach_timezone: "America/Los_Angeles",
        window_start: "2026-04-26T15:00:00Z",
        window_end: "2026-04-26T16:00:00Z",
        best_hour: "2026-04-26T15:00:00Z",
        best_score: 0.9,
        conditions_snapshot: { wave_height: 3.5, wind_speed: 5 },
        notify_email: true,
        notify_push: false,
      },
    ]);
    mockSelectBestWindow.mockReturnValueOnce({
      start: new Date("2026-04-27T00:00:00Z"),
      end: new Date("2026-04-27T01:00:00Z"),
      peakTime: new Date("2026-04-27T00:00:00Z"),
    });
    mockComputeSurfCall.mockReturnValueOnce({
      bestWindowStart: "2026-04-27T00:00:00.000Z",
      bestWindowEnd: "2026-04-27T01:00:00.000Z",
      peakTime: "2026-04-27T00:00:00.000Z",
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.queued).toBe(1);
    expect(store.queueUpserts).toHaveLength(1);
    expect(store.queueUpserts[0]).toMatchObject({
      window_start: "2026-04-26T15:00:00Z",
      window_end: "2026-04-26T16:00:00Z",
      best_hour: "2026-04-26T15:00:00Z",
      best_score: 0.9,
      conditions_snapshot: { wave_height: 3.5, wind_speed: 5 },
    });
    expect(mockSelectBestWindow).not.toHaveBeenCalled();
    expect(mockComputeSurfCall).not.toHaveBeenCalled();
  });

  it("does not queue a matched window removed by daylight filtering", async () => {
    seedRule();
    seedProfile();
    seedBeach();
    seedForecast();
    mockFilterToDaylight.mockReturnValueOnce([]);
    mockFindMatchingWindows.mockReturnValueOnce([
      {
        rule_id: RULE_1,
        rule_name: "Test Rule",
        beach_id: BEACH_1,
        beach_name: "Test Beach",
        beach_timezone: "America/Los_Angeles",
        window_start: "2026-04-27T03:00:00Z",
        window_end: "2026-04-27T04:00:00Z",
        best_hour: "2026-04-27T03:00:00Z",
        best_score: 0.9,
        conditions_snapshot: { wave_height: 3.5 },
        notify_email: true,
        notify_push: false,
      },
    ]);

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.queued).toBe(0);
    expect(mockFindMatchingWindows).not.toHaveBeenCalled();
    expect(store.queueUpserts).toHaveLength(0);
  });
});

// Surfability gate: ensures rules that match user-authored conditions still get
// suppressed when the day is genuinely unsurfable (max wave below the
// break-type minimum or window shorter than 30 min). The gate uses
// getMinRideable from lib/utils/surf-call-logic, which keys off the canonical
// normalized break_type values ("beach", "reef", "point").
describe("condition-alert-evaluate — surfability gate", () => {
  /**
   * Helper: build a window covering [startISO, endISO] and seed
   * findMatchingWindows to return it. The snapshot's wave_height controls
   * the "best-scoring hour" — we test on the MAX wave across the window
   * separately by varying store.forecasts.
   */
  function seedWindow(opts: {
    startISO: string;
    endISO: string;
    snapshotWaveHeight: number;
  }) {
    mockFindMatchingWindows.mockReturnValueOnce([
      {
        rule_id: RULE_1,
        rule_name: "Test Rule",
        beach_id: BEACH_1,
        beach_name: "Test Beach",
        beach_timezone: "America/Los_Angeles",
        window_start: opts.startISO,
        window_end: opts.endISO,
        best_hour: opts.startISO,
        best_score: 0.9,
        conditions_snapshot: { wave_height: opts.snapshotWaveHeight },
        notify_email: true,
        notify_push: false,
      },
    ]);
  }

  /** Helper: seed an enhanced_forecasts row at a specific time + height. */
  function pushForecast(forecastAt: string, waveHeightFt: number) {
    store.forecasts.push({
      forecast_at: forecastAt,
      wave_height: String(waveHeightFt),
      wave_period: "10s",
      wave_direction: "W",
      swell_1_height: String(waveHeightFt),
      swell_1_period: "10s",
      swell_1_direction: "270",
      wind_speed: "5 mph",
      wind_direction_deg: 270,
      tide_height: "2.0",
      tide_status: "rising",
    });
  }

  it("uses 2.0ft minimum for legacy break_type 'reef break' (regression for the legacy keys)", async () => {
    seedRule();
    seedProfile();
    seedBeach({ break_type: "reef break" }); // legacy two-word form
    pushForecast("2026-04-26T14:00:00Z", 1.7);
    seedWindow({
      startISO: "2026-04-26T14:00:00Z",
      endISO: "2026-04-26T15:00:00Z",
      snapshotWaveHeight: 1.7,
    });

    const res = await GET(makeRequest());
    const body = await res.json();
    expect(body.queued).toBe(0);
    expect(body.skipped_unsurfable).toBe(1);
  });

  it("gates a range forecast on its upper bound, not its midpoint", async () => {
    seedRule();
    seedProfile();
    seedBeach({ break_type: "reef" });
    // "1-2.5 ft": midpoint 1.75 is below the 2.0ft reef minimum, but the upper
    // bound clears it, so the alert must still queue.
    pushForecast("2026-04-26T14:00:00Z", 1);
    store.forecasts[store.forecasts.length - 1].wave_height = "1-2.5 ft";
    seedWindow({
      startISO: "2026-04-26T14:00:00Z",
      endISO: "2026-04-26T15:00:00Z",
      snapshotWaveHeight: 1,
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.skipped_unsurfable).toBe(0);
    expect(body.queued).toBe(1);
  });

  it("uses 2.0ft minimum for canonical break_type 'reef' (not the 1.5ft default)", async () => {
    seedRule();
    seedProfile();
    seedBeach({ break_type: "reef" });
    // Forecast hour at 14:00Z with 1.7ft — above the 1.5ft default but below
    // the 2.0ft reef minimum. If the gate falls back to 1.5ft (the bug we
    // fixed), this would queue.
    pushForecast("2026-04-26T14:00:00Z", 1.7);
    seedWindow({
      startISO: "2026-04-26T14:00:00Z",
      endISO: "2026-04-26T15:00:00Z",
      snapshotWaveHeight: 1.7,
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.queued).toBe(0);
    expect(body.skipped_unsurfable).toBe(1);
    expect(store.queueUpserts).toHaveLength(0);
  });

  it("low-wave skip: max wave below break-type minimum suppresses the window", async () => {
    seedRule();
    seedProfile();
    seedBeach({ break_type: "beach" }); // 1.5ft minimum
    pushForecast("2026-04-26T14:00:00Z", 1.0);
    pushForecast("2026-04-26T15:00:00Z", 1.2);
    seedWindow({
      startISO: "2026-04-26T14:00:00Z",
      endISO: "2026-04-26T15:00:00Z",
      snapshotWaveHeight: 1.2,
    });

    const res = await GET(makeRequest());
    const body = await res.json();
    expect(body.queued).toBe(0);
    expect(body.skipped_unsurfable).toBe(1);
  });

  it("short-window skip: window shorter than 30 min suppresses regardless of wave size", async () => {
    seedRule();
    seedProfile();
    seedBeach({ break_type: "beach" });
    pushForecast("2026-04-26T14:00:00Z", 4.0);
    seedWindow({
      startISO: "2026-04-26T14:00:00Z",
      endISO: "2026-04-26T14:15:00Z", // 15 min
      snapshotWaveHeight: 4.0,
    });

    const res = await GET(makeRequest());
    const body = await res.json();
    expect(body.queued).toBe(0);
    expect(body.skipped_unsurfable).toBe(1);
  });

  it("mixed window kept: best-scoring hour is below min but a later hour is rideable", async () => {
    seedRule();
    seedProfile();
    seedBeach({ break_type: "beach" }); // 1.5ft minimum
    // 14:00 = 1.2ft (clean glassy hour, scores best — would suppress under
    // the prior best-hour-only gate). 15:00 = 2.4ft (rideable).
    pushForecast("2026-04-26T14:00:00Z", 1.2);
    pushForecast("2026-04-26T15:00:00Z", 2.4);
    // The finder ends a window one hour after its last hour, so hours 14 and 15 make 14–16.
    seedWindow({
      startISO: "2026-04-26T14:00:00Z",
      endISO: "2026-04-26T16:00:00Z",
      snapshotWaveHeight: 1.2, // best-scoring hour from window-finder
    });

    const res = await GET(makeRequest());
    const body = await res.json();
    expect(body.queued).toBeGreaterThanOrEqual(1);
    expect(body.skipped_unsurfable).toBe(0);
    expect(store.queueUpserts).toHaveLength(1);
  });

  it("range-string wave_height: uses the max of '1-2ft' (2), not parseFloat's first number (1)", async () => {
    seedRule();
    seedProfile();
    seedBeach({ break_type: "beach" }); // 1.5ft minimum
    // Raw DB row stores a range string. parseFloat("1-2ft") = 1, which would
    // false-suppress this window (1 < 1.5). The gate must extract max = 2.
    store.forecasts.push({
      forecast_at: "2026-04-26T14:00:00Z",
      wave_height: "1-2ft",
      wave_period: "10s",
      wave_direction: "W",
      swell_1_height: "1.5",
      swell_1_period: "10s",
      swell_1_direction: "270",
      wind_speed: "5 mph",
      wind_direction_deg: 270,
      tide_height: "2.0",
      tide_status: "rising",
    });
    seedWindow({
      startISO: "2026-04-26T14:00:00Z",
      endISO: "2026-04-26T15:00:00Z",
      snapshotWaveHeight: 1.5,
    });

    const res = await GET(makeRequest());
    const body = await res.json();
    expect(body.queued).toBeGreaterThanOrEqual(1);
    expect(body.skipped_unsurfable).toBe(0);
  });

  it("single-hour window from findMatchingWindows is treated as 60-min, not 0-min", async () => {
    // Bypass the mock to exercise the real findMatchingWindows so the
    // window_end-as-last-hour-plus-1h semantic is end-to-end.
    mockFindMatchingWindows.mockReset();
    const realWindowFinder = jest.requireActual<typeof import("@/lib/alerts/window-finder")>(
      "@/lib/alerts/window-finder",
    );
    mockFindMatchingWindows.mockImplementation(realWindowFinder.findMatchingWindows);

    seedRule({ conditions: { swell_height_min: 2 } });
    seedProfile();
    seedBeach({ break_type: "beach" });
    // Single forecast hour that matches the rule (height >= 2). Without the
    // 60-min interval fix, the real findMatchingWindows would emit a window
    // with start === end, and the gate would suppress as too short.
    pushForecast("2026-04-26T14:00:00Z", 3.0);

    const res = await GET(makeRequest());
    const body = await res.json();
    expect(body.queued).toBeGreaterThanOrEqual(1);
    expect(body.skipped_unsurfable).toBe(0);
  });

  it("fail-open: when no forecast hours have wave_height, the window is kept", async () => {
    seedRule();
    seedProfile();
    seedBeach({ break_type: "beach" });
    // Push forecast hours with null wave_height — gate has no samples to judge.
    store.forecasts.push({
      forecast_at: "2026-04-26T14:00:00Z",
      wave_height: null,
      wave_period: "10s",
      wave_direction: null,
      swell_1_height: null,
      swell_1_period: "10s",
      swell_1_direction: "270",
      wind_speed: "5 mph",
      wind_direction_deg: 270,
      tide_height: "2.0",
      tide_status: "rising",
    });
    seedWindow({
      startISO: "2026-04-26T14:00:00Z",
      endISO: "2026-04-26T15:00:00Z",
      snapshotWaveHeight: 0,
    });

    const res = await GET(makeRequest());
    const body = await res.json();
    expect(body.queued).toBeGreaterThanOrEqual(1);
    expect(body.skipped_unsurfable).toBe(0);
  });
});

describe("condition-alert-evaluate — hourly windows (ALERT_HOURLY_WINDOWS)", () => {
  afterEach(() => {
    delete process.env.ALERT_HOURLY_WINDOWS_ENABLED;
    delete process.env.ALERT_HOURLY_WINDOWS_USER_ALLOWLIST;
  });

  function seedThreeHourlyPair(): void {
    seedForecast(); // 14Z, row tide 2.1
    store.forecasts.push({ ...store.forecasts[0], forecast_at: "2026-04-26T17:00:00Z", tide_height: "3.0" });
  }

  it("expands an allowlisted owner's forecast to hourly and reads NOAA tide", async () => {
    process.env.ALERT_HOURLY_WINDOWS_ENABLED = "true";
    process.env.ALERT_HOURLY_WINDOWS_USER_ALLOWLIST = USER_A;
    seedRule(); seedProfile(); seedBeach(); seedThreeHourlyPair();
    store.tides.push({ beach_id: BEACH_1, ts: "2026-04-26T15:00:00Z", tide_ft: 2.5, tide_height_m: 0.762, source: "noaa", station_id: "S", created_at: "2026-04-25T04:00:00Z" });

    await GET(makeRequest());

    const hours = mockFilterToDaylight.mock.calls[0][0];
    expect(hours.map((h: any) => new Date(h.forecast_at).toISOString())).toEqual([
      "2026-04-26T14:00:00.000Z", "2026-04-26T15:00:00.000Z", "2026-04-26T16:00:00.000Z", "2026-04-26T17:00:00.000Z",
    ]);
    // Row interpolation would give 2.4; the NOAA sample wins.
    expect(hours[1].tide_height).toBeCloseTo(2.5, 5);
  });

  it("keeps the 3-hourly rows for an owner outside the allowlist", async () => {
    process.env.ALERT_HOURLY_WINDOWS_ENABLED = "true";
    process.env.ALERT_HOURLY_WINDOWS_USER_ALLOWLIST = "someone-else";
    seedRule(); seedProfile(); seedBeach(); seedThreeHourlyPair();

    await GET(makeRequest());

    expect(mockFilterToDaylight.mock.calls[0][0]).toHaveLength(2);
  });
});

// Evaluate has no beach-skill veto of its own (deliver runs the canonical
// engine). Its only skill input is the hold gate, so these tests pin the
// skill that each hold call receives.
describe("condition-alert-evaluate — skill-aware go checks (SKILL_AWARE_GO_CHECKS)", () => {
  const OTHER_USER = "00000000-0000-0000-0000-0000000000ff";

  afterEach(() => {
    delete process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
    delete process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;
  });

  function holdSkills(): unknown[] {
    return mockResolveNotificationMajorEventHold.mock.calls.map(
      ([input]) => (input as { profileExperience: unknown }).profileExperience,
    );
  }

  async function runMatchedWindow(args: {
    experienceLevel: string | null;
    beachSkill: string;
  }): Promise<{ queued: number }> {
    seedRule();
    seedProfile({ experience_level: args.experienceLevel });
    seedBeach({ skill_level: args.beachSkill });
    seedForecast();
    seedMatchingWindow(0.9);
    const res = await GET(makeRequest());
    expect(res.status).toBe(200);
    return res.json();
  }

  it.each(["advanced", "intermediate", "beginner-intermediate"])(
    "rates a flagged no-skill user as beginner in the matched-window hold at a %s beach",
    async (beachSkill) => {
      process.env.SKILL_AWARE_GO_CHECKS_ENABLED = "true";
      process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = USER_A;

      const body = await runMatchedWindow({ experienceLevel: null, beachSkill });

      expect(holdSkills()).toEqual(["beginner"]);
      // Evaluate still queues; deliver's canonical decision applies the beach-skill veto.
      expect(body.queued).toBe(1);
    },
  );

  it("rates a flagged no-skill user as beginner in the watched-call hold", async () => {
    process.env.SKILL_AWARE_GO_CHECKS_ENABLED = "true";
    process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = USER_A;
    seedRule({
      preset_type: "watched_call",
      conditions: {
        swell_height_min: 2,
        watched_call: {
          version: 1,
          recommendationId: "recommendation-1",
          sourceSurface: "home_hero",
          mode: "best",
          beachId: BEACH_1,
          windowStart: "2026-04-26T14:00:00Z",
          windowEnd: "2026-04-26T16:00:00Z",
          forecastAt: "2026-04-26T10:00:00Z",
          recommendationState: "ready_today",
          conditionScore: 82,
          personalMatchScore: 76,
          overallScore: 80,
          reasonType: "forecast_conditions",
          dedupeKey: "watched-call.v1:recommendation-1",
        },
      },
    });
    seedProfile({ experience_level: null });
    seedBeach({ skill_level: "advanced" });
    seedForecast();
    seedMatchingWindow(0.81);

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(store.queueUpserts).toHaveLength(1);
    expect(holdSkills()).toEqual(["beginner"]);
  });

  it.each([
    { name: "flag off", enabled: undefined, allowlist: undefined },
    { name: "flag on, user not allowlisted", enabled: "true", allowlist: OTHER_USER },
  ])("keeps the raw null skill when $name", async ({ enabled, allowlist }) => {
    if (enabled) process.env.SKILL_AWARE_GO_CHECKS_ENABLED = enabled;
    if (allowlist) process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = allowlist;

    const body = await runMatchedWindow({ experienceLevel: null, beachSkill: "advanced" });

    expect(holdSkills()).toEqual([null]);
    expect(body.queued).toBe(1);
  });

  it("keeps a known skill unchanged with the flag on", async () => {
    process.env.SKILL_AWARE_GO_CHECKS_ENABLED = "true";
    process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = USER_A;

    await runMatchedWindow({ experienceLevel: "advanced", beachSkill: "advanced" });

    expect(holdSkills()).toEqual(["advanced"]);
  });

  it("writes the same queue row for a defaulted user as with the flag off", async () => {
    await runMatchedWindow({ experienceLevel: null, beachSkill: "advanced" });
    const flagOffRows = store.queueUpserts.map(({ send_at: _sendAt, ...row }) => row);

    store.rules = [];
    store.profiles = [];
    store.beaches = [];
    store.forecasts = [];
    store.queueUpserts = [];
    process.env.SKILL_AWARE_GO_CHECKS_ENABLED = "true";
    process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = USER_A;
    await runMatchedWindow({ experienceLevel: null, beachSkill: "advanced" });
    const flagOnRows = store.queueUpserts.map(({ send_at: _sendAt, ...row }) => row);

    expect(flagOnRows).toHaveLength(1);
    expect(flagOnRows).toEqual(flagOffRows);
  });
});
