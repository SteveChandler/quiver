import "server-only";

import { CANDIDATE_POOL_LIMIT } from "@/lib/services/discovery/candidate-pool-builder";
import { discoverSurfSpots } from "@/lib/services/surf-discovery-service";
import { sanitizeSurfDiscoveryForSerializationMajorEventHold } from "@/lib/services/discovery/major-event-hold";
import { evaluateMajorEventHoldCandidates } from "@/lib/recommendations/major-event-hold/service";
import type {
  SurfDiscoveryOptions,
  SurfDiscoveryRecommendation,
  SurfDiscoveryResponse,
} from "@/types/personalization";
import { buildCanonicalDecisionFromSurfDiscovery } from "./discovery-adapter";
import { rankBeaches } from "@/lib/recommendations/selection";
import { waterQualityCandidateRejection } from "@/lib/recommendations/major-event-hold/candidate-rejection";
import type { WaterQualityHoldResolution } from "@/lib/recommendations/major-event-hold/water-quality";
import type {
  CanonicalDecisionScope,
  CanonicalSessionDecision,
} from "./types";

interface ResolveCanonicalSessionDecisionInput {
  userId: string | null;
  profileExperience: unknown;
  anchorTime: string;
  scope: CanonicalDecisionScope;
  /** Restrict verdict selection to these beaches while preserving discovery context. */
  candidateBeachIds?: readonly string[];
  discoveryOptions: Omit<SurfDiscoveryOptions, "maxResults">;
}

interface CanonicalSessionDecisionServiceDependencies {
  discoverSurfSpots?: (
    userId: string | null,
    options: SurfDiscoveryOptions,
  ) => Promise<SurfDiscoveryResponse>;
}

interface CanonicalSessionDecisionContext {
  decision: CanonicalSessionDecision;
  discovery: SurfDiscoveryResponse;
}

export async function resolveCanonicalSessionDecisionContext(
  input: ResolveCanonicalSessionDecisionInput,
  dependencies: CanonicalSessionDecisionServiceDependencies = {},
): Promise<CanonicalSessionDecisionContext> {
  const discover = dependencies.discoverSurfSpots ?? discoverSurfSpots;
  let discovery = await discover(input.userId, {
    ...input.discoveryOptions,
    maxResults: CANDIDATE_POOL_LIMIT,
  });
  const recommendations = [
    ...discovery.recommendations,
    ...(discovery.includedRecommendations ?? []),
  ].filter((recommendation, index, all) => (
    all.findIndex((candidate) => (
      candidate.recommendationId === recommendation.recommendationId
    )) === index
  ));
  const candidateBeachIds = input.candidateBeachIds
    ? new Set(input.candidateBeachIds)
    : null;
  const decisionRecommendations = candidateBeachIds
    ? recommendations.filter((recommendation) =>
        candidateBeachIds.has(recommendation.beach.id),
      )
    : recommendations;
  let waterQualityResolution: WaterQualityHoldResolution | null = null;
  const rankedDecisionRecommendations = await rankBeaches(
    decisionRecommendations.map((recommendation, index) => ({
      id: recommendation.beach.id,
      recommendation,
      index,
    })),
    {
      compare: (left, right) => left.index - right.index,
      startsAt: ({ recommendation }) => recommendation.window?.start,
      onWaterQualityResolution: (resolution) => { waterQualityResolution = resolution; },
    },
  );

  let eligible = rankedDecisionRecommendations.map(({ recommendation }) => recommendation);
  // Surf Call consumes discovery directly, before the discover route's hold
  // boundary. Check only its ranked scope, after the water-quality filter.
  if (discovery.recommendationAvailability?.state !== "none" &&
      eligible.some(({ window }) => (window?.displayWindowEnd && window.displayWindowEnd > window.end) ||
        (window?.currentConditionsEnd && window.currentConditionsEnd > window.end) ||
        (window?.displayWindowStart && window.displayWindowStart < window.start))) {
    const checked = await sanitizeSurfDiscoveryForSerializationMajorEventHold(
      { ...discovery, recommendations: eligible, includedRecommendations: undefined, recommendationsV2: undefined },
      input.profileExperience,
      evaluateMajorEventHoldCandidates,
    );
    if (checked.recommendations.length < eligible.length) {
      // Keep the rest of discovery; drop only the ranked recommendations the
      // boundary withheld (all of them when it is unavailable).
      const allowed = new Set(checked.recommendations.map(({ recommendationId }) => recommendationId));
      const withheld = new Set(eligible
        .map(({ recommendationId }) => recommendationId)
        .filter((recommendationId) => !allowed.has(recommendationId)));
      const isKept = ({ recommendationId }: SurfDiscoveryRecommendation): boolean => !withheld.has(recommendationId);
      discovery = {
        ...discovery,
        recommendations: discovery.recommendations.filter(isKept),
        includedRecommendations: discovery.includedRecommendations?.filter(isKept),
        recommendationAvailability: checked.recommendationAvailability,
      };
      eligible = checked.recommendations;
    }
  }

  const decision = buildCanonicalDecisionFromSurfDiscovery({
    anchorTime: input.anchorTime,
    scope: input.scope,
    profileExperience: input.profileExperience,
    // Discovery always reports availability; a missing value is an absent
    // hold, not a hold. Genuine major-event holds still arrive as
    // `state: "none"` with their own reason code.
    recommendationAvailability: discovery.recommendationAvailability ?? {
      state: "available",
      holdEpoch: "no-hold",
    },
    recommendations: eligible,
    candidateRejection: input.candidateBeachIds?.length === 1
      ? rankedDecisionRecommendations.length === 0 && decisionRecommendations.length > 0
        ? waterQualityCandidateRejection(waterQualityResolution, input.candidateBeachIds[0])
          ?? { gate: 'window_selection' }
        : discovery.candidateRejections?.[input.candidateBeachIds[0]] ?? null
      : null,
  });

  return { decision, discovery };
}
