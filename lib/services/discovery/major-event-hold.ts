import {
  sanitizeSurfDiscoveryForMajorEventHold,
  type MajorEventHoldSurfDiscoveryResponse,
} from "@/lib/recommendations/major-event-hold/adapters/surf-discovery";
import { evaluateMajorEventHoldCandidates } from "@/lib/recommendations/major-event-hold/service";
import { withDisplayHoldCoverage } from "@/lib/recommendations/major-event-hold/adapters/shared";
import type {
  MajorEventHoldCandidate,
  MajorEventHoldCandidateDecision,
} from "@/lib/recommendations/major-event-hold/types";
import type {
  SurfDiscoveryRecommendation,
  SurfDiscoveryResponse,
} from "@/types/personalization";

export type EvaluateDiscoveryHoldCandidates = (input: {
  candidates: readonly MajorEventHoldCandidate[];
  profileExperience: unknown;
}) => Promise<MajorEventHoldCandidateDecision[]>;

function serializedInstant(value: unknown): string {
  if (Object.prototype.toString.call(value) === "[object Date]") {
    const milliseconds = Date.prototype.getTime.call(value);
    return Number.isFinite(milliseconds)
      ? new Date(milliseconds).toISOString()
      : "";
  }
  return typeof value === "string" ? value : "";
}

function candidateForRecommendation(
  recommendation: SurfDiscoveryRecommendation,
): MajorEventHoldCandidate {
  return {
    candidateId: recommendation.recommendationId ?? "",
    beachId: recommendation.beach?.id ?? "",
    startsAt: serializedInstant(recommendation.window?.start),
    endsAt: serializedInstant(recommendation.window?.end),
  };
}

export async function sanitizeSurfDiscoveryForSerializationMajorEventHold(
  response: Readonly<SurfDiscoveryResponse>,
  profileExperience: unknown,
  evaluateCandidates: EvaluateDiscoveryHoldCandidates =
    (input) =>
      evaluateMajorEventHoldCandidates({
        ...input,
        applyWaterQualityHolds: true,
      }),
): Promise<MajorEventHoldSurfDiscoveryResponse> {
  const recommendations = [...response.recommendations, ...(response.includedRecommendations ?? [])];
  const candidates = recommendations.map(candidateForRecommendation);
  const decisions = await evaluateCandidates({
    candidates: candidates.map((candidate, index) => withDisplayHoldCoverage(candidate, {
      start: serializedInstant(recommendations[index].window?.displayWindowStart),
      end: serializedInstant(recommendations[index].window?.displayWindowEnd),
      currentConditionsEnd: serializedInstant(recommendations[index].window?.currentConditionsEnd),
    })),
    profileExperience,
  });
  return sanitizeSurfDiscoveryForMajorEventHold(
    response,
    candidates,
    decisions,
  );
}
