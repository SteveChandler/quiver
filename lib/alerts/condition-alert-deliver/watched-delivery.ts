import type { QueueItemWithMeta } from "@/lib/alerts/payload-builder";
import { cooldownDecision, weeklyCapDecision } from "@/lib/alerts/throttle";
import { enqueueNotification } from "@/lib/notifications/enqueue";
import { resolveRuleWeeklyCap } from "./helpers";
import type { ProfileRow, RecentSentAttempt } from "./load-recipients";
import type { DeliverRunContext } from "./run-state";

// ─── Similarity-match branch ────────────────────────────────────────
// Each similarity row is independent (one-per-user-per-day, dedup
// owned by the partial unique index Agent 2 added). We do NOT call
// consolidateQueueItems on these — the payload is already shaped by
// try_insert_similarity_alert and the notifications worker handles
// per-channel pref enforcement (notif_similarity_alerts gate lives
// in the registry). The cron-side throttle (cooldown + weekly cap)
// is intentionally skipped — similarity is a once-per-day pick with
// its own dedup story; piling it under the same per-user weekly cap
// would silently suppress matches in active weeks.
export async function deliverWatchedItems(
  ctx: DeliverRunContext,
  watchedItems: QueueItemWithMeta[],
  profilesByUser: Map<string, ProfileRow>,
  recentSent: RecentSentAttempt[],
): Promise<void> {
  const {
    result,
    forecastDeliveryEnabled,
    allowlist,
    recordAttempt,
    markQueueItemsConsumed,
    deliveryAcceptedQueueIds,
  } = ctx;

  for (const item of watchedItems) {
    result.processed++;
    const profile = profilesByUser.get(item.user_id);
    const snapshot = item.conditions_snapshot as Record<string, unknown>;
    const rawPayload = snapshot.payload;
    const payload = rawPayload && typeof rawPayload === "object" && !Array.isArray(rawPayload)
      ? rawPayload as Record<string, unknown>
      : null;
    const category = String(payload?.category ?? "");
    const cooldownHours = ({ still_on: 24, call_changed: 6,
      better_nearby: 12, post_window: 168 } as Record<string, number>)[category] ?? 24;

    if (!profile) {
      await recordAttempt({ queueId: item.id, ruleId: item.rule_id,
        userId: item.user_id, channel: "push", status: "failed_internal",
        skipReason: "profile missing for queued watched call" });
      const marked = await markQueueItemsConsumed([item], "orphaned_profile");
      if (marked) result.errors++;
      continue;
    }
    if (!forecastDeliveryEnabled) {
      await recordAttempt({ queueId: item.id, ruleId: item.rule_id,
        userId: item.user_id, channel: "push", status: "shadow_withheld",
        skipReason: "FORECAST_ALERT_DELIVERY_ENABLED=false" });
      await markQueueItemsConsumed([item], "shadow_withheld");
      continue;
    }
    if (allowlist.size > 0 && !allowlist.has(item.user_id)) {
      await recordAttempt({ queueId: item.id, ruleId: item.rule_id,
        userId: item.user_id, channel: "push", status: "skipped_allowlist",
        skipReason: "user not in ALERTS_DELIVERY_USER_ALLOWLIST" });
      await markQueueItemsConsumed([item], "allowlist_excluded");
      continue;
    }
    const cooldown = cooldownDecision({
      ruleId: item.rule_id,
      now: new Date(),
      recentSentAttempts: recentSent
        .filter((attempt) => attempt.skip_reason?.startsWith(`watched_call:${category}:`))
        .map((attempt) => ({
        rule_id: attempt.rule_id,
        attempted_at: attempt.attempted_at,
        })),
      windowHours: cooldownHours,
    });
    if (!cooldown.ok) {
      await recordAttempt({ queueId: item.id, ruleId: item.rule_id,
        userId: item.user_id, channel: "push", status: cooldown.status,
        skipReason: cooldown.reason });
      await markQueueItemsConsumed([item], "cooldown");
      continue;
    }
    const ruleCap = resolveRuleWeeklyCap(item.conditions);
    const ruleCount = recentSent.filter((attempt) => attempt.rule_id === item.rule_id).length;
    const userCap = weeklyCapDecision({
      userId: item.user_id,
      now: new Date(),
      recentSentAttempts: recentSent.map((attempt) => ({
        user_id: attempt.user_id,
        attempted_at: attempt.attempted_at,
      })),
      cap: 10,
    });
    const capReason = ruleCap !== null && ruleCount >= ruleCap
      ? `rule ${item.rule_id} reached weekly cap ${ruleCap}`
      : !userCap.ok
        ? userCap.reason
        : null;
    if (capReason) {
      await recordAttempt({ queueId: item.id, ruleId: item.rule_id,
        userId: item.user_id, channel: "push", status: "skipped_user_cap",
        skipReason: capReason });
      await markQueueItemsConsumed([item], "user_cap");
      continue;
    }
    if (!profile.notif_push_enabled) {
      await recordAttempt({ queueId: item.id, ruleId: item.rule_id,
        userId: item.user_id, channel: "push", status: "skipped_channel_disabled",
        skipReason: "profile.notif_push_enabled=false" });
      await markQueueItemsConsumed([item], "channel_disabled");
      continue;
    }

    const enqueueResult = await enqueueNotification({
      type: "watched_call_update",
      recipientUserId: item.user_id,
      entityType: "beach",
      entityId: item.beach_id,
      payload: payload ? {
        ...payload,
        queue_items: [{ queue_id: item.id, rule_id: item.rule_id }],
      } : undefined,
      dedupeKey: typeof snapshot.dedupe_key === "string" ? snapshot.dedupe_key : null,
    }).catch(() => ({ enqueued: false as const, reason: "internal_error" as const }));

    if (enqueueResult.enqueued) {
      deliveryAcceptedQueueIds.add(item.id);
      await markQueueItemsConsumed([item], "delivered");
      result.pushSent++;
    } else if (enqueueResult.reason === "duplicate") {
      await recordAttempt({ queueId: item.id, ruleId: item.rule_id,
        userId: item.user_id, channel: "push", status: "skipped_dedup_collision",
        skipReason: "notification_events dedupe_key collision" });
      await markQueueItemsConsumed([item], "deduplicated");
    } else if (enqueueResult.reason === "invalid_payload") {
      await recordAttempt({ queueId: item.id, ruleId: item.rule_id,
        userId: item.user_id, channel: "push", status: "failed_internal",
        skipReason: "enqueue: invalid_payload" });
      await markQueueItemsConsumed([item], "invalid_payload");
      result.errors++;
    } else {
      await recordAttempt({ queueId: item.id, ruleId: item.rule_id,
        userId: item.user_id, channel: "push", status: "failed_internal",
        skipReason: `enqueue: ${enqueueResult.reason}` });
      result.errors++;
    }
  }
}
