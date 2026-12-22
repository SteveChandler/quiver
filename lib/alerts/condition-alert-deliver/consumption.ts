import type { QueueItemWithMeta } from "@/lib/alerts/payload-builder";
import { enabledChannels } from "./helpers";
import type { DeliverRunContext, DeliverRunResult } from "./run-state";
import {
  CONTEXT_TAG,
  DEGRADED_QUEUE_MARK_REASONS,
  HOLD_STATE_UNAVAILABLE_MAX_ATTEMPTS,
  type QueueMarkReason,
} from "./types";

export async function markQueueItemsByReason(
  ctx: DeliverRunContext,
  itemsByReason: Map<QueueMarkReason, QueueItemWithMeta[]>,
): Promise<void> {
  for (const [reason, queueItems] of itemsByReason) {
    await ctx.markQueueItemsConsumed(queueItems, reason);
  }
}

export function addItemReason(
  itemsByReason: Map<QueueMarkReason, QueueItemWithMeta[]>,
  reason: QueueMarkReason,
  item: QueueItemWithMeta,
): void {
  const queueItems = itemsByReason.get(reason) ?? [];
  queueItems.push(item);
  itemsByReason.set(reason, queueItems);
}

function unresolvedHoldDisposition(
  ctx: DeliverRunContext,
  item: QueueItemWithMeta,
): QueueMarkReason | null {
  const { recordedAttemptsByQueue, previousUnresolvedHoldRunsByQueue, result } =
    ctx;
  const enabled = enabledChannels(item);
  if (enabled.length === 0) return "no_enabled_channels";

  const recordedUnresolved = (
    recordedAttemptsByQueue.get(item.id) ?? []
  ).filter(
    (attempt) =>
      attempt.skipReason === "major_event_hold:hold_state_unavailable",
  );
  if (recordedUnresolved.length === 0) {
    return "unrecorded_consumption";
  }

  const attemptNumber =
    (previousUnresolvedHoldRunsByQueue.get(item.id) ?? 0) + 1;
  if (attemptNumber >= HOLD_STATE_UNAVAILABLE_MAX_ATTEMPTS) {
    return "hold_state_unavailable_retry_exhausted";
  }

  result.holdStateUnavailableDeferred++;
  console.warn(`${CONTEXT_TAG} queue-retained-for-unresolved-hold`, {
    queue_id: item.id,
    rule_id: item.rule_id,
    user_id: item.user_id,
    attempt: attemptNumber,
    max_attempts: HOLD_STATE_UNAVAILABLE_MAX_ATTEMPTS,
  });
  return null;
}

export function reasonForProcessedForecastItem(
  ctx: DeliverRunContext,
  item: QueueItemWithMeta,
): QueueMarkReason | null {
  const { deliveryAcceptedQueueIds, shadowOutcomesByQueue, recordedAttemptsByQueue } =
    ctx;
  if (deliveryAcceptedQueueIds.has(item.id)) return "delivered";
  if (enabledChannels(item).length === 0) return "no_enabled_channels";
  if (shadowOutcomesByQueue.has(item.id)) return "shadow_withheld";

  const attempts = recordedAttemptsByQueue.get(item.id) ?? [];
  if (attempts.length === 0) return "unrecorded_consumption";
  if (
    attempts.some((attempt) => attempt.status === "shadow_withheld")
  ) {
    return "shadow_withheld";
  }
  if (attempts.some((attempt) => attempt.status === "sent")) {
    return "delivered";
  }
  if (
    attempts.some(
      (attempt) =>
        attempt.skipReason ===
        "major_event_hold:hold_state_unavailable",
    )
  ) {
    return unresolvedHoldDisposition(ctx, item);
  }
  if (
    attempts.some(
      (attempt) =>
        attempt.status === "failed_provider" ||
        attempt.status === "failed_internal",
    )
  ) {
    return "failed_delivery";
  }

  const deliberateReasons = new Set<QueueMarkReason>();
  for (const attempt of attempts) {
    if (attempt.status === "skipped_allowlist") {
      deliberateReasons.add("allowlist_excluded");
    } else if (attempt.status === "skipped_cooldown") {
      deliberateReasons.add("cooldown");
    } else if (attempt.status === "skipped_user_cap") {
      deliberateReasons.add("user_cap");
    } else if (attempt.status === "skipped_channel_disabled") {
      deliberateReasons.add("channel_disabled");
    } else if (
      attempt.status === "skipped_no_email" ||
      attempt.status === "skipped_no_device"
    ) {
      deliberateReasons.add("missing_destination");
    } else if (attempt.status === "skipped_dedup_collision") {
      deliberateReasons.add("deduplicated");
    } else if (
      attempt.status === "skipped_disabled" &&
      attempt.skipReason === "ALERTS_DELIVERY_ENABLED=false"
    ) {
      deliberateReasons.add("delivery_disabled");
    } else if (
      attempt.status === "skipped_disabled" &&
      attempt.skipReason === "major_event_hold:major_event_hold"
    ) {
      deliberateReasons.add("major_event_hold");
    } else if (
      attempt.status === "skipped_disabled" &&
      attempt.skipReason?.startsWith("Contact held: ")
    ) {
      deliberateReasons.add("contact_policy_hold");
    } else if (
      attempt.status === "skipped_disabled" &&
      attempt.skipReason === "canonical_decision:verdict_no"
    ) {
      deliberateReasons.add("canonical_decision:verdict_no");
    } else if (
      attempt.status === "skipped_disabled" &&
      attempt.skipReason?.startsWith("canonical_decision:")
    ) {
      deliberateReasons.add("canonical_safety_rejected");
    }
  }

  if (deliberateReasons.size === 1) {
    return [...deliberateReasons][0];
  }
  if (deliberateReasons.size > 1) return "mixed_deliberate_skip";
  return "unrecorded_consumption";
}

/** Sets status "degraded" when any consumption is unexplained, unaccounted or deferred. */
export function flagDegradedConsumption(result: DeliverRunResult): void {
  const reasonTotal = Object.values(result.queue_marked_by_reason).reduce(
    (sum, count) => sum + count,
    0,
  );
  const unexplainedConsumed = [...DEGRADED_QUEUE_MARK_REASONS].reduce(
    (sum, reason) => sum + result.queue_marked_by_reason[reason],
    0,
  );
  if (
    result.errors > 0 ||
    reasonTotal !== result.queueMarked ||
    unexplainedConsumed > 0 ||
    result.holdStateUnavailableDeferred > 0
  ) {
    result.status = "degraded";
    console.warn(`${CONTEXT_TAG} degraded queue consumption`, {
      queue_marked: result.queueMarked,
      reason_total: reasonTotal,
      unexplained_consumed: unexplainedConsumed,
      hold_state_unavailable_deferred:
        result.holdStateUnavailableDeferred,
      queue_marked_by_reason: result.queue_marked_by_reason,
    });
  }
}
