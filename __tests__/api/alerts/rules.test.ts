/** @jest-environment node */

import { readFileSync } from "node:fs";
import { join } from "node:path";

// NextResponse.json polyfill — jsdom doesn't ship Response.json().
if (typeof (globalThis as any).Response?.json !== "function") {
  (globalThis as any).Response.json = (data: any, init?: ResponseInit) =>
    new Response(JSON.stringify(data), {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(init?.headers || {}),
      },
    });
}

/**
 * Unit tests for /api/alerts/rules guards on auto-managed similarity_match rules.
 *
 * Server-side rejections (Plan V4 Agent 4):
 *   - POST: 409 if a similarity_match rule already exists for this user
 *     (regardless of auto_created_at). Prevents both manual dupes and a race
 *     with the auto-enable webhook.
 *   - DELETE: 403 if rule.auto_created_at IS NOT NULL AND preset_type='similarity_match'.
 *     User-created rules continue to delete fine.
 *   - PATCH: 403 on ANY field update to an auto-managed similarity_match rule
 *     (including enabled:false). Other rules unchanged.
 *
 * Strategy: mock `withAuth` to inject user/supabase, mock the supabase chain
 * via a per-table store. Mirrors `seed-default.test.ts`.
 */

const mockUser = { id: "user-1" };

// ---- Per-test mutable state ----

interface AlertRuleRow {
  id: string;
  user_id: string;
  beach_id: string;
  name: string;
  preset_type: string | null;
  conditions: Record<string, unknown>;
  notify_email: boolean;
  notify_push: boolean;
  enabled: boolean;
  auto_created_at: string | null;
  created_at: string;
  updated_at: string;
  beaches?: { name: string; slug: string | null; timezone: string };
}

interface ProfileRow {
  home_beach_id: string | null;
  experience_level?: string | null;
}

let mockProfile: ProfileRow = { home_beach_id: "beach-home" };
let mockProfileError: { message: string } | null = null;
let mockExistingRules: AlertRuleRow[] = [];
let mockExistingRulesError: { code: string; message: string } | null = null;
let mockUserEntitlementTier: "free" | "premium" = "premium";
// When set, the real getUserEntitlement and canCreateRule run against a failing user_entitlements read.
let mockEntitlementReadFails = false;
let mockEntitlementReads = 0;
let mockPersonalizationEligibility = {
  code: "PERSONALIZATION_UNLOCKED",
  canUsePersonalMatch: true,
  canUseRankedWindows: true,
  canCreatePersonalAlert: true,
  canDeliverPersonalAlert: true,
  source: "entitlement",
};

// Track inserts/updates/deletes so tests can assert side effects.
const insertSpy = jest.fn();
const updateSpy = jest.fn();
const deleteSpy = jest.fn();
const upsertSpy = jest.fn();

// ---- Mocks ----

jest.mock("@/lib/alerts/entitlements", () => ({
  CAPS: {
    free: { beaches: 1, rulesPerBeach: 3, totalRules: 3 },
    premium: { beaches: 10, rulesPerBeach: 5, totalRules: 50 },
  },
  getUserEntitlement: jest.fn(async (...args: unknown[]) =>
    mockEntitlementReadFails
      ? jest.requireActual("@/lib/alerts/entitlements").getUserEntitlement(...args)
      : mockUserEntitlementTier),
  // Always allow — we test the new guards here, not entitlement gating.
  canCreateRule: jest.fn((...args: unknown[]) =>
    mockEntitlementReadFails
      ? jest.requireActual("@/lib/alerts/entitlements").canCreateRule(...args)
      : { allowed: true }),
}));

jest.mock("@/lib/personalization/eligibility", () => ({
  PERSONALIZATION_UNLOCKED: "PERSONALIZATION_UNLOCKED",
  PERSONALIZATION_LOCKED: "PERSONALIZATION_LOCKED",
  BILLING_ISSUE_LOCKED: "BILLING_ISSUE_LOCKED",
  ENTITLEMENT_SYNCING: "ENTITLEMENT_SYNCING",
  BETA_ACCESS_NOT_ENABLED: "BETA_ACCESS_NOT_ENABLED",
  PERSONALIZATION_DISABLED: "PERSONALIZATION_DISABLED",
  ALERT_DELIVERY_PAUSED: "ALERT_DELIVERY_PAUSED",
  getPersonalizationEligibility: jest.fn(async () => mockPersonalizationEligibility),
}));

jest.mock("@/lib/middleware/api-wrappers", () => {
  const actual = jest.requireActual("@/lib/middleware/api-wrappers");

  // Build a minimal Supabase mock that supports the chains the routes use.
  function buildSupabase() {
    return {
      from(table: string) {
        if (table === "profiles") {
          return {
            select() {
              return {
                eq() {
                  return {
                    single: () =>
                      Promise.resolve({
                        data: mockProfileError ? null : mockProfile,
                        error: mockProfileError,
                      }),
                  };
                },
              };
            },
          };
        }

        if (table === "user_entitlements") {
          mockEntitlementReads += 1;
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({
                    data: null,
                    error: { code: "08006", message: "connection failure" },
                  }),
              }),
            }),
          };
        }

        if (table === "favorite_beaches") {
          return {
            upsert: (...args: unknown[]) => {
              upsertSpy(...args);
              return Promise.resolve({ data: null, error: null });
            },
          };
        }

        if (table === "alert_rules") {
          return {
            // SELECT chain — used by POST to count existing rules and by
            // DELETE/PATCH to load the rule for ownership + auto-managed check.
            select(_cols: string) {
              return {
                eq(col: string, val: string) {
                  // For POST: .eq("user_id", user.id) returns an awaitable list
                  if (col === "user_id") {
                    const result = mockExistingRulesError
                      ? { data: null, error: mockExistingRulesError }
                      : {
                          data: mockExistingRules.filter(
                            (r) => r.user_id === val
                          ),
                          error: null,
                        };
                    return {
                      then: (resolve: any) => resolve(result),
                      order: () => Promise.resolve(result),
                    };
                  }
                  // For DELETE/PATCH: .eq("id", ruleId).single()
                  if (col === "id") {
                    const rule = mockExistingRules.find((r) => r.id === val);
                    return {
                      single: () =>
                        Promise.resolve(
                          rule
                            ? { data: rule, error: null }
                            : {
                                data: null,
                                error: {
                                  code: "PGRST116",
                                  message: "Not found",
                                },
                              }
                        ),
                      // PATCH/DELETE may chain further .eq before terminal
                      eq() {
                        return {
                          single: () =>
                            Promise.resolve(
                              rule
                                ? { data: rule, error: null }
                                : {
                                    data: null,
                                    error: {
                                      code: "PGRST116",
                                      message: "Not found",
                                    },
                                  }
                            ),
                        };
                      },
                    };
                  }
                  return { then: (r: any) => r({ data: [], error: null }) };
                },
              };
            },
            insert(payload: Record<string, unknown>) {
              insertSpy(payload);
              const inserted: AlertRuleRow = {
                id: "rule-new",
                user_id: String(payload.user_id),
                beach_id: String(payload.beach_id),
                name: String(payload.name),
                preset_type: (payload.preset_type as string) ?? null,
                conditions:
                  (payload.conditions as Record<string, unknown>) ?? {},
                notify_email: payload.notify_email !== false,
                notify_push: payload.notify_push === true,
                enabled: true,
                auto_created_at: (payload.auto_created_at as string) ?? null,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              };
              mockExistingRules.push(inserted);
              return {
                select() {
                  return {
                    single: () =>
                      Promise.resolve({ data: inserted, error: null }),
                  };
                },
              };
            },
            update(payload: Record<string, unknown>) {
              updateSpy(payload);
              return {
                eq(_col1: string, val1: string) {
                  return {
                    eq(_col2: string, _val2: string) {
                      const rule = mockExistingRules.find((r) => r.id === val1);
                      if (rule) Object.assign(rule, payload);
                      return {
                        select() {
                          return {
                            single: () =>
                              Promise.resolve({ data: rule, error: null }),
                          };
                        },
                      };
                    },
                  };
                },
              };
            },
            delete() {
              return {
                eq(_col1: string, val1: string) {
                  return {
                    eq(_col2: string, _val2: string) {
                      deleteSpy(val1);
                      mockExistingRules = mockExistingRules.filter(
                        (r) => r.id !== val1
                      );
                      return Promise.resolve({ data: null, error: null });
                    },
                  };
                },
              };
            },
          };
        }

        return {};
      },
    };
  }

  return {
    ...actual,
    withAuth:
      (handler: any) =>
      (request: any, ctx: any = {}) => {
        const params = ctx.params ?? request?.params ?? {};
        const supabase = buildSupabase();
        return handler(request, { user: mockUser, supabase, params });
      },
  };
});

var mockCapturePostHogEvent = jest.fn<Promise<void>, [unknown]>(() =>
  Promise.resolve(),
);
var mockTrackingAllowed = jest.fn<Promise<boolean>, unknown[]>(() =>
  Promise.resolve(true),
);

// after() only runs inside a Next request scope; collect the callbacks so tests
// decide when the post-response work runs.
const afterCallbacks: Array<() => Promise<void>> = [];
jest.mock("next/server", () => ({
  ...jest.requireActual("next/server"),
  after: (callback: () => Promise<void>) => {
    afterCallbacks.push(callback);
  },
}));
async function runAfterCallbacks(): Promise<void> {
  for (const callback of afterCallbacks.splice(0)) await callback();
}

jest.mock("@/lib/posthog-server", () => ({
  capturePostHogEvent: (arg: unknown) => mockCapturePostHogEvent(arg),
}));
jest.mock("@/lib/analytics/consent", () => ({
  getOwnAnalyticsTrackingAllowed: (...args: unknown[]) =>
    mockTrackingAllowed(...args),
}));

// ---- Imports must follow mocks ----
import { GET, POST } from "@/app/api/alerts/rules/route";
import { DELETE, PATCH } from "@/app/api/alerts/rules/[ruleId]/route";

function makeReq(body?: unknown): any {
  return {
    headers: { get: () => null },
    json: async () => body ?? {},
  };
}

function userRule(overrides: Partial<AlertRuleRow> = {}): AlertRuleRow {
  return {
    id: "rule-user",
    user_id: "user-1",
    beach_id: "beach-home",
    name: "User custom rule",
    preset_type: "custom",
    conditions: {},
    notify_email: true,
    notify_push: false,
    enabled: true,
    auto_created_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function autoSimilarityRule(
  overrides: Partial<AlertRuleRow> = {}
): AlertRuleRow {
  return {
    id: "rule-auto",
    user_id: "user-1",
    beach_id: "beach-home",
    name: "Conditions like your best sessions",
    preset_type: "similarity_match",
    conditions: {},
    notify_email: false,
    notify_push: true,
    enabled: true,
    auto_created_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

beforeEach(() => {
  mockProfile = { home_beach_id: "beach-home" };
  mockProfileError = null;
  mockExistingRules = [];
  mockExistingRulesError = null;
  mockUserEntitlementTier = "premium";
  mockEntitlementReadFails = false;
  mockEntitlementReads = 0;
  mockPersonalizationEligibility = {
    code: "PERSONALIZATION_UNLOCKED",
    canUsePersonalMatch: true,
    canUseRankedWindows: true,
    canCreatePersonalAlert: true,
    canDeliverPersonalAlert: true,
    source: "entitlement",
  };
  insertSpy.mockReset();
  updateSpy.mockReset();
  deleteSpy.mockReset();
  upsertSpy.mockReset();
  mockCapturePostHogEvent.mockClear();
  afterCallbacks.length = 0;
  mockTrackingAllowed.mockReset().mockResolvedValue(true);
});

// ============================================================================
// GET /api/alerts/rules
// ============================================================================

describe("GET /api/alerts/rules — entitlement signal", () => {
  it("reports alert delivery as unpaused with the retired flag unset", async () => {
    const env = jest.replaceProperty(process, "env", { ...process.env });
    delete process.env.ALERTS_DELIVERY_ENABLED;
    try {
      const res = await GET(makeReq());

      expect(res.status).toBe(200);
      expect(await res.json()).toHaveProperty("alertDeliveryPaused", false);
    } finally {
      env.restore();
    }
  });

  it("returns rules as data and the free limits as a sidecar entitlement", async () => {
    mockExistingRules = [userRule()];
    mockUserEntitlementTier = "free";

    const res = await GET(makeReq());
    const json = await res.json();

    expect(json.data).toHaveLength(1);
    expect(json.entitlement).toEqual({
      tier: "free",
      freeGrowthPhase: false,
      freeWatchLimit: 1,
      freeRuleLimit: 3,
      premiumRuleLimit: 50,
    });
  });

  it("reports the same free limits to premium users", async () => {
    mockUserEntitlementTier = "premium";

    const res = await GET(makeReq());
    const json = await res.json();

    expect(json.data).toEqual([]);
    expect(json.entitlement).toMatchObject({
      tier: "premium",
      freeGrowthPhase: false,
      freeWatchLimit: 1,
      freeRuleLimit: 3,
    });
  });
});

// ============================================================================
// POST /api/alerts/rules
// ============================================================================

describe("POST /api/alerts/rules — duplicate similarity_match guard", () => {
  it("uses the shared API wrapper module for security headers", () => {
    const source = readFileSync(
      join(process.cwd(), "app/api/alerts/rules/route.ts"),
      "utf8"
    );

    expect(source).not.toMatch(/@\/lib\/api-utils/);
    expect(source).toMatch(/@\/lib\/middleware\/api-wrappers/);
  });

  it("returns 409 when user already has a similarity_match rule", async () => {
    mockExistingRules = [autoSimilarityRule()];

    const res = await POST(
      makeReq({
        beach_id: "beach-home",
        name: "Another similarity rule",
        preset_type: "similarity_match",
        conditions: {},
      })
    );

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body).toMatchObject({
      success: false,
      error: "similarity_match_already_exists",
    });
    expect(body.message).toMatch(/similarity match rule already exists/i);
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("returns 409 even when the existing similarity rule is user-created (auto_created_at NULL)", async () => {
    // The guard is preset_type-scoped, not auto_created_at-scoped.
    mockExistingRules = [
      userRule({ id: "rule-manual", preset_type: "similarity_match" }),
    ];

    const res = await POST(
      makeReq({
        beach_id: "beach-home",
        name: "Dupe attempt",
        preset_type: "similarity_match",
      })
    );

    expect(res.status).toBe(409);
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("creates a similarity_match rule when none exists yet", async () => {
    mockExistingRules = []; // no similarity row

    const res = await POST(
      makeReq({
        beach_id: "beach-home",
        name: "First similarity rule",
        preset_type: "similarity_match",
        conditions: { similarity_threshold: 7.5 },
        notify_push: true,
        notify_email: false,
      })
    );

    expect(res.status).toBe(201);
    expect(insertSpy).toHaveBeenCalledTimes(1);
    expect(insertSpy.mock.calls[0][0]).toMatchObject({
      preset_type: "similarity_match",
    });
  });

  it.each([
    ["ENTITLEMENT_SYNCING", "canCreatePersonalAlert"],
    ["BETA_ACCESS_NOT_ENABLED", "canCreatePersonalAlert"],
    ["PERSONALIZATION_DISABLED", "canUsePersonalMatch"],
  ] as const)(
    "returns stable %s code for personal alert denials",
    async (code, expectedDetailKey) => {
      mockPersonalizationEligibility = {
        code,
        canUsePersonalMatch: false,
        canUseRankedWindows: false,
        canCreatePersonalAlert: false,
        canDeliverPersonalAlert: false,
        source: "none",
      };

      const res = await POST(
        makeReq({
          beach_id: "beach-home",
          name: "Similarity rule",
          preset_type: "similarity_match",
          conditions: {},
        })
      );

      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body).toMatchObject({
        success: false,
        error: code,
        details: {
          code,
          [expectedDetailKey]: false,
        },
      });
      expect(insertSpy).not.toHaveBeenCalled();
    },
  );

  it("does not block rule editing eligibility when alert delivery is paused", async () => {
    mockPersonalizationEligibility = {
      code: "ALERT_DELIVERY_PAUSED",
      canUsePersonalMatch: true,
      canUseRankedWindows: true,
      canCreatePersonalAlert: true,
      canDeliverPersonalAlert: false,
      source: "entitlement",
    };

    const res = await POST(
      makeReq({
        beach_id: "beach-home",
        name: "Similarity rule",
        preset_type: "similarity_match",
        conditions: {},
      })
    );

    expect(res.status).toBe(201);
    expect(insertSpy).toHaveBeenCalledTimes(1);
  });

  it("does NOT block POSTs of other preset types when a similarity rule exists", async () => {
    mockExistingRules = [autoSimilarityRule()];

    const res = await POST(
      makeReq({
        beach_id: "beach-home",
        name: "Custom rule",
        preset_type: "custom",
        conditions: { swell_height_min: 1, swell_height_max: 3 },
      })
    );

    expect(res.status).toBe(201);
    expect(insertSpy).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/alerts/rules — alert_created analytics", () => {
  const body = {
    beach_id: "beach-home",
    name: "Weekend windows",
    preset_type: "weekend_warrior",
    conditions: { swell_height_min: 1, swell_height_max: 3, days_of_week: [0, 6] },
  };

  function reqWithHeaders(headers: Record<string, string>) {
    return {
      headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
      json: async () => body,
    } as any;
  }

  it("captures alert_created for a user's first web rule", async () => {
    const res = await POST(reqWithHeaders({ cookie: "sb-x-auth-token=1" }));

    expect(res.status).toBe(201);
    // Nothing is awaited before the response: the capture waits for after().
    expect(mockTrackingAllowed).not.toHaveBeenCalled();
    expect(mockCapturePostHogEvent).not.toHaveBeenCalled();

    await runAfterCallbacks();

    expect(mockCapturePostHogEvent).toHaveBeenCalledTimes(1);
    expect(mockCapturePostHogEvent).toHaveBeenCalledWith({
      distinctId: "user-1",
      event: "alert_created",
      uuid: expect.stringMatching(/^[0-9a-f-]{36}$/),
      properties: expect.objectContaining({
        $insert_id: "alert_created:rule-new",
        alert_type: "weekend_warrior",
        beach_id: "beach-home",
        source: "rules_api",
        platform: "web",
        is_first_alert: true,
        rule_id: "rule-new",
      }),
    });
  });

  it("labels Bearer-authenticated requests as native and later rules as not first", async () => {
    mockExistingRules = [userRule()];

    await POST(reqWithHeaders({ authorization: "Bearer native.jwt" }));
    await runAfterCallbacks();

    expect(mockCapturePostHogEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        properties: expect.objectContaining({
          platform: "native",
          is_first_alert: false,
        }),
      }),
    );
  });

  it("reports hand-built condition alerts as custom", async () => {
    await POST({
      headers: { get: () => null },
      json: async () => ({ ...body, preset_type: null }),
    } as any);
    await runAfterCallbacks();

    expect(mockCapturePostHogEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        properties: expect.objectContaining({ alert_type: "custom" }),
      }),
    );
  });

  it("respects analytics opt-out without blocking the create", async () => {
    mockTrackingAllowed.mockResolvedValue(false);

    const res = await POST(makeReq(body));
    await runAfterCallbacks();

    expect(res.status).toBe(201);
    expect(mockCapturePostHogEvent).not.toHaveBeenCalled();
  });

  it("does not capture when the request is rejected", async () => {
    mockExistingRules = [autoSimilarityRule()];

    const res = await POST(
      makeReq({ ...body, preset_type: "similarity_match", conditions: {} }),
    );

    expect(res.status).toBe(409);
    expect(afterCallbacks).toHaveLength(0);
    expect(mockCapturePostHogEvent).not.toHaveBeenCalled();
  });
});

describe("POST /api/alerts/rules — watched_call idempotency", () => {
  const watchedCall = {
    version: 1,
    recommendationId: "recommendation-1",
    sourceSurface: "home_hero",
    mode: "best",
    beachId: "beach-home",
    windowStart: "2026-08-26T14:00:00.000Z",
    windowEnd: "2026-08-26T16:00:00.000Z",
    forecastAt: "2026-08-25T12:00:00.000Z",
    recommendationState: "ready_today",
    conditionScore: 82,
    personalMatchScore: 76,
    overallScore: 80,
    reasonType: "forecast_conditions",
    dedupeKey: "watched-call.v1:beach-home:recommendation-1",
  };

  it("saves a plain spot alert even when the beach has an enabled legacy watch: that rule never pushes", async () => {
    mockExistingRules = [
      userRule({
        id: "rule-existing",
        preset_type: "watched_call",
        conditions: { watched_call: watchedCall },
      }),
    ];

    const response = await POST(makeReq({
      beach_id: "beach-home",
      name: "Watch Swamis",
      preset_type: "watched_call",
      conditions: {
        local_time_start: "05:00",
        local_time_end: "11:00",
        watched_call: watchedCall,
      },
      notify_push: true,
      notify_email: false,
    }));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.data).not.toHaveProperty("already_exists");
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({
      preset_type: null,
      conditions: { local_time_start: "05:00", local_time_end: "11:00" },
    }));
  });

  it("saves the first watched call from an installed build as a plain spot alert", async () => {
    const response = await POST(makeReq({
      beach_id: "beach-home",
      name: "Watch Swamis",
      preset_type: "watched_call",
      conditions: {
        local_time_start: "05:00",
        local_time_end: "11:00",
        watched_call: watchedCall,
      },
      notify_push: true,
      notify_email: false,
    }));

    expect(response.status).toBe(201);
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({
      preset_type: null,
      conditions: { local_time_start: "05:00", local_time_end: "11:00" },
    }));
  });

  it("lets a free user save the watched call on the home beach, with no paywall", async () => {
    mockUserEntitlementTier = "free";
    const { canCreateRule } = jest.requireMock("@/lib/alerts/entitlements") as { canCreateRule: jest.Mock };
    const realCanCreateRule = jest.requireActual("@/lib/alerts/entitlements").canCreateRule;
    canCreateRule.mockImplementationOnce(realCanCreateRule);

    const response = await POST(makeReq({
      beach_id: "beach-home",
      name: "Watch Swamis",
      preset_type: "watched_call",
      conditions: { local_time_start: "05:00", local_time_end: "11:00", watched_call: watchedCall },
      notify_push: true,
      notify_email: false,
    }));

    expect(response.status).toBe(201);
    expect(canCreateRule).toHaveBeenLastCalledWith(expect.objectContaining({ tier: "free", presetType: null }));
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({ preset_type: null }));
  });

  it("keeps the free plain-rule limit: a free user's watched call away from home is refused", async () => {
    mockUserEntitlementTier = "free";
    const { canCreateRule } = jest.requireMock("@/lib/alerts/entitlements") as { canCreateRule: jest.Mock };
    const realCanCreateRule = jest.requireActual("@/lib/alerts/entitlements").canCreateRule;
    canCreateRule.mockImplementationOnce(realCanCreateRule);

    const response = await POST(makeReq({
      beach_id: "beach-other",
      name: "Watch Trestles",
      preset_type: "watched_call",
      conditions: { local_time_start: "05:00", local_time_end: "11:00", watched_call: { ...watchedCall, beachId: "beach-other" } },
      notify_push: true,
      notify_email: false,
    }));
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(JSON.stringify(body)).toContain("Free tier: alerts only on home beach.");
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("returns the spot's plain alert on a repeat Watch tap instead of a second row", async () => {
    mockExistingRules = [
      userRule({
        id: "rule-plain",
        preset_type: null,
        conditions: { local_time_start: "05:00", local_time_end: "11:00" },
      }),
    ];

    const response = await POST(makeReq({
      beach_id: "beach-home",
      name: "Watch Swamis",
      preset_type: "watched_call",
      conditions: { local_time_start: "05:00", local_time_end: "11:00", watched_call: watchedCall },
      notify_push: true,
      notify_email: false,
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({ id: "rule-plain", already_exists: true });
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("saves the watched call when the spot's only alert is disabled or on another beach", async () => {
    mockExistingRules = [
      userRule({ id: "rule-off", preset_type: null, enabled: false }),
      userRule({ id: "rule-away", preset_type: null, beach_id: "beach-other" }),
    ];

    const response = await POST(makeReq({
      beach_id: "beach-home",
      name: "Watch Swamis",
      preset_type: "watched_call",
      conditions: { local_time_start: "05:00", local_time_end: "11:00", watched_call: watchedCall },
      notify_push: true,
      notify_email: false,
    }));

    expect(response.status).toBe(201);
    expect(insertSpy).toHaveBeenCalledTimes(1);
  });

  it("still lets a hand-built plain alert join a spot that already has one", async () => {
    mockExistingRules = [userRule({ id: "rule-plain", preset_type: null })];

    const response = await POST(makeReq({
      beach_id: "beach-home",
      name: "Big days",
      conditions: { swell_height_min: 5 },
      notify_push: true,
      notify_email: false,
    }));

    expect(response.status).toBe(201);
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({ preset_type: null }));
  });

  it("rejects a watched call with no condition besides its identity", async () => {
    const response = await POST(makeReq({
      beach_id: "beach-home",
      name: "Watch Swamis",
      preset_type: "watched_call",
      conditions: { watched_call: watchedCall },
      notify_push: true,
      notify_email: false,
    }));

    expect(response.status).toBe(400);
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("rejects watched-call identities with out-of-range scores", async () => {
    const response = await POST(makeReq({
      beach_id: "beach-home",
      name: "Watch Swamis",
      preset_type: "watched_call",
      conditions: {
        watched_call: { ...watchedCall, overallScore: 101 },
      },
      notify_push: true,
      notify_email: false,
    }));

    expect(response.status).toBe(400);
    expect(insertSpy).not.toHaveBeenCalled();
  });
});

describe("POST /api/alerts/rules — condition alert validation", () => {
  it("fails closed when the profile lookup for the beginner-window guard fails", async () => {
    mockProfileError = { message: "profile lookup failed" };

    await expect(
      POST(
        makeReq({
          beach_id: "beach-home",
          name: "Small clean longboard waves",
          preset_type: "mellow_session",
          conditions: {
            swell_height_min: 0.5,
            swell_height_max: 3,
            beginner_sandy_window: true,
          },
          notify_push: true,
          notify_email: false,
        })
      )
    ).rejects.toMatchObject({ message: "profile lookup failed" });

    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("requires an advanced user to explicitly opt into beginner windows", async () => {
    mockProfile = {
      home_beach_id: "beach-home",
      experience_level: "advanced",
    };

    const res = await POST(
      makeReq({
        beach_id: "beach-home",
        name: "Small clean longboard waves",
        preset_type: "mellow_session",
        conditions: {
          swell_height_min: 0.5,
          swell_height_max: 3,
          beginner_sandy_window: true,
        },
        notify_push: true,
        notify_email: false,
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/confirm.*beginner/i);
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("rejects empty custom conditions before they can match every forecast", async () => {
    const res = await POST(
      makeReq({
        beach_id: "beach-home",
        name: "Wildcard rule",
        preset_type: "custom",
        conditions: {},
        notify_push: true,
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/at least one condition/i);
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("rejects cross-type similarity filters on condition alerts", async () => {
    const res = await POST(
      makeReq({
        beach_id: "beach-home",
        name: "Wrong type",
        preset_type: null,
        conditions: { similarity_threshold: 7.5 },
        notify_push: true,
      })
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/Condition alerts cannot include/i);
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("rejects invalid ranges and rules with no delivery channel", async () => {
    const rangeRes = await POST(
      makeReq({
        beach_id: "beach-home",
        name: "Bad range",
        preset_type: null,
        conditions: { swell_height_min: 4, swell_height_max: 2 },
        notify_push: true,
      })
    );
    expect(rangeRes.status).toBe(400);

    const channelRes = await POST(
      makeReq({
        beach_id: "beach-home",
        name: "No channel",
        preset_type: null,
        conditions: { swell_height_min: 1 },
        notify_push: false,
        notify_email: false,
      })
    );
    expect(channelRes.status).toBe(400);
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("accepts advanced condition alert controls and inserts sanitized conditions", async () => {
    const conditions = {
      swell_height_min: 1,
      swell_height_max: 3,
      swell_period_min: 8,
      wind_speed_max_kt: 5,
      wind_direction: "offshore",
      tide_height_min_ft: 0,
      tide_height_max_ft: 4,
      tide_direction: "rising",
      local_time_start: "05:00",
      local_time_end: "11:00",
      days_of_week: [0, 6],
      board_id: "board-1",
      board_label: "Log",
      max_frequency_per_week: 3,
      quiet_hours_start: 22,
      quiet_hours_end: 5,
    };

    const res = await POST(
      makeReq({
        beach_id: "beach-home",
        name: "Advanced rule",
        preset_type: null,
        conditions,
        notify_push: true,
        notify_email: false,
      })
    );

    expect(res.status).toBe(201);
    expect(insertSpy).toHaveBeenCalledTimes(1);
    expect(insertSpy.mock.calls[0][0]).toMatchObject({
      preset_type: null,
      conditions,
      notify_push: true,
      notify_email: false,
    });
  });
});

// ============================================================================
// DELETE /api/alerts/rules/[ruleId]
// ============================================================================

describe("DELETE /api/alerts/rules/[ruleId] — auto-managed guard", () => {
  it("uses the shared API wrapper module for detail security headers", () => {
    const source = readFileSync(
      join(process.cwd(), "app/api/alerts/rules/[ruleId]/route.ts"),
      "utf8"
    );

    expect(source).not.toMatch(/@\/lib\/api-utils/);
    expect(source).toMatch(/@\/lib\/middleware\/api-wrappers/);
  });

  it("returns 403 on auto-managed similarity_match (auto_created_at NOT NULL)", async () => {
    const rule = autoSimilarityRule({
      id: "550e8400-e29b-41d4-a716-446655440000",
    });
    mockExistingRules = [rule];

    const res = await DELETE(makeReq(), {
      params: { ruleId: rule.id },
    } as any);

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body).toMatchObject({
      success: false,
      error: "auto_managed_rule",
    });
    expect(body.message).toMatch(/auto-managed/i);
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("deletes a user-created rule (auto_created_at NULL) normally", async () => {
    const rule = userRule({ id: "550e8400-e29b-41d4-a716-446655440001" });
    mockExistingRules = [rule];

    const res = await DELETE(makeReq(), {
      params: { ruleId: rule.id },
    } as any);

    expect(res.status).toBe(200);
    expect(deleteSpy).toHaveBeenCalledWith(rule.id);
  });

  it("deletes a user-created similarity_match rule (auto_created_at NULL)", async () => {
    // A user who manually created their own similarity row before auto-enable
    // shipped should still be able to delete it. The guard keys on
    // auto_created_at NOT NULL, not on preset_type alone.
    const rule = userRule({
      id: "550e8400-e29b-41d4-a716-446655440002",
      preset_type: "similarity_match",
      auto_created_at: null,
    });
    mockExistingRules = [rule];

    const res = await DELETE(makeReq(), {
      params: { ruleId: rule.id },
    } as any);

    expect(res.status).toBe(200);
    expect(deleteSpy).toHaveBeenCalledWith(rule.id);
  });
});

// ============================================================================
// PATCH /api/alerts/rules/[ruleId]
// ============================================================================

describe("PATCH /api/alerts/rules/[ruleId] — auto-managed guard", () => {
  it("fails closed when the profile lookup for the beginner-window guard fails", async () => {
    mockProfileError = { message: "profile lookup failed" };
    const rule = userRule({
      id: "550e8400-e29b-41d4-a716-446655440010",
      enabled: false,
      conditions: {
        swell_height_min: 0.5,
        swell_height_max: 3,
        beginner_sandy_window: true,
      },
    });
    mockExistingRules = [rule];

    await expect(
      PATCH(
        makeReq({ enabled: true }),
        { params: { ruleId: rule.id } } as any,
      )
    ).rejects.toMatchObject({ message: "profile lookup failed" });

    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("does not re-enable an unconfirmed legacy beginner window for an advanced user", async () => {
    mockProfile = {
      home_beach_id: "beach-home",
      experience_level: "expert",
    };
    const rule = userRule({
      id: "550e8400-e29b-41d4-a716-446655440010",
      enabled: false,
      conditions: {
        swell_height_min: 0.5,
        swell_height_max: 3,
        beginner_sandy_window: true,
      },
    });
    mockExistingRules = [rule];

    const res = await PATCH(
      makeReq({ enabled: true }),
      { params: { ruleId: rule.id } } as any,
    );

    expect(res.status).toBe(400);
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("returns 403 when patching enabled:false on auto-managed similarity rule", async () => {
    const rule = autoSimilarityRule({
      id: "550e8400-e29b-41d4-a716-446655440010",
    });
    mockExistingRules = [rule];

    const res = await PATCH(makeReq({ enabled: false }), {
      params: { ruleId: rule.id },
    } as any);

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body).toMatchObject({
      success: false,
      error: "auto_managed_rule",
    });
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("returns 403 when patching beach_id on auto-managed similarity rule", async () => {
    const rule = autoSimilarityRule({
      id: "550e8400-e29b-41d4-a716-446655440011",
    });
    mockExistingRules = [rule];

    const res = await PATCH(makeReq({ beach_id: "other-beach" }), {
      params: { ruleId: rule.id },
    } as any);

    expect(res.status).toBe(403);
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("returns 403 when patching name on auto-managed similarity rule", async () => {
    const rule = autoSimilarityRule({
      id: "550e8400-e29b-41d4-a716-446655440012",
    });
    mockExistingRules = [rule];

    const res = await PATCH(makeReq({ name: "renamed" }), {
      params: { ruleId: rule.id },
    } as any);

    expect(res.status).toBe(403);
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("PATCHes a user-created rule normally", async () => {
    const rule = userRule({ id: "550e8400-e29b-41d4-a716-446655440013" });
    mockExistingRules = [rule];

    const res = await PATCH(makeReq({ name: "Renamed" }), {
      params: { ruleId: rule.id },
    } as any);

    expect(res.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy.mock.calls[0][0]).toMatchObject({ name: "Renamed" });
  });

  it("rejects empty condition updates on user-created condition rules", async () => {
    const rule = userRule({
      id: "550e8400-e29b-41d4-a716-446655440014",
      conditions: { swell_height_min: 1 },
    });
    mockExistingRules = [rule];

    const res = await PATCH(makeReq({ conditions: {} }), {
      params: { ruleId: rule.id },
    } as any);

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/at least one condition/i);
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("rejects condition updates that disable every delivery channel", async () => {
    const rule = userRule({
      id: "550e8400-e29b-41d4-a716-446655440015",
      conditions: { swell_height_min: 1 },
      notify_email: true,
      notify_push: false,
    });
    mockExistingRules = [rule];

    const res = await PATCH(
      makeReq({ notify_email: false, notify_push: false }),
      {
        params: { ruleId: rule.id },
      } as any
    );

    expect(res.status).toBe(400);
    expect(updateSpy).not.toHaveBeenCalled();
  });
});

describe("POST /api/alerts/rules — existing rules read", () => {
  const statementTimeout = {
    code: "57014",
    message: "canceling statement due to statement timeout",
  };

  it("fails instead of treating a failed rules read as zero rules", async () => {
    mockExistingRules = [autoSimilarityRule()];
    mockExistingRulesError = statementTimeout;

    await expect(
      POST(
        makeReq({
          beach_id: "beach-home",
          name: "Conditions like your best sessions",
          preset_type: "similarity_match",
          notify_push: true,
          notify_email: false,
        })
      )
    ).rejects.toMatchObject({ message: expect.stringContaining(statementTimeout.message), cause: statementTimeout });

    expect(insertSpy).not.toHaveBeenCalled();
    expect(upsertSpy).not.toHaveBeenCalled();
  });

  it("passes the existing rule and beach counts to the cap check", async () => {
    const { canCreateRule } = jest.requireMock("@/lib/alerts/entitlements") as {
      canCreateRule: jest.Mock;
    };
    canCreateRule.mockClear();
    mockUserEntitlementTier = "free";
    mockExistingRules = [
      userRule({ id: "rule-a" }),
      userRule({ id: "rule-b", beach_id: "beach-other" }),
    ];

    await POST(
      makeReq({
        beach_id: "beach-home",
        name: "Another rule",
        preset_type: "mellow_session",
        conditions: { swell_height_min: 0.5, swell_height_max: 3 },
        notify_push: true,
        notify_email: false,
      })
    );

    expect(canCreateRule).toHaveBeenCalledWith(
      expect.objectContaining({
        tier: "free",
        existingRuleCount: 2,
        existingBeachCount: 2,
        isExistingBeach: true,
      })
    );
  });

  it("rejects without inserting when the cap check refuses the rule", async () => {
    const { canCreateRule } = jest.requireMock("@/lib/alerts/entitlements") as {
      canCreateRule: jest.Mock;
    };
    canCreateRule.mockReturnValueOnce({
      allowed: false,
      code: "PERSONALIZATION_LOCKED",
      reason: "Free plan allows 3 alerts",
    });
    mockUserEntitlementTier = "free";
    mockExistingRules = [
      userRule({ id: "rule-a" }),
      userRule({ id: "rule-b" }),
      userRule({ id: "rule-c" }),
    ];

    const res = await POST(
      makeReq({
        beach_id: "beach-home",
        name: "Fourth rule",
        preset_type: "mellow_session",
        conditions: { swell_height_min: 0.5, swell_height_max: 3 },
        notify_push: true,
        notify_email: false,
      })
    );

    expect(res.status).toBe(403);
    expect(canCreateRule).toHaveBeenLastCalledWith(
      expect.objectContaining({ existingRuleCount: 3 })
    );
    expect(insertSpy).not.toHaveBeenCalled();
  });
});

describe("/api/alerts/rules — failed entitlement read", () => {
  const savedPreviewMode = process.env.ALERT_PREVIEW_MODE;
  const savedBetaUsers = process.env.ALERT_BETA_USER_IDS;

  beforeEach(() => {
    delete process.env.ALERT_PREVIEW_MODE;
    delete process.env.ALERT_BETA_USER_IDS;
    mockEntitlementReadFails = true;
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterAll(() => {
    if (savedPreviewMode === undefined) delete process.env.ALERT_PREVIEW_MODE;
    else process.env.ALERT_PREVIEW_MODE = savedPreviewMode;
    if (savedBetaUsers === undefined) delete process.env.ALERT_BETA_USER_IDS;
    else process.env.ALERT_BETA_USER_IDS = savedBetaUsers;
  });

  function mellowRule(beachId: string) {
    return makeReq({
      beach_id: beachId,
      name: "Mellow session",
      preset_type: "mellow_session",
      conditions: { swell_height_min: 0.5, swell_height_max: 3 },
      notify_push: true,
      notify_email: false,
    });
  }

  it("GET still returns the rules, with no entitlement signal and planStatus unknown", async () => {
    mockExistingRules = [userRule()];

    const res = await GET(makeReq());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(mockEntitlementReads).toBe(2);
    expect(json.data).toHaveLength(1);
    expect(json).not.toHaveProperty("entitlement");
    expect(json.planStatus).toBe("unknown");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });

  it("POST inserts the last rule the free cap allows, with the real cap check", async () => {
    mockExistingRules = [userRule({ id: "rule-a" }), userRule({ id: "rule-b" })];

    const res = await POST(mellowRule("beach-home"));

    expect(res.status).toBe(201);
    expect(insertSpy).toHaveBeenCalledTimes(1);
  });

  it("POST inserts a rule that fits the free limits", async () => {
    const res = await POST(mellowRule("beach-home"));

    expect(res.status).toBe(201);
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({ beach_id: "beach-home" }));
  });

  it("POST returns a retryable 503 and inserts nothing when the rule needs a paid plan", async () => {
    const res = await POST(mellowRule("beach-other"));
    const json = await res.json();

    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toMatch(/^\d+$/);
    expect(json).toMatchObject({
      success: false,
      error: "Failed to create alert rule",
      details: { code: "entitlement_unavailable", retryable: true },
    });
    expect(insertSpy).not.toHaveBeenCalled();
    expect(upsertSpy).not.toHaveBeenCalled();
  });

  it("POST returns 503, not the paid limits, when the user is at the free rule cap", async () => {
    mockExistingRules = [
      userRule({ id: "rule-a" }),
      userRule({ id: "rule-b" }),
      userRule({ id: "rule-c" }),
    ];

    const res = await POST(mellowRule("beach-home"));

    expect(res.status).toBe(503);
    expect(insertSpy).not.toHaveBeenCalled();
  });
});
