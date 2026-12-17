type CanonicalServiceModule = {
  resolveCanonicalSessionDecisionContext: (
    input: unknown,
    dependencies: { discoverSurfSpots: jest.Mock },
  ) => Promise<unknown>;
};

jest.mock("@/lib/recommendations/selection", () => ({
  rankBeaches: jest.fn(async (beaches: Array<{ id: string }>) => beaches),
}));

jest.mock("@/lib/recommendations/major-event-hold/service", () => ({
  evaluateMajorEventHoldCandidates: jest.fn(),
}));

function loadService(): CanonicalServiceModule {
  return require("@/lib/recommendations/canonical-decision/service") as CanonicalServiceModule;
}

function discoveryRecommendation(): Record<string, unknown> {
  return {
    recommendationId: "beach:shores:2026-07-23T15:00:00.000Z",
    beach: {
      id: "shores",
      name: "La Jolla Shores",
      skill_level: "beginner",
    },
    window: {
      start: new Date("2026-07-23T15:00:00.000Z"),
      end: new Date("2026-07-23T18:00:00.000Z"),
      timezone: "America/Los_Angeles",
    },
    forecast: {
      id: "forecast-shores",
      beach_id: "shores",
      forecast_at: "2026-07-23T15:00:00.000Z",
      wave_height: "2-3 ft",
    },
    score: 78,
    recommendationLabel: "Worth it",
  };
}

describe("canonical session decision service", () => {
  it.each(['advisory', 'closure'])('records the %s status of a requested beach removed by water-quality ranking', async (status) => {
    const { resolveCanonicalSessionDecisionContext } = loadService();
    const { rankBeaches } = jest.requireMock('@/lib/recommendations/selection') as { rankBeaches: jest.Mock };
    rankBeaches.mockImplementationOnce(async (_beaches: unknown[], options: { onWaterQualityResolution: (resolution: unknown) => void }) => {
      options.onWaterQualityResolution({
        state: 'resolved', heldBeachIds: ['shores'],
        waterQualityStatusByBeachId: { shores: status }, epoch: 'water-quality-test',
      });
      return [];
    });
    const discoverSurfSpots = jest.fn().mockResolvedValue({
      recommendations: [discoveryRecommendation()],
      recommendationAvailability: { state: 'available', holdEpoch: 'test' },
    });

    const result = await resolveCanonicalSessionDecisionContext({
      userId: 'user-1',
      profileExperience: 'intermediate',
      anchorTime: '2026-07-22T18:00:00.000Z',
      scope: { kind: 'plan_next_session', windowStart: '2026-07-22T18:00:00.000Z', windowEnd: '2026-07-23T18:00:00.000Z', timezone: 'America/Los_Angeles' },
      candidateBeachIds: ['shores'],
      discoveryOptions: { userLocation: { lat: 32.83, lon: -117.27 }, includeBeachIds: ['shores'] },
    }, { discoverSurfSpots }) as { decision: { reasonCode: string; candidateRejection: unknown } };

    expect(result.decision.reasonCode).toBe('no_candidates');
    expect(result.decision.candidateRejection).toEqual({
      gate: 'water_quality_hold',
      observed: { status },
      allowed: { status: 'open' },
    });
  });

  it('does not infer a closure if ranking supplies no hold evidence', async () => {
    const { resolveCanonicalSessionDecisionContext } = loadService();
    const { rankBeaches } = jest.requireMock('@/lib/recommendations/selection') as { rankBeaches: jest.Mock };
    rankBeaches.mockResolvedValueOnce([]);
    const discoverSurfSpots = jest.fn().mockResolvedValue({
      recommendations: [discoveryRecommendation()],
      recommendationAvailability: { state: 'available', holdEpoch: 'test' },
    });

    const result = await resolveCanonicalSessionDecisionContext({
      userId: 'user-1', profileExperience: 'intermediate', anchorTime: '2026-07-22T18:00:00.000Z',
      scope: { kind: 'plan_next_session', windowStart: '2026-07-22T18:00:00.000Z', windowEnd: '2026-07-23T18:00:00.000Z', timezone: 'America/Los_Angeles' },
      candidateBeachIds: ['shores'],
      discoveryOptions: { userLocation: { lat: 32.83, lon: -117.27 }, includeBeachIds: ['shores'] },
    }, { discoverSurfSpots }) as { decision: { candidateRejection: unknown } };

    expect(result.decision.candidateRejection).toEqual({ gate: 'window_selection' });
  });

  it('passes an included beach rejection into the canonical no-candidates decision', async () => {
    const { resolveCanonicalSessionDecisionContext } = loadService();
    const candidateRejection = { gate: 'horizon', observed: { hoursAhead: 27 }, allowed: { maximumHoursAhead: 24 } };
    const discoverSurfSpots = jest.fn().mockResolvedValue({
      recommendations: [],
      includedRecommendations: [],
      candidateRejections: { shores: candidateRejection },
      recommendationAvailability: { state: 'available', holdEpoch: 'test' },
    });
    const result = await resolveCanonicalSessionDecisionContext({
      userId: 'user-1',
      profileExperience: 'intermediate',
      anchorTime: '2026-07-22T18:00:00.000Z',
      scope: { kind: 'plan_next_session', windowStart: '2026-07-22T18:00:00.000Z', windowEnd: '2026-07-23T18:00:00.000Z', timezone: 'America/Los_Angeles' },
      candidateBeachIds: ['shores'],
      discoveryOptions: { userLocation: { lat: 32.83, lon: -117.27 }, includeBeachIds: ['shores'] },
    }, { discoverSurfSpots }) as { decision: { reasonCode: string; candidateRejection: unknown } };

    expect(result.decision.reasonCode).toBe('no_candidates');
    expect(result.decision.candidateRejection).toEqual(candidateRejection);
  });
  it("passes a null viewer through to discovery for anonymous decisions", async () => {
    const { resolveCanonicalSessionDecisionContext } = loadService();
    const discoverSurfSpots = jest.fn().mockResolvedValue({
      recommendations: [],
      recommendationAvailability: {
        state: "available",
        holdEpoch: "anonymous",
      },
    });

    await resolveCanonicalSessionDecisionContext(
      {
        userId: null,
        profileExperience: null,
        anchorTime: "2026-07-22T18:00:00.000Z",
        scope: {
          kind: "plan_next_session",
          windowStart: "2026-07-22T18:00:00.000Z",
          windowEnd: "2026-07-23T18:00:00.000Z",
          timezone: "America/Los_Angeles",
        },
        discoveryOptions: {
          userLocation: { lat: 32.83, lon: -117.27 },
          horizonHours: 24,
        },
      },
      { discoverSurfSpots },
    );

    expect(discoverSurfSpots).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ maxResults: 60 }),
    );
  });

  it("restricts the canonical decision to explicitly requested candidate beaches", async () => {
    const { resolveCanonicalSessionDecisionContext } = loadService();
    const requestedBeach = {
      ...discoveryRecommendation(),
      recommendationId: "beach:bowls:2026-07-23T16:00:00.000Z",
      beach: {
        id: "bowls",
        name: "Ala Moana Bowls",
        skill_level: "intermediate",
      },
      window: {
        start: new Date("2026-07-23T16:00:00.000Z"),
        end: new Date("2026-07-23T19:00:00.000Z"),
        timezone: "Pacific/Honolulu",
      },
      forecast: {
        id: "forecast-bowls",
        beach_id: "bowls",
        forecast_at: "2026-07-23T16:00:00.000Z",
        wave_height: "3-4 ft",
      },
      score: 70,
      recommendationLabel: "Maybe",
    };
    const discovery = {
      recommendations: [discoveryRecommendation()],
      includedRecommendations: [requestedBeach],
      recommendationAvailability: {
        state: "available",
        holdEpoch: "hold-epoch-1",
      },
    };
    const discoverSurfSpots = jest.fn().mockResolvedValue(discovery);

    const result = (await resolveCanonicalSessionDecisionContext(
      {
        userId: "user-1",
        profileExperience: "intermediate",
        anchorTime: "2026-07-22T18:00:00.000Z",
        scope: {
          kind: "plan_next_session",
          windowStart: "2026-07-22T18:00:00.000Z",
          windowEnd: "2026-07-23T20:00:00.000Z",
          timezone: "Pacific/Honolulu",
        },
        candidateBeachIds: ["bowls"],
        discoveryOptions: {
          includeBeachIds: ["bowls"],
          horizonHours: 24,
        },
      },
      { discoverSurfSpots },
    )) as {
      decision: { selection: { beachId: string } | null };
      discovery: Record<string, unknown>;
    };

    expect(result.decision.selection?.beachId).toBe("bowls");
    expect(result.discovery).toBe(discovery);
  });

  it("returns the exact discovery payload used to make the decision", async () => {
    const { resolveCanonicalSessionDecisionContext } = loadService();
    const discovery = {
      recommendations: [discoveryRecommendation()],
      recommendationAvailability: {
        state: "available",
        holdEpoch: "hold-epoch-1",
      },
    };
    const discoverSurfSpots = jest.fn().mockResolvedValue(discovery);

    const result = (await resolveCanonicalSessionDecisionContext(
      {
        userId: "user-1",
        profileExperience: "beginner",
        anchorTime: "2026-07-22T18:00:00.000Z",
        scope: {
          kind: "plan_next_session",
          windowStart: "2026-07-22T18:00:00.000Z",
          windowEnd: "2026-07-23T18:00:00.000Z",
          timezone: "America/Los_Angeles",
        },
        discoveryOptions: { horizonHours: 24 },
      },
      { discoverSurfSpots },
    )) as {
      decision: { selection: { candidateId: string } | null };
      discovery: Record<string, unknown>;
    };

    expect(result.discovery).toBe(discovery);
    expect(result.decision.selection?.candidateId).toBe(
      "beach:shores:2026-07-23T15:00:00.000Z",
    );
  });

  it("removes only the held recommendation from the discovery it returns", async () => {
    const { resolveCanonicalSessionDecisionContext } = loadService();
    const { evaluateMajorEventHoldCandidates } = jest.requireMock(
      "@/lib/recommendations/major-event-hold/service",
    ) as { evaluateMajorEventHoldCandidates: jest.Mock };
    const holdEpoch = "hold-epoch-1";
    // The hold boundary accepts only UUID beach ids.
    const shoresId = "11111111-1111-4111-8111-111111111111";
    const shores = { id: shoresId, name: "La Jolla Shores", skill_level: "beginner" };
    const held = {
      ...discoveryRecommendation(),
      recommendationId: `beach:${shoresId}:2026-07-23T15:00:00.000Z`,
      beach: shores,
      window: {
        start: new Date("2026-07-23T15:00:00.000Z"),
        end: new Date("2026-07-23T18:00:00.000Z"),
        displayWindowStart: new Date("2026-07-23T15:00:00.000Z"),
        displayWindowEnd: new Date("2026-07-23T20:00:00.000Z"),
        timezone: "America/Los_Angeles",
      },
    };
    const kept = {
      ...discoveryRecommendation(),
      recommendationId: `beach:${shoresId}:2026-07-23T21:00:00.000Z`,
      beach: shores,
      window: {
        start: new Date("2026-07-23T21:00:00.000Z"),
        end: new Date("2026-07-23T23:00:00.000Z"),
        timezone: "America/Los_Angeles",
      },
    };
    const otherBeach = {
      ...discoveryRecommendation(),
      recommendationId: "beach:22222222-2222-4222-8222-222222222222:2026-07-23T15:00:00.000Z",
      beach: { id: "22222222-2222-4222-8222-222222222222", name: "Windansea", skill_level: "advanced" },
    };
    const recommendationsV2 = { state: "ready", hero: null, items: [], watch_window: null };
    evaluateMajorEventHoldCandidates.mockImplementationOnce(
      async ({ candidates }: { candidates: Array<{ candidateId: string }> }) =>
        candidates.map(({ candidateId }) => (candidateId === held.recommendationId
          ? {
              candidateId,
              evaluation: {
                outcome: "explicit_none", reasonCode: "major_event_hold", holdIds: ["hold-1"],
                expiresAt: "2026-07-24T00:00:00.000Z", holdEpoch,
              },
              recommendationAvailability: {
                state: "none", reasonCode: "major_event_hold",
                expiresAt: "2026-07-24T00:00:00.000Z", holdEpoch,
              },
            }
          : {
              candidateId,
              evaluation: { outcome: "allow", holdIds: [], holdEpoch },
              recommendationAvailability: { state: "available", holdEpoch },
            })),
    );
    const discovery = {
      recommendations: [held, otherBeach],
      includedRecommendations: [kept],
      recommendationsV2,
      recommendationAvailability: { state: "available", holdEpoch: "discovery-epoch" },
    };
    const discoverSurfSpots = jest.fn().mockResolvedValue(discovery);

    const result = (await resolveCanonicalSessionDecisionContext({
      userId: "user-1",
      profileExperience: "intermediate",
      anchorTime: "2026-07-22T18:00:00.000Z",
      scope: { kind: "plan_next_session", windowStart: "2026-07-22T18:00:00.000Z", windowEnd: "2026-07-24T00:00:00.000Z", timezone: "America/Los_Angeles" },
      candidateBeachIds: [shoresId],
      discoveryOptions: { includeBeachIds: [shoresId], horizonHours: 24 },
    }, { discoverSurfSpots })) as {
      decision: { selection: { candidateId: string } | null };
      discovery: Record<string, unknown>;
    };

    expect(result.decision.selection?.candidateId).toBe(kept.recommendationId);
    expect(result.discovery.recommendations).toEqual([otherBeach]);
    expect(result.discovery.includedRecommendations).toEqual([kept]);
    expect(result.discovery.recommendationsV2).toBe(recommendationsV2);
    expect(result.discovery.recommendationAvailability).toEqual({ state: "available", holdEpoch });
  });
});
