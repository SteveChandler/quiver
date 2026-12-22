import {
  consolidateQueueItems,
  type QueueItemWithMeta,
} from "@/lib/alerts/payload-builder";
import { resolveNotificationMajorEventHold } from "@/lib/recommendations/major-event-hold/adapters/notification";
import { canonicalAlertCandidateId } from "@/lib/recommendations/canonical-decision";
import {
  buildAlertSessionDecision,
  enabledChannels,
  hasBeginnerWindow,
  policyContextForMatch,
} from "./helpers";
import type { RecipientProfiles } from "./load-recipients";
import type { DeliverRunContext } from "./run-state";

/**
 * Resolves active operator holds and records the canonical decision for shadow
 * observability before delivery gates. Consumes held and verdict-no items;
 * returns the items that go on to delivery.
 */
export async function applyHoldAndVerdictGates(
  ctx: DeliverRunContext,
  scoreEligibleItems: QueueItemWithMeta[],
  { profilesByUser, ratingSkillByUser }: RecipientProfiles,
): Promise<QueueItemWithMeta[]> {
  const {
    forecastDeliveryEnabled,
    shadowOutcomesByQueue,
    recordAttempt,
    persistShadowOutcome,
    markQueueItemsConsumed,
  } = ctx;
  const deliverableItems: QueueItemWithMeta[] = [];
  const itemsByUser = Map.groupBy(scoreEligibleItems, (item) => item.user_id);

  for (const [userId, userItems] of itemsByUser) {
    const profile = profilesByUser.get(userId);
    if (!profile) {
      deliverableItems.push(...userItems);
      continue;
    }
    const userMatches = consolidateQueueItems(userItems).flatMap(
      (candidatePayload) => candidatePayload.matches,
    );
    const heldCandidateIds = new Set<string>();
    for (const match of userMatches) {
      const policyContext = policyContextForMatch(match);
      const resolution = await resolveNotificationMajorEventHold({
        eventId: `condition-alert-deliver:canonical:${userId}:${canonicalAlertCandidateId(match)}`,
        type: "forecast_alert",
        payload: {
          beach_id: match.beach_id,
          configured_beach_id: match.beach_id,
          forecast_at: match.best_hour,
          ...(policyContext ? { policy_context: policyContext } : {}),
        },
        profileExperience: ratingSkillByUser.get(userId) ?? null,
      });
      if (
        resolution.status === "suppressed" &&
        resolution.reasonCode === "major_event_hold"
      ) {
        heldCandidateIds.add(canonicalAlertCandidateId(match));
      }
    }

    const decision = buildAlertSessionDecision({
      matches: userMatches,
      profileExperience: ratingSkillByUser.get(userId) ?? null,
    });
    if (!forecastDeliveryEnabled) {
      for (const item of userItems) {
        const held = heldCandidateIds.has(
          canonicalAlertCandidateId(item),
        );
        shadowOutcomesByQueue.set(item.id, {
          status: "shadow_withheld",
          verdict: held ? "no" : decision.verdict,
          reason_code: held ? "major_event_hold" : decision.reasonCode,
          preset_type: item.preset_type ?? null,
          would_use_channels: [],
        });
      }
    }
    const heldItems = userItems.filter((item) =>
      heldCandidateIds.has(canonicalAlertCandidateId(item)),
    );
    const unheldItems = userItems.filter(
      (item) => !heldCandidateIds.has(canonicalAlertCandidateId(item)),
    );

    for (const item of heldItems) {
      for (const channel of enabledChannels(item)) {
        await recordAttempt({
          queueId: item.id,
          ruleId: item.rule_id,
          userId,
          channel,
          status: "skipped_disabled",
          skipReason: "major_event_hold:major_event_hold",
        });
      }
    }
    if (!forecastDeliveryEnabled) {
      for (const item of heldItems) {
        await persistShadowOutcome(item);
      }
    }
    await markQueueItemsConsumed(heldItems, "major_event_hold");

    const verdictNoItems = forecastDeliveryEnabled && decision.verdict === "no"
      ? unheldItems.filter((item) => !hasBeginnerWindow(item))
      : [];
    for (const item of verdictNoItems) {
      for (const channel of enabledChannels(item)) {
        await recordAttempt({
          queueId: item.id,
          ruleId: item.rule_id,
          userId,
          channel,
          status: "skipped_disabled",
          skipReason: "canonical_decision:verdict_no",
        });
      }
    }
    await markQueueItemsConsumed(verdictNoItems, "canonical_decision:verdict_no");
    deliverableItems.push(...unheldItems.filter((item) => !verdictNoItems.includes(item)));
  }
  return deliverableItems;
}
