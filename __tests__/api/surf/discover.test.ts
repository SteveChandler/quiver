/**
 * @jest-environment node
 *
 * Tests for /api/surf/discover entitlement resolution (Plan V4 / Fix Agent F1).
 *
 * Pin invariants:
 *   - The route resolves user_entitlements before calling discoverSurfSpots
 *   - Active Pro/trial → isPro:true reaches the orchestrator
 *   - Expired/missing/free → isPro:false
 *   - Billing-issue carve-out preserves Pro through Apple/Google retry windows
 *
 * Auth + rate-limit wrappers are stripped so the inner handler runs with a
 * synthesized AuthenticatedContext (matches the me-profile.route.test pattern).
 */

jest.mock("server-only", () => ({}));
jest.mock("next/server", () => require("@/__tests__/setup/mock-next-server"));

// Strip the auth + rate-limit wrappers so the inner handler is reachable.
// withAuth is normally responsible for resolving user/supabase from cookies +
// returning 401 on failure; those paths are covered by withAuth's own tests.
// Here we synthesize an AuthenticatedContext directly.
jest.mock("@/lib/middleware/api-wrappers", () => {
  const actual = jest.requireActual("@/lib/middleware/api-wrappers");
  return {
    ...actual,
    withAuth: (handler: any) => handler,
    withRateLimit: (handler: any) => handler,
  };
});

const mockDiscoverSurfSpots = jest.fn();
jest.mock("@/lib/services/surf-discovery-service", () => ({
  discoverSurfSpots: (...args: unknown[]) => mockDiscoverSurfSpots(...args),
}));

const mockGetProfileExperienceLevel = jest.fn();
jest.mock("@/lib/profile/skill-level", () => ({
  getProfileExperienceLevel: (...args: unknown[]) =>
    mockGetProfileExperienceLevel(...args),
}));

const mockSanitizeSerializationBoundary = jest.fn();
jest.mock("@/lib/services/discovery/major-event-hold", () => ({
  sanitizeSurfDiscoveryForSerializationMajorEventHold: (
    ...args: unknown[]
  ) => mockSanitizeSerializationBoundary(...args),
}));

const mockBuildCanonicalDecisionFromSurfDiscovery = jest.fn();
jest.mock("@/lib/recommendations/canonical-decision", () => ({
  buildCanonicalDecisionFromSurfDiscovery: (...args: unknown[]) =>
    mockBuildCanonicalDecisionFromSurfDiscovery(...args),
}));

const mockFindNearestBeach = jest.fn();
jest.mock("@/lib/alerts/user-pool", () => ({
  ...jest.requireActual("@/lib/alerts/user-pool"),
  findNearestBeach: (...args: unknown[]) => mockFindNearestBeach(...args),
}));

const mockResolveFeatureAccess = jest.fn(featureAccessOff);
jest.mock("@/lib/flags/founding-access", () => ({
  resolveFeatureAccess: (...args: Parameters<typeof featureAccessOff>) =>
    mockResolveFeatureAccess(...args),
}));

import { NextRequest } from "next/server";
import { CANDIDATE_POOL_LIMIT } from "@/lib/services/discovery/candidate-pool-builder";
import { DISCOVERY_STAGES } from "@/lib/services/discovery/discovery-stage-timer";
import { featureAccessOff, featureAccessOn } from "@/__tests__/setup/founding-access";

// Build a fake supabase client that returns a configurable user_entitlements
// row from .from("user_entitlements").select(...).eq(...).maybeSingle().
function makeSupabaseStub(
  entitlementRow: Record<string, unknown> | null,
  profileResult?: { data: Record<string, unknown> | null; error: { message: string } | null },
) {
  // beaches.in() is consulted by the calibration-stamp block. Stub it to
  // succeed with empty rows so the handler reaches the response stage.
  return {
    from: jest.fn((table: string) => {
      if (table === "profiles" && profileResult) {
        return {
          select: jest.fn(() => ({
            eq: jest.fn(() => ({
              maybeSingle: jest.fn(async () => profileResult),
            })),
          })),
        };
      }
      if (table === "user_entitlements") {
        return {
          select: jest.fn(() => ({
            eq: jest.fn(() => ({
              maybeSingle: jest.fn(async () => ({
                data: entitlementRow,
                error: null,
              })),
            })),
          })),
        };
      }
      if (table === "beaches") {
        return {
          select: jest.fn(() => ({
            in: jest.fn(async () => ({ data: [], error: null })),
          })),
        };
      }
      return {};
    }),
  };
}

const INCLUDED_BEACH_ID_A = "11111111-1111-4111-8111-111111111111";
const INCLUDED_BEACH_ID_B = "22222222-2222-4222-8222-222222222222";

function makeRequest(query = "lat=32.7157&lon=-117.1611"): NextRequest {
  return new NextRequest(
    `http://localhost:3000/api/surf/discover?${query}`,
  );
}

function makeDiscoveryResponse() {
  return {
    recommendations: [
      {
        kind: "custom_spot",
        customSpotId: "custom-spot-contract-id",
        visibility: "public",
        isOwn: false,
        beach: {
          id: "beach-secret-id",
          name: "Ocean Beach Pier",
          slug: "ocean-beach-pier",
          city: "San Diego",
          state: "CA",
          region: "San Diego",
          lat: 32.749,
          lon: -117.254,
          photo_url: "https://cdn.quiver.test/ob.jpg",
          webcam_url: "https://cams.quiver.test/ob",
          skill_level: "intermediate",
        },
        window: {
          start: new Date("2026-05-06T14:00:00.000Z"),
          end: new Date("2026-05-06T17:00:00.000Z"),
          tide: "Rising",
          wind: "5 mph E",
          waveHeight: "3-4 ft",
          wavePeriod: "12s",
          dataSource: "CDIP",
          confidence: 82,
          timezone: "America/Los_Angeles",
          score: 86,
        },
        forecast: {
          forecast_at: "2026-05-06T14:00:00.000Z",
          wave_height: "3.5",
          wave_period: "12s",
          wind_speed: "5",
          wind_direction: "E",
          tide_status: "Rising",
        },
        score: 86,
        matchQuality: "excellent",
        subscores: {
          waveHeightFit: 22,
          periodEnergyScore: 18,
          windAlignment: 19,
          tideFit: 14,
          affinityBonus: 8,
          personalizationBonus: 10,
          distancePenalty: -5,
        },
        summary: "Best window around late morning",
        // Personalization lines as the layer writes them now: wind and tide facts.
        // "Matches your surfing patterns" is no longer produced; an engagement-only
        // line still exercises the conservative filter.
        reasons: [
          "Light NE wind.",
          "Rising tide.",
          "Lifted by your recent engagement",
        ],
        warnings: [],
        conditionBadges: [
          { label: "Light Offshore", contribution: 19 },
          { label: "Clean Swell", contribution: 18 },
        ],
        waveHeightBadge: "3-4ft",
        distanceMiles: 9.4,
        drivingTimeMinutes: 14,
        similarity: {
          state: "ready",
          score: 8.4,
          label: "GOOD",
          bonusApplied: 7,
          reason: "Similar to your high-rated sessions at beach breaks.",
          sessionCount: 8,
        },
        generated_at: "2026-05-06T13:00:00.000Z",
      },
    ],
    includedRecommendations: [
      {
        kind: "beach",
        customSpotId: null,
        visibility: null,
        isOwn: false,
        beach: {
          id: "included-secret-id",
          name: "Saved Secret Beach",
          slug: "saved-secret-beach",
          city: "San Diego",
          state: "CA",
          region: "San Diego",
          lat: 32.8,
          lon: -117.25,
          photo_url: "https://cdn.quiver.test/saved.jpg",
          webcam_url: "https://cams.quiver.test/saved",
          skill_level: "intermediate",
        },
        window: {
          start: new Date("2026-05-06T15:00:00.000Z"),
          end: new Date("2026-05-06T18:00:00.000Z"),
          tide: "Rising",
          wind: "6 mph E",
          waveHeight: "2-3 ft",
          wavePeriod: "11s",
          dataSource: "CDIP",
          confidence: 75,
          timezone: "America/Los_Angeles",
          score: 74,
        },
        forecast: {
          forecast_at: "2026-05-06T15:00:00.000Z",
          wave_height: "2.5",
          wave_period: "11s",
          wind_speed: "6",
          wind_direction: "E",
          tide_status: "Rising",
        },
        score: 74,
        matchQuality: "good",
        subscores: {
          waveHeightFit: 19,
          periodEnergyScore: 16,
          windAlignment: 17,
          tideFit: 12,
          affinityBonus: 5,
          personalizationBonus: 5,
          distancePenalty: -5,
        },
        summary: "Saved spot has a decent window",
        reasons: ["Clean enough for your saved list"],
        warnings: [],
        conditionBadges: [{ label: "Light Offshore", contribution: 17 }],
        waveHeightBadge: "2-3ft",
        distanceMiles: 10.2,
        drivingTimeMinutes: 15,
        similarity: null,
        generated_at: "2026-05-06T13:00:00.000Z",
      },
    ],
    searchCriteria: {
      userLocation: { lat: 32.7157, lon: -117.1611 },
      maxResults: 5,
    },
    metadata: {
      totalBeachesConsidered: 1,
      successfulForecasts: 1,
      partialSuccess: false,
      failedBeaches: 0,
      staleBeaches: 0,
      generated_at: "2026-05-06T13:00:00.000Z",
    },
    regionalCall: "Cleanest window is before lunch.",
    eveningTransition: {
      active: true,
      restOfToday: {
        summary: "Morning session",
        conditions: "lighter wind, easing tide",
        waveHeight: "3-4 ft",
      },
      tomorrowRegionalCall: "Tomorrow morning has another clean regional window.",
    },
  };
}

async function callDiscoverRoute(entitlementRow: Record<string, unknown> | null) {
  const supabase = makeSupabaseStub(entitlementRow);
  const { GET } = await import("@/app/api/surf/discover/route");
  const response = await GET(makeRequest(), {
    user: { id: "user-contract" } as any,
    supabase: supabase as any,
    params: {},
  } as any);
  return response;
}

describe("/api/surf/discover entitlement resolution", () => {
  const originalBestSpotGate = process.env.SURF_DISCOVERY_BEST_SPOT_GATE;

  beforeEach(() => {
    jest.clearAllMocks();
    mockResolveFeatureAccess.mockImplementation(featureAccessOff);
    delete process.env.SURF_DISCOVERY_BEST_SPOT_GATE;
    mockGetProfileExperienceLevel.mockResolvedValue("advanced");
    mockBuildCanonicalDecisionFromSurfDiscovery.mockReturnValue({
      schemaVersion: "canonical-session-decision.v1",
      engineVersion: "rules.v1",
      decisionId: "a".repeat(64),
      verdict: "no",
      decisionBasis: "safety_override",
      reasonCode: "no_candidates",
      selection: null,
    });
    mockSanitizeSerializationBoundary.mockImplementation(
      async (discovery) => ({
        ...discovery,
        recommendationAvailability: {
          state: "available",
          holdEpoch: "route-epoch",
        },
      }),
    );
    // Default discovery response: empty but well-formed.
    mockDiscoverSurfSpots.mockResolvedValue({
      recommendations: [],
      searchCriteria: { maxResults: 5 },
      metadata: {
        totalBeachesConsidered: 0,
        successfulForecasts: 0,
        partialSuccess: false,
        failedBeaches: 0,
        staleBeaches: 0,
        generated_at: new Date().toISOString(),
      },
      regionalCall: "",
    });
  });

  afterAll(() => {
    if (originalBestSpotGate === undefined) {
      delete process.env.SURF_DISCOVERY_BEST_SPOT_GATE;
    } else {
      process.env.SURF_DISCOVERY_BEST_SPOT_GATE = originalBestSpotGate;
    }
  });

  it("active Pro user (is_pro=true, no expiry) → isPro:true reaches orchestrator", async () => {
    const supabase = makeSupabaseStub({
      is_pro: true,
      is_trialing: false,
      billing_issue: false,
      expires_at: null,
    });

    const { GET } = await import("@/app/api/surf/discover/route");
    await GET(makeRequest(), {
      user: { id: "user-pro" } as any,
      supabase: supabase as any,
      params: {},
    } as any);

    expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(1);
    const [, opts] = mockDiscoverSurfSpots.mock.calls[0];
    expect(opts).toMatchObject({
      isPro: true,
      candidatePoolLimit: CANDIDATE_POOL_LIMIT,
      throwOnFailure: true,
    });
  });

  // Regression guard for the Jul 26 "bound discovery hot paths" hotfix, which
  // set candidatePoolLimit to 8 and collapsed the ranking universe to the 8
  // physically nearest beaches. maxResults limits what is SHOWN; the pool
  // limit must stay wide so better spots slightly further out stay eligible.
  it("considers the full candidate pool regardless of maxResults", async () => {
    const supabase = makeSupabaseStub(null);

    const { GET } = await import("@/app/api/surf/discover/route");
    await GET(
      new NextRequest(
        "http://localhost:3000/api/surf/discover?lat=32.766908&lon=-117.188202&maxResults=3",
      ) as any,
      {
        user: { id: "user-pool-limit" } as any,
        supabase: supabase as any,
        params: {},
      } as any,
    );

    const [, opts] = mockDiscoverSurfSpots.mock.calls[0];
    expect(opts.candidatePoolLimit).toBe(CANDIDATE_POOL_LIMIT);
    expect(opts.candidatePoolLimit).toBeGreaterThan(opts.maxResults);
  });

  it("returns explicit no_candidates without manufacturing a safety hold", async () => {
    mockDiscoverSurfSpots.mockResolvedValueOnce({
      recommendations: [],
      searchCriteria: { maxResults: 5 },
      metadata: {
        outcome: "no_candidates",
        totalBeachesConsidered: 0,
        successfulForecasts: 0,
        partialSuccess: false,
        failedBeaches: 0,
        staleBeaches: 0,
        generated_at: new Date().toISOString(),
      },
      regionalCall: "",
    });

    const response = await callDiscoverRoute(null);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mockSanitizeSerializationBoundary).not.toHaveBeenCalled();
    expect(body.data.recommendationAvailability).toMatchObject({
      state: "available",
    });
    expect(body.data.sessionDecision).toMatchObject({
      reasonCode: "no_candidates",
      selection: null,
    });
  });

  it("normalizes a successful legacy empty result without manufacturing a safety hold", async () => {
    const response = await callDiscoverRoute(null);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mockSanitizeSerializationBoundary).not.toHaveBeenCalled();
    expect(body.data.recommendationAvailability).toEqual({
      state: "available",
      holdEpoch: "no-candidates",
    });
    expect(body.data.sessionDecision).toMatchObject({
      reasonCode: "no_candidates",
      selection: null,
    });
  });

  it("normalizes the production-shaped empty result when the generated hold pool is unavailable", async () => {
    mockDiscoverSurfSpots.mockResolvedValueOnce({
      recommendations: [],
      includedRecommendations: [],
      recommendationsV2: {
        state: "empty",
        generated_at: new Date().toISOString(),
        hero: null,
        items: [],
        watch_window: null,
        empty_state: {
          title: null,
          body: null,
          action_label: null,
        },
      },
      searchCriteria: { maxResults: 5 },
      metadata: {
        totalBeachesConsidered: 8,
        successfulForecasts: 4,
        partialSuccess: true,
        failedBeaches: 4,
        staleBeaches: 4,
        usingStaleData: false,
        generated_at: new Date().toISOString(),
      },
      regionalCall: "",
      recommendationAvailability: {
        state: "none",
        reasonCode: "hold_state_unavailable",
        holdEpoch: "hold-state-unavailable",
      },
    });

    const response = await callDiscoverRoute(null);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mockSanitizeSerializationBoundary).not.toHaveBeenCalled();
    expect(body.data.recommendationAvailability).toEqual({
      state: "available",
      holdEpoch: "no-candidates",
    });
    expect(body.data.sessionDecision).toMatchObject({
      reasonCode: "no_candidates",
      selection: null,
    });
  });

  it("does not normalize an empty legacy list when V2 still carries a candidate", async () => {
    const discoveryWithV2Hero = {
      recommendations: [],
      recommendationsV2: {
        state: "ranked",
        generated_at: new Date().toISOString(),
        hero: { id: "remaining-v2-candidate" },
        items: [],
        watch_window: null,
        empty_state: {
          title: null,
          body: null,
          action_label: null,
        },
      },
      searchCriteria: { maxResults: 5 },
      metadata: {
        totalBeachesConsidered: 1,
        successfulForecasts: 1,
        partialSuccess: false,
        failedBeaches: 0,
        staleBeaches: 0,
        generated_at: new Date().toISOString(),
      },
      regionalCall: "",
    };
    mockDiscoverSurfSpots.mockResolvedValueOnce(discoveryWithV2Hero);

    const response = await callDiscoverRoute(null);

    expect(response.status).toBe(200);
    expect(mockSanitizeSerializationBoundary).toHaveBeenCalledWith(
      discoveryWithV2Hero,
      "advanced",
    );
  });

  describe("skill-aware go checks", () => {
    const savedEnabled = process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
    const savedAllowlist = process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;

    afterEach(() => {
      if (savedEnabled === undefined) delete process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
      else process.env.SKILL_AWARE_GO_CHECKS_ENABLED = savedEnabled;
      if (savedAllowlist === undefined) delete process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;
      else process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = savedAllowlist;
    });

    function setFlag(on: boolean): void {
      if (on) {
        process.env.SKILL_AWARE_GO_CHECKS_ENABLED = "true";
        process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = "user-contract";
      } else {
        delete process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
        delete process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;
      }
    }

    it("passes beginner to the decision for an allowlisted user with no skill", async () => {
      mockGetProfileExperienceLevel.mockResolvedValue(null);
      mockDiscoverSurfSpots.mockResolvedValue(makeDiscoveryResponse());

      setFlag(true);
      const onResponse = await callDiscoverRoute(null);
      expect(onResponse.status).toBe(200);
      expect(mockBuildCanonicalDecisionFromSurfDiscovery).toHaveBeenCalledWith(
        expect.objectContaining({ profileExperience: "beginner" }),
      );
      expect(mockSanitizeSerializationBoundary).toHaveBeenCalledWith(
        expect.anything(),
        "beginner",
      );

      jest.clearAllMocks();
      setFlag(false);
      const offResponse = await callDiscoverRoute(null);
      expect(offResponse.status).toBe(200);
      expect(mockBuildCanonicalDecisionFromSurfDiscovery).toHaveBeenCalledWith(
        expect.objectContaining({ profileExperience: null }),
      );
      expect(mockSanitizeSerializationBoundary).toHaveBeenCalledWith(
        expect.anything(),
        null,
      );
    });
  });

  it("does not normalize an explicit major-event hold as a legacy empty result", async () => {
    const heldDiscovery = {
      recommendations: [],
      searchCriteria: { maxResults: 5 },
      metadata: {
        outcome: "no_candidates",
        totalBeachesConsidered: 0,
        successfulForecasts: 0,
        partialSuccess: false,
        failedBeaches: 0,
        staleBeaches: 0,
        generated_at: new Date().toISOString(),
      },
      regionalCall: "",
      recommendationAvailability: {
        state: "none",
        reasonCode: "major_event_hold",
        holdEpoch: "held-route-epoch",
      },
    };
    mockDiscoverSurfSpots.mockResolvedValueOnce(heldDiscovery);

    const response = await callDiscoverRoute(null);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mockSanitizeSerializationBoundary).not.toHaveBeenCalled();
    expect(body.data.recommendationAvailability).toEqual({
      state: "none",
      reasonCode: "major_event_hold",
      holdEpoch: "held-route-epoch",
    });
  });

  it("returns a retryable error instead of serializing unavailable hold state as success", async () => {
    mockDiscoverSurfSpots.mockResolvedValueOnce(makeDiscoveryResponse());
    mockSanitizeSerializationBoundary.mockImplementationOnce(
      async (discovery) => ({
        ...discovery,
        recommendationAvailability: {
          state: "none",
          reasonCode: "hold_state_unavailable",
          holdEpoch: "hold-state-unavailable",
        },
      }),
    );

    const response = await callDiscoverRoute(null);
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body).toMatchObject({
      success: false,
      retryable: true,
      code: "hold_state_unavailable",
    });
  });

  it("returns a retryable error for an operational discovery failure", async () => {
    mockDiscoverSurfSpots.mockRejectedValueOnce(
      Object.assign(new Error("Forecast service unavailable"), {
        code: "forecast_unavailable",
      }),
    );

    const response = await callDiscoverRoute(null);
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body).toMatchObject({
      success: false,
      retryable: true,
      code: "forecast_unavailable",
    });
    expect(mockSanitizeSerializationBoundary).not.toHaveBeenCalled();
    const retryAfter = Number(response.headers.get("Retry-After"));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(3);
    expect(retryAfter).toBeLessThanOrEqual(6);
  });

  it("passes de-duped includeBeachIds through to the discovery orchestrator", async () => {
    const supabase = makeSupabaseStub(null);
    const { GET } = await import("@/app/api/surf/discover/route");

    await GET(
      makeRequest(
        `lat=32.7157&lon=-117.1611&includeBeachIds=${INCLUDED_BEACH_ID_A},${INCLUDED_BEACH_ID_B},${INCLUDED_BEACH_ID_A}`,
      ),
      {
        user: { id: "user-with-saved-spots" } as any,
        supabase: supabase as any,
        params: {},
      } as any,
    );

    expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(1);
    expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({
      includeBeachIds: [INCLUDED_BEACH_ID_A, INCLUDED_BEACH_ID_B],
    });
  });

  it.each([
    [{ max_drive_minutes: 60 }, 30],
    [{ max_drive_minutes: null }, 30],
    [{ max_drive_minutes: 200 }, 100],
  ])("uses the profile drive range %p as the discovery radius", async (profileRow, expectedMiles) => {
    const supabase = makeSupabaseStub(null, { data: profileRow, error: null });
    const { GET } = await import("@/app/api/surf/discover/route");

    await GET(makeRequest(), {
      user: { id: "user-drive-range" } as any,
      supabase: supabase as any,
      params: {},
    } as any);

    expect(supabase.from).toHaveBeenCalledWith("profiles");
    expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({
      radiusMiles: expectedMiles,
      driveRadiusMiles: expectedMiles,
    });
  });

  describe("widenEmpty", () => {
    const NEAREST = { id: "near-1", name: "Nearest Point", slug: "nearest-point", lat: 41.1, lon: -71.5, distanceMiles: 212.4 };
    const emptyScope = () => ({
      recommendations: [],
      searchCriteria: { maxResults: 10 },
      metadata: {
        outcome: "no_candidates",
        totalBeachesConsidered: 0,
        successfulForecasts: 0,
        partialSuccess: false,
        failedBeaches: 0,
        staleBeaches: 0,
        generated_at: new Date().toISOString(),
      },
      regionalCall: "",
    });

    async function call(query: string, profileRow: Record<string, unknown> | null) {
      const supabase = makeSupabaseStub(null, { data: profileRow, error: null });
      const { GET } = await import("@/app/api/surf/discover/route");
      const response = await GET(makeRequest(query), {
        user: { id: "user-widen" } as any,
        supabase: supabase as any,
        params: {},
      } as any);
      return { response, body: await response.json(), supabase };
    }

    beforeEach(() => {
      mockFindNearestBeach.mockResolvedValue(NEAREST);
    });

    it("widens an empty drive range to 100 miles from the same origin and keeps the surfer's range for ranking", async () => {
      mockDiscoverSurfSpots
        .mockResolvedValueOnce(emptyScope())
        .mockResolvedValueOnce(makeDiscoveryResponse());

      const { response, body } = await call("lat=39.95&lon=-75.16&widenEmpty=1", { max_drive_minutes: 30 });

      expect(response.status).toBe(200);
      expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(2);
      expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({ radiusMiles: 15, driveRadiusMiles: 15 });
      expect(mockDiscoverSurfSpots.mock.calls[1][1]).toMatchObject({
        userLocation: { lat: 39.95, lon: -75.16 },
        radiusMiles: 100,
        driveRadiusMiles: 15,
      });
      expect(body.data.scope).toEqual({ widenedFromMiles: 15 });
      expect(body.data.recommendations).toHaveLength(1);
      expect(mockFindNearestBeach).not.toHaveBeenCalled();
    });

    it("names the nearest beach when an explicit No limit range is empty", async () => {
      mockDiscoverSurfSpots.mockResolvedValue(emptyScope());

      const { response, body, supabase } = await call("lat=39.95&lon=-75.16&widenEmpty=1", { max_drive_minutes: 200 });

      expect(response.status).toBe(200);
      expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(1);
      expect(mockFindNearestBeach).toHaveBeenCalledWith({
        supabase,
        userId: "user-widen",
        location: { lat: 39.95, lon: -75.16 },
      });
      expect(body.data.scope).toEqual({ nearestBeach: NEAREST });
      expect(body.data.recommendations).toEqual([]);
    });

    it("names the nearest beach when the widened range is empty too", async () => {
      mockDiscoverSurfSpots.mockResolvedValue(emptyScope());

      const { body } = await call("lat=39.95&lon=-75.16&widenEmpty=1", { max_drive_minutes: 30 });

      expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(2);
      expect(body.data.scope).toEqual({ nearestBeach: NEAREST });
    });

    it("still answers 200 without a scope when the nearest-beach lookup fails", async () => {
      mockDiscoverSurfSpots.mockResolvedValue(emptyScope());
      mockFindNearestBeach.mockRejectedValueOnce(new Error("boom"));
      const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);

      const { response, body } = await call("lat=39.95&lon=-75.16&widenEmpty=1", { max_drive_minutes: null });

      expect(response.status).toBe(200);
      expect(body.data).not.toHaveProperty("scope");
      warn.mockRestore();
    });

    it.each([
      ["without the opt-in (installed apps)", "lat=39.95&lon=-75.16"],
      ["with an explicit radius", "lat=39.95&lon=-75.16&radius=20&widenEmpty=1"],
      ["for my-spots", "lat=39.95&lon=-75.16&mode=my-spots&widenEmpty=1"],
    ])("leaves an empty result alone %s", async (_label, query) => {
      mockDiscoverSurfSpots.mockResolvedValue(emptyScope());

      const { body } = await call(query, { max_drive_minutes: 30 });

      expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(1);
      expect(mockFindNearestBeach).not.toHaveBeenCalled();
      expect(body.data).not.toHaveProperty("scope");
    });

    it("does not widen when beaches were in range but none had a window", async () => {
      mockDiscoverSurfSpots.mockResolvedValue({
        ...emptyScope(),
        metadata: { ...emptyScope().metadata, outcome: "success", totalBeachesConsidered: 4 },
      });

      const { body } = await call("lat=39.95&lon=-75.16&widenEmpty=1", { max_drive_minutes: 30 });

      expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(1);
      expect(mockFindNearestBeach).not.toHaveBeenCalled();
      expect(body.data).not.toHaveProperty("scope");
    });

    const remoteIncludes = (localCandidatesConsidered: number | null = 0) => {
      const result = makeDiscoveryResponse();
      const remote = result.includedRecommendations[0];
      return {
        ...result,
        recommendations: [],
        includedRecommendations: Array.from({ length: 10 }, (_, index) => ({
          ...remote,
          beach: { ...remote.beach, id: `remote-${index}` },
          distanceMiles: 1300 + index,
        })),
        metadata: {
          ...result.metadata,
          localCandidatesConsidered,
          totalBeachesConsidered: 10,
          successfulForecasts: 10,
        },
      };
    };

    it("names the nearest out-of-range beach in Now despite ten remote includes, without making a remote call", async () => {
      mockDiscoverSurfSpots
        .mockResolvedValueOnce(remoteIncludes())
        .mockResolvedValueOnce(remoteIncludes());

      const { response, body } = await call("lat=39.95&lon=-75.16&mode=now&widenEmpty=1", { max_drive_minutes: 30 });

      expect(response.status).toBe(200);
      expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(2);
      expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({ radiusMiles: 15, driveRadiusMiles: 15 });
      expect(mockDiscoverSurfSpots.mock.calls[1][1]).toMatchObject({ radiusMiles: 100, driveRadiusMiles: 15 });
      expect(body.data.scope).toEqual({ nearestBeach: NEAREST });
      expect(body.data.recommendations).toEqual([]);
      expect(body.data.includedRecommendations.map((rec: { beach: { id: string } }) => rec.beach.id)).toEqual(
        Array.from({ length: 10 }, (_, index) => `remote-${index}`),
      );
      expect(body.data.metadata).toMatchObject({ localCandidatesConsidered: 0, totalBeachesConsidered: 10 });
      expect(mockBuildCanonicalDecisionFromSurfDiscovery).toHaveBeenCalledWith(
        expect.objectContaining({ recommendations: [] }),
      );
    });

    it("does not re-run discovery when already at the 100-mile maximum with only remote includes", async () => {
      mockDiscoverSurfSpots.mockResolvedValueOnce(remoteIncludes());
      const { body } = await call("lat=39.95&lon=-75.16&mode=now&widenEmpty=1", { max_drive_minutes: 200 });
      expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(1);
      expect(body.data.scope).toEqual({ nearestBeach: NEAREST });
      expect(body.data.includedRecommendations).toHaveLength(10);
    });

    it("widens to the same existing 100-mile limit when the wider radius has a local candidate", async () => {
      mockDiscoverSurfSpots
        .mockResolvedValueOnce(remoteIncludes())
        .mockResolvedValueOnce({
          ...makeDiscoveryResponse(),
          metadata: { ...makeDiscoveryResponse().metadata, localCandidatesConsidered: 1 },
        });

      const { body } = await call("lat=39.95&lon=-75.16&mode=now&widenEmpty=1", { max_drive_minutes: 30 });

      expect(body.data.scope).toEqual({ widenedFromMiles: 15 });
      expect(body.data.recommendations).toHaveLength(1);
      expect(mockFindNearestBeach).not.toHaveBeenCalled();
    });

    it("does not widen when a nearby beach exists but scores no rideable window, even with remote includes", async () => {
      mockDiscoverSurfSpots.mockResolvedValueOnce(remoteIncludes(1));

      const { body } = await call("lat=39.95&lon=-75.16&mode=now&widenEmpty=1", { max_drive_minutes: 30 });

      expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(1);
      expect(mockFindNearestBeach).not.toHaveBeenCalled();
      expect(body.data).not.toHaveProperty("scope");
    });

    it("does not claim geographic absence when the nearby lookup did not complete", async () => {
      mockDiscoverSurfSpots.mockResolvedValueOnce(remoteIncludes(null));
      const { body } = await call("lat=39.95&lon=-75.16&mode=now&widenEmpty=1", { max_drive_minutes: 30 });
      expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(1);
      expect(mockFindNearestBeach).not.toHaveBeenCalled();
      expect(body.data).not.toHaveProperty("scope");
    });

    it("retains the original saved forecasts without claiming a wider scope if its lookup is unknown", async () => {
      mockDiscoverSurfSpots
        .mockResolvedValueOnce(remoteIncludes())
        .mockResolvedValueOnce(remoteIncludes(null));
      const { body } = await call("lat=39.95&lon=-75.16&mode=now&widenEmpty=1", { max_drive_minutes: 30 });
      expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(2);
      expect(mockFindNearestBeach).not.toHaveBeenCalled();
      expect(body.data.includedRecommendations).toHaveLength(10);
      expect(body.data).not.toHaveProperty("scope");
    });

    it("preserves an explicit safety hold from the widened lookup without recommending the nearest beach", async () => {
      mockDiscoverSurfSpots
        .mockResolvedValueOnce(remoteIncludes())
        .mockResolvedValueOnce({
          ...emptyScope(),
          metadata: { ...emptyScope().metadata, localCandidatesConsidered: 0 },
          recommendationAvailability: { state: "none", reasonCode: "major_event_hold", holdEpoch: "held-epoch" },
        });
      const { body } = await call("lat=39.95&lon=-75.16&mode=now&widenEmpty=1", { max_drive_minutes: 30 });
      expect(mockFindNearestBeach).not.toHaveBeenCalled();
      expect(body.data).not.toHaveProperty("scope");
      expect(body.data.recommendationAvailability).toEqual({
        state: "none", reasonCode: "major_event_hold", holdEpoch: "held-epoch",
      });
      expect(body.data.recommendations).toEqual([]);
    });

    it("does not label the nearest beach out of range when the lookup finds one within 100 miles", async () => {
      mockDiscoverSurfSpots.mockResolvedValue(remoteIncludes());
      mockFindNearestBeach.mockResolvedValueOnce({ ...NEAREST, distanceMiles: 55 });
      const { body } = await call("lat=39.95&lon=-75.16&mode=now&widenEmpty=1", { max_drive_minutes: 30 });
      expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(2);
      expect(mockFindNearestBeach).toHaveBeenCalledTimes(1);
      expect(body.data).not.toHaveProperty("scope");
      expect(body.data.recommendations).toEqual([]);
    });

    it("returns a retryable error when the widened discovery fails", async () => {
      mockDiscoverSurfSpots
        .mockResolvedValueOnce(emptyScope())
        .mockRejectedValueOnce(new Error("timeout"));

      const { response } = await call("lat=39.95&lon=-75.16&widenEmpty=1", { max_drive_minutes: 30 });

      expect(response.status).toBeGreaterThanOrEqual(500);
    });
  });

  it("lets an explicit request radius win over the profile drive range", async () => {
    const supabase = makeSupabaseStub(null, { data: { max_drive_minutes: 30 }, error: null });
    const { GET } = await import("@/app/api/surf/discover/route");

    await GET(makeRequest("lat=32.7157&lon=-117.1611&radius=50"), {
      user: { id: "user-explicit-radius" } as any,
      supabase: supabase as any,
      params: {},
    } as any);

    expect(supabase.from).not.toHaveBeenCalledWith("profiles");
    expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({ radiusMiles: 50 });
    expect(mockDiscoverSurfSpots.mock.calls[0][1]).not.toHaveProperty("driveRadiusMiles");
  });

  it("uses the never-set default radius when the profile drive range cannot be read", async () => {
    const supabase = makeSupabaseStub(null, { data: null, error: { message: "boom" } });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const { GET } = await import("@/app/api/surf/discover/route");

    const response = await GET(makeRequest(), {
      user: { id: "user-profile-error" } as any,
      supabase: supabase as any,
      params: {},
    } as any);

    expect(response.status).toBe(200);
    expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({ radiusMiles: 30, driveRadiusMiles: 30 });
    warn.mockRestore();
  });

  it("passes now discovery mode through to the discovery orchestrator", async () => {
    const supabase = makeSupabaseStub(null);
    const { GET } = await import("@/app/api/surf/discover/route");

    await GET(makeRequest("lat=32.7157&lon=-117.1611&mode=now"), {
      user: { id: "user-now-mode" } as any,
      supabase: supabase as any,
      params: {},
    } as any);

    expect(mockDiscoverSurfSpots).toHaveBeenCalledTimes(1);
    expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({
      discoveryMode: "now",
    });
  });

  it("rejects malformed includeBeachIds before calling discovery", async () => {
    const supabase = makeSupabaseStub(null);
    const { GET } = await import("@/app/api/surf/discover/route");

    const response = await GET(
      makeRequest("lat=32.7157&lon=-117.1611&includeBeachIds=not-a-uuid"),
      {
        user: { id: "user-bad-include" } as any,
        supabase: supabase as any,
        params: {},
      } as any,
    );

    expect(response.status).toBe(400);
    expect(mockDiscoverSurfSpots).not.toHaveBeenCalled();
    expect(response.headers.get("Cache-Control")).toBe(
      "private, no-store, no-cache, must-revalidate",
    );
  });

  it("trialing user with future expires_at → isPro:true", async () => {
    const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const supabase = makeSupabaseStub({
      is_pro: false,
      is_trialing: true,
      billing_issue: false,
      expires_at: future,
    });

    const { GET } = await import("@/app/api/surf/discover/route");
    await GET(makeRequest(), {
      user: { id: "user-trial" } as any,
      supabase: supabase as any,
      params: {},
    } as any);

    expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({ isPro: true });
  });

  it("expired Pro (no billing_issue) → isPro:false (stale mirror)", async () => {
    const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const supabase = makeSupabaseStub({
      is_pro: true,
      is_trialing: false,
      billing_issue: false,
      expires_at: past,
    });

    const { GET } = await import("@/app/api/surf/discover/route");
    await GET(makeRequest(), {
      user: { id: "user-expired" } as any,
      supabase: supabase as any,
      params: {},
    } as any);

    expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({ isPro: false });
  });

  it("no entitlement row → isPro:false (free)", async () => {
    const supabase = makeSupabaseStub(null);

    const { GET } = await import("@/app/api/surf/discover/route");
    await GET(makeRequest(), {
      user: { id: "user-free" } as any,
      supabase: supabase as any,
      params: {},
    } as any);

    expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({ isPro: false });
  });

  it("billing-issue carve-out: expired AND billing_issue=true → isPro:true", async () => {
    // Apple's ≤60d / Google's ≤30d retry window: the mirror legitimately
    // keeps is_pro=true with expires_at in the past while billing_issue=true.
    const past = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const supabase = makeSupabaseStub({
      is_pro: true,
      is_trialing: false,
      billing_issue: true,
      expires_at: past,
    });

    const { GET } = await import("@/app/api/surf/discover/route");
    await GET(makeRequest(), {
      user: { id: "user-billing-issue" } as any,
      supabase: supabase as any,
      params: {},
    } as any);

    expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({ isPro: true });
  });

  it("paid/trial users receive full recommendations with a conservative personalExplanation", async () => {
    mockDiscoverSurfSpots.mockResolvedValue(makeDiscoveryResponse());

    const response = await callDiscoverRoute({
      is_pro: true,
      is_trialing: false,
      billing_issue: false,
      expires_at: null,
    });
    const body = await response.json();

    expect(body.data.entitlement).toMatchObject({
      tier: "premium",
      hasPaidAccess: true,
      canSeeBestSpot: true,
    });
    expect(body.data.lockedBestSpotTeaser).toBeNull();
    expect(body.data.recommendations).toHaveLength(1);
    expect(body.data.includedRecommendations).toHaveLength(1);
    expect(body.data.recommendations[0].beach).toMatchObject({
      id: "beach-secret-id",
      name: "Ocean Beach Pier",
      slug: "ocean-beach-pier",
      photo_url: "https://cdn.quiver.test/ob.jpg",
    });
    expect(body.data.recommendations[0].personalExplanation).toEqual(
      expect.stringContaining("Light NE wind.")
    );
    expect(body.data.recommendations[0].personalExplanation).toEqual(
      expect.stringContaining("Rising tide.")
    );
    expect(body.data.recommendations[0].personalExplanation).not.toEqual(
      expect.stringContaining("engagement")
    );
    expect(body.data.sessionDecision).toMatchObject({
      schemaVersion: "canonical-session-decision.v1",
      verdict: "no",
      selection: null,
    });
    expect(mockBuildCanonicalDecisionFromSurfDiscovery).toHaveBeenCalledWith(
      expect.objectContaining({
        profileExperience: "advanced",
        recommendationAvailability: {
          state: "available",
          holdEpoch: "route-epoch",
        },
        recommendations: [expect.any(Object)],
      }),
    );
  });

  it("preserves recommendation discriminator metadata in the route response", async () => {
    mockDiscoverSurfSpots.mockResolvedValue(makeDiscoveryResponse());

    const response = await callDiscoverRoute({
      is_pro: true,
      is_trialing: false,
      billing_issue: false,
      expires_at: null,
    });
    const body = await response.json();

    expect(body.data.recommendations[0]).toMatchObject({
      kind: "custom_spot",
      customSpotId: "custom-spot-contract-id",
      visibility: "public",
      isOwn: false,
    });
    expect(body.data.includedRecommendations[0]).toMatchObject({
      kind: "beach",
      customSpotId: null,
      visibility: null,
      isOwn: false,
    });
  });

  it("free users receive recommendations when the best-spot gate is not enabled", async () => {
    mockDiscoverSurfSpots.mockResolvedValue(makeDiscoveryResponse());

    const response = await callDiscoverRoute(null);
    const body = await response.json();

    expect(body.data.entitlement).toMatchObject({
      tier: "free",
      hasPaidAccess: false,
      canSeeBestSpot: false,
    });
    expect(body.data.lockedBestSpotTeaser).toBeNull();
    expect(body.data.recommendations).toHaveLength(1);
    expect(body.data.includedRecommendations).toHaveLength(1);
    expect(body.data.recommendations[0].beach).toMatchObject({
      id: "beach-secret-id",
      name: "Ocean Beach Pier",
      slug: "ocean-beach-pier",
    });
    expect(body.data.recommendations[0].personalExplanation).toBeUndefined();
  });

  it("free users receive teaser-safe regional context when the best-spot gate is enabled", async () => {
    process.env.SURF_DISCOVERY_BEST_SPOT_GATE = "1";
    mockDiscoverSurfSpots.mockResolvedValue(makeDiscoveryResponse());

    const response = await callDiscoverRoute(null);
    const body = await response.json();
    const responseText = JSON.stringify(body.data);

    expect(body.data.entitlement).toMatchObject({
      tier: "free",
      hasPaidAccess: false,
      canSeeBestSpot: false,
    });
    expect(body.data.recommendations).toEqual([]);
    expect(body.data.includedRecommendations).toEqual([]);
    expect(body.data.regionalCall).toBe("Cleanest window is before lunch.");
    expect(body.data.eveningTransition).toMatchObject({
      active: true,
      restOfToday: {
        summary: "Morning session",
        conditions: "lighter wind, easing tide",
        waveHeight: "3-4 ft",
      },
      tomorrowRegionalCall: "Tomorrow morning has another clean regional window.",
    });
    expect(body.data.lockedBestSpotTeaser).toMatchObject({
      title: expect.any(String),
      subtitle: expect.stringContaining("Unlock Pro"),
      approximateArea: expect.any(String),
      approximateTime: expect.any(String),
      confidence: expect.any(Number),
      scoreBand: "80-89",
      conditionSummary: expect.any(String),
    });
    expect(body.data.recommendationAvailability).toEqual({
      state: "available",
      holdEpoch: "route-epoch",
    });
    expect(mockSanitizeSerializationBoundary).toHaveBeenCalledWith(
      expect.objectContaining({ recommendations: [expect.any(Object)] }),
      "advanced",
    );
    expect(responseText).not.toContain("beach-secret-id");
    expect(responseText).not.toContain("Ocean Beach Pier");
    expect(responseText).not.toContain("ocean-beach-pier");
    expect(responseText).not.toContain("https://cdn.quiver.test/ob.jpg");
    expect(responseText).not.toContain("https://cams.quiver.test/ob");
    expect(responseText).not.toContain("included-secret-id");
    expect(responseText).not.toContain("Saved Secret Beach");
    expect(responseText).not.toContain("https://cdn.quiver.test/saved.jpg");
  });

  describe("founding access", () => {
    beforeEach(() => {
      process.env.SURF_DISCOVERY_BEST_SPOT_GATE = "1";
      mockDiscoverSurfSpots.mockResolvedValue(makeDiscoveryResponse());
    });

    it("ON: a free user is treated as paid while tier stays free", async () => {
      mockResolveFeatureAccess.mockImplementation(featureAccessOn);

      const response = await callDiscoverRoute(null);
      const body = await response.json();

      expect(mockResolveFeatureAccess).toHaveBeenCalledWith("user-contract", false, { billingIssue: false });
      expect(body.data.entitlement).toEqual({
        tier: "free",
        hasPaidAccess: true,
        canSeeBestSpot: true,
        foundingAccess: true,
      });
      expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({ isPro: true });
      expect(body.data.lockedBestSpotTeaser).toBeNull();
      expect(body.data.recommendations[0].beach).toMatchObject({ id: "beach-secret-id" });
      expect(body.data.recommendations[0].personalExplanation).toEqual(expect.any(String));
    });

    it("OFF: a free user keeps today's gates and a false foundingAccess", async () => {
      const response = await callDiscoverRoute(null);
      const body = await response.json();

      expect(body.data.entitlement).toEqual({
        tier: "free",
        hasPaidAccess: false,
        canSeeBestSpot: false,
        foundingAccess: false,
      });
      expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({ isPro: false });
      expect(body.data.recommendations).toEqual([]);
      expect(body.data.lockedBestSpotTeaser).toMatchObject({ subtitle: expect.stringContaining("Unlock Pro") });
    });

    it("ON: a billing-issue row without Pro is not founding and keeps today's gates", async () => {
      mockResolveFeatureAccess.mockImplementation(featureAccessOn);

      const response = await callDiscoverRoute({ is_pro: false, is_trialing: false, billing_issue: true });
      const body = await response.json();

      expect(mockResolveFeatureAccess).toHaveBeenCalledWith("user-contract", false, { billingIssue: true });
      expect(body.data.entitlement).toEqual({
        tier: "free",
        hasPaidAccess: false,
        canSeeBestSpot: false,
        foundingAccess: false,
      });
      expect(mockDiscoverSurfSpots.mock.calls[0][1]).toMatchObject({ isPro: false });
    });

    it("ON: a Pro user keeps tier premium and is not marked founding", async () => {
      mockResolveFeatureAccess.mockImplementation(featureAccessOn);

      const response = await callDiscoverRoute({ is_pro: true });
      const body = await response.json();

      expect(mockResolveFeatureAccess).toHaveBeenCalledWith("user-contract", true, { billingIssue: false });
      expect(body.data.entitlement).toEqual({
        tier: "premium",
        hasPaidAccess: true,
        canSeeBestSpot: true,
        foundingAccess: false,
      });
    });
  });

  it("sanitizes after calibration and before entitlement gating using verified profile experience", async () => {
    mockDiscoverSurfSpots.mockResolvedValue(makeDiscoveryResponse());
    mockSanitizeSerializationBoundary.mockImplementationOnce(
      async (discovery) => ({
        ...discovery,
        recommendations: [],
        includedRecommendations: [],
        regionalCall: "",
        recommendationAvailability: {
          state: "none",
          reasonCode: "major_event_hold",
          holdEpoch: "fresh-route-epoch",
        },
      }),
    );

    const response = await callDiscoverRoute({
      is_pro: true,
      is_trialing: false,
      billing_issue: false,
      expires_at: null,
    });
    const body = await response.json();

    expect(mockGetProfileExperienceLevel).toHaveBeenCalledWith(
      expect.anything(),
      "user-contract",
    );
    expect(mockSanitizeSerializationBoundary).toHaveBeenCalledWith(
      expect.objectContaining({
        recommendations: [
          expect.objectContaining({
            forecast: expect.objectContaining({ isCalibrated: false }),
          }),
        ],
      }),
      "advanced",
    );
    expect(body.data.recommendations).toEqual([]);
    expect(body.data.recommendationAvailability).toEqual({
      state: "none",
      reasonCode: "major_event_hold",
      holdEpoch: "fresh-route-epoch",
    });
  });

  it("does not derive a free-user teaser from a candidate removed by the fresh hold boundary", async () => {
    process.env.SURF_DISCOVERY_BEST_SPOT_GATE = "1";
    mockDiscoverSurfSpots.mockResolvedValue(makeDiscoveryResponse());
    mockSanitizeSerializationBoundary.mockImplementationOnce(
      async (discovery) => ({
        ...discovery,
        recommendations: [],
        recommendationsV2: undefined,
        includedRecommendations: [],
        regionalCall: "",
        recommendationAvailability: {
          state: "none",
          reasonCode: "major_event_hold",
          holdEpoch: "held-route-epoch",
        },
      }),
    );

    const response = await callDiscoverRoute(null);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.recommendations).toEqual([]);
    expect(body.data.lockedBestSpotTeaser).toBeNull();
    expect(body.data.recommendationAvailability).toEqual({
      state: "none",
      reasonCode: "major_event_hold",
      holdEpoch: "held-route-epoch",
    });
  });

  it.each([
    ["timeout", 504],
    ["forecast_unavailable", 503],
    ["internal_error", 503],
  ])("includes completed and pending dependency timings on %s (%i)", async (code, status) => {
    mockDiscoverSurfSpots.mockImplementationOnce(async (_userId, options) => {
      await options.stageTimer?.time("favorites", async () => undefined);
      options.stageTimer?.start("forecasts");
      const stageTimings = options.stageTimer?.snapshot();
      options.stageTimer?.end("forecasts");
      throw Object.assign(new Error("private failure details"), {
        code,
        stageTimings,
      });
    });

    const response = await callDiscoverRoute(null);
    const header = response.headers.get("Server-Timing") ?? "";

    expect(response.status).toBe(status);
    expect(header).toMatch(/(?:^|, )d-favorites;dur=\d+(?:,|$)/);
    expect(header).toMatch(/(?:^|, )d-forecasts;desc="pending";dur=\d+(?:,|$)/);
    expect(header).toMatch(/(?:^|, )entitlement;dur=\d+(?:,|$)/);
    expect(header).toMatch(/(?:^|, )discover;dur=\d+(?:,|$)/);
    expect(header).toMatch(/(?:^|, )total;dur=\d+(?:,|$)/);
    expect(header).not.toContain("private failure details");
    expect(response.headers.get("Retry-After")).toMatch(/^\d+$/);
    expect(await response.json()).toEqual({
      success: false,
      error: "Recommendations are temporarily unavailable",
      code,
      retryable: true,
    });
  });

  it("includes dependency timings on a hold-state 503 after discovery", async () => {
    mockDiscoverSurfSpots.mockImplementationOnce(async (_userId, options) => {
      await options.stageTimer?.time("favorites", async () => undefined);
      return makeDiscoveryResponse();
    });
    mockSanitizeSerializationBoundary.mockImplementationOnce(async (discovery) => ({
      ...discovery,
      recommendationAvailability: { state: "none", reasonCode: "hold_state_unavailable" },
    }));

    const response = await callDiscoverRoute(null);

    expect(response.status).toBe(503);
    expect(response.headers.get("Server-Timing")).toMatch(/d-favorites;dur=\d+/);
    expect(response.headers.get("Server-Timing")).toMatch(/holds;dur=\d+/);
  });

  it("adds dependency timings on success while bounding and sanitizing the header", async () => {
    mockDiscoverSurfSpots.mockImplementationOnce(async (_userId, options) => {
      await options.stageTimer?.time("favorites", async () => undefined);
      options.onStageTiming?.('user-id;desc="private"', 5);
      for (let i = 0; i < 100; i++) options.onStageTiming?.("candidates", 12);
      return makeDiscoveryResponse();
    });

    const response = await callDiscoverRoute(null);
    const header = response.headers.get("Server-Timing") ?? "";

    expect(response.status).toBe(200);
    expect(header).toMatch(/d-favorites;dur=\d+/);
    expect(header).toContain("entitlement;dur=");
    expect(header).toContain("discover-candidates;dur=12");
    expect(header).toContain("holds;dur=");
    expect(header).toContain("total;dur=");
    expect(header).not.toContain("user-id");
    expect(header).not.toContain("private");
    expect(header.length).toBeLessThanOrEqual(1000);
    expect(header.split(", ").length).toBeLessThanOrEqual(33);
  });

  it("caps a full failure snapshot and excludes unknown dependency names", async () => {
    const stages = DISCOVERY_STAGES.map((stage) => ({ stage, durationMs: 12000 }));
    mockDiscoverSurfSpots.mockRejectedValueOnce(Object.assign(new Error("timeout"), {
      code: "timeout",
      stageTimings: {
        pending: [...stages, { stage: 'private-id;desc="injected"', durationMs: 1 }],
        completed: stages,
      },
    }));

    const response = await callDiscoverRoute(null);
    const header = response.headers.get("Server-Timing") ?? "";

    expect(response.status).toBe(504);
    expect(header).toContain('d-favorites;desc="pending";dur=12000');
    expect(header).toContain("total;dur=");
    expect(header).not.toContain("private-id");
    expect(header).not.toContain("injected");
    expect(header.length).toBeLessThanOrEqual(1000);
    expect(header.split(", ").length).toBeLessThanOrEqual(33);
    expect(header.split(", ").length).toBeLessThan(stages.length * 2);
  });

  it("reports per-stage Server-Timing without changing the body", async () => {
    mockDiscoverSurfSpots.mockImplementation(async (_userId, options) => {
      options.onStageTiming?.("candidates", 12);
      options.onStageTiming?.("forecasts", 34);
      options.onStageTiming?.("finalize", 5);
      return makeDiscoveryResponse();
    });
    const response = await callDiscoverRoute(null);
    const serverTiming = response.headers.get("Server-Timing") ?? "";

    expect(response.status).toBe(200);
    for (const stage of [
      "entitlement;dur=",
      "discover-candidates;dur=12",
      "discover-forecasts;dur=34",
      "discover-finalize;dur=5",
      "discover;dur=",
      "holds;dur=",
      "total;dur=",
    ]) {
      expect(serverTiming).toContain(stage);
    }
    const body = await response.json();
    expect(body.data).not.toHaveProperty("timings");
  });

  it("reads calibration from the beach row discovery already loaded", async () => {
    const discovery = makeDiscoveryResponse();
    (discovery.recommendations[0].beach as Record<string, unknown>).shoaling_factors = {
      version: 1,
    };
    (discovery.includedRecommendations[0].beach as Record<string, unknown>).shoaling_factors =
      null;
    mockDiscoverSurfSpots.mockResolvedValue(discovery);
    const supabase = makeSupabaseStub(null);
    const { GET } = await import("@/app/api/surf/discover/route");
    const response = await GET(makeRequest(), {
      user: { id: "user-contract" } as any,
      supabase: supabase as any,
      params: {},
    } as any);

    expect(response.status).toBe(200);
    expect(supabase.from).not.toHaveBeenCalledWith("beaches");
    expect(mockSanitizeSerializationBoundary).toHaveBeenCalledWith(
      expect.objectContaining({
        recommendations: [
          expect.objectContaining({
            forecast: expect.objectContaining({ isCalibrated: true }),
          }),
        ],
        includedRecommendations: [
          expect.objectContaining({
            forecast: expect.objectContaining({ isCalibrated: false }),
          }),
        ],
      }),
      expect.anything(),
    );
  });

  it("never returns 304 or ETag and sends the exact private no-store policy", async () => {
    mockDiscoverSurfSpots.mockResolvedValue(makeDiscoveryResponse());
    const supabase = makeSupabaseStub(null);
    const { GET } = await import("@/app/api/surf/discover/route");
    const response = await GET(
      new NextRequest(
        "http://localhost:3000/api/surf/discover?lat=32.7157&lon=-117.1611",
        { headers: { "If-None-Match": '"stale-etag"' } },
      ),
      {
        user: { id: "user-contract" } as any,
        supabase: supabase as any,
        params: {},
      } as any,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("ETag")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe(
      "private, no-store, no-cache, must-revalidate",
    );
  });
});
