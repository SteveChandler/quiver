import { persistableSessionDecision } from "@/lib/recommendations/canonical-decision/contract";
import type { QueueItemWithMeta } from "@/lib/alerts/payload-builder";
import { collapseSameWindowMatches } from "@/lib/alerts/collapse-matches";
import { formatPushNotification } from "@/lib/alerts/push-formatter";
import { enqueueNotification } from "@/lib/notifications/enqueue";
import {
  buildAlertSessionDecision,
  buildRenderedMatchDetails,
  policyContextForMatch,
  resolveQuietHoursOverride,
  selectedAlertMatch,
} from "./helpers";
import type { PayloadDelivery } from "./payload-gates";
import { CONTEXT_TAG } from "./types";

/** The push branch for one payload with at least one push item. */
export async function deliverPushChannel(
  delivery: PayloadDelivery,
  pushItems: QueueItemWithMeta[],
): Promise<void> {
  const { ctx, payload, payloadBeachId, profile, gates } = delivery;
  const { supabase, allowlist, recordAttempt } = ctx;
  const { applyThrottle, withholdNotIdeal } = gates;

  if (allowlist.size > 0 && !allowlist.has(payload.user_id)) {
    for (const item of pushItems) {
      await recordAttempt({
        queueId: item.id,
        ruleId: item.rule_id,
        userId: payload.user_id,
        channel: "push",
        status: "skipped_allowlist",
        skipReason: `user not in ALERTS_DELIVERY_USER_ALLOWLIST`,
      });
    }
  } else {
    const pushSurvivors = await applyThrottle(pushItems, "push");
    if (pushSurvivors.length === 0) {
      // All items blocked by throttle; rows already recorded.
    } else if (!profile.notif_push_enabled) {
      for (const item of pushSurvivors) {
        await recordAttempt({
          queueId: item.id,
          ruleId: item.rule_id,
          userId: payload.user_id,
          channel: "push",
          status: "skipped_channel_disabled",
          skipReason: "profile.notif_push_enabled=false",
        });
      }
    } else {
      const { data: existingPush, error: existingPushError } =
        await supabase
          .from("alert_deliveries")
          .select("id")
          .eq("user_id", payload.user_id)
          .eq("beach_id", payloadBeachId)
          .eq("alert_date", payload.alert_date)
          .eq("channel", "push")
          .limit(1);
      if (existingPushError) throw existingPushError;
      const pushSendItems =
        existingPush && existingPush.length > 0
          ? []
          : await withholdNotIdeal(pushSurvivors, "push");

      if (existingPush && existingPush.length > 0) {
        for (const item of pushSurvivors) {
          await recordAttempt({
            queueId: item.id,
            ruleId: item.rule_id,
            userId: payload.user_id,
            channel: "push",
            status: "skipped_dedup_collision",
            skipReason:
              "alert_deliveries row already exists for (user, date, push)",
          });
        }
      } else if (pushSendItems.length > 0) {
        await enqueueForecastPush(delivery, pushSendItems);
      }
    }
  }
}

/**
 * Phase 3d: this branch no longer sends push directly.
 * It enqueues a notification_event; the notifications-deliver
 * worker handles devices, FCM, retries, and per-channel
 * pref enforcement. The `notif_push_enabled` master gate
 * above is kept as a cheap producer-side pre-filter.
 */
async function enqueueForecastPush(
  delivery: PayloadDelivery,
  pushSendItems: QueueItemWithMeta[],
): Promise<void> {
  const { ctx, payload, payloadBeachId, profileExperience } = delivery;
  const {
    supabase,
    result,
    forecastDeliveryEnabled,
    recordAttempt,
    addShadowChannel,
    deliveryAcceptedQueueIds,
  } = ctx;

  const survivorRuleIdsPush = new Set(
    pushSendItems.map((i) => i.rule_id),
  );
  const candidatePushMatches = payload.matches.filter(
    (m) =>
      m.notify_push && survivorRuleIdsPush.has(m.rule_id),
  );
  const pushDecision = buildAlertSessionDecision({
    matches: candidatePushMatches,
    profileExperience,
  });
  const primaryPushMatch = selectedAlertMatch(
    candidatePushMatches,
    pushDecision,
  );
  const canonicalSelectionRejected =
    primaryPushMatch === null;
  const pushMatches = collapseSameWindowMatches(
    primaryPushMatch
      ? [
          primaryPushMatch,
          ...candidatePushMatches.filter(
            (match) => match !== primaryPushMatch,
          ),
        ]
      : candidatePushMatches,
    primaryPushMatch,
  );
  const renderedPushMatches =
    buildRenderedMatchDetails(pushMatches);
  const {
    title,
    body,
    data: pushData,
  } = formatPushNotification(
    pushMatches,
    pushDecision.verdict,
    primaryPushMatch ?? undefined,
  );
  const topMatch = primaryPushMatch ?? undefined;
  const quietHoursOverride =
    resolveQuietHoursOverride(pushSendItems);
  const topPolicyContext = policyContextForMatch(topMatch);
  const pushPayload = {
    alert_date: payload.alert_date,
    title,
    body,
    beach_id: pushData.beach_id,
    configured_beach_id: payloadBeachId,
    forecast_at:
      pushData.forecast_at ??
      topMatch?.best_hour ??
      topMatch?.window_start ??
      null,
    matches: pushMatches.map((m) => ({
      beach_id: m.beach_id,
      beach_name: m.beach_name,
      window_start: m.window_start,
      window_end: m.window_end,
      best_hour: m.best_hour,
    })),
    rendered_matches: renderedPushMatches,
    ...(quietHoursOverride ?? {}),
    ...(topPolicyContext
      ? { policy_context: topPolicyContext }
      : {}),
    session_decision: persistableSessionDecision(pushDecision),
    queue_items: pushSendItems.map((s) => ({
      queue_id: s.id,
      rule_id: s.rule_id,
    })),
  };
  const enqueueResult = canonicalSelectionRejected
    ? {
        enqueued: false as const,
        reason: "canonical_safety_rejected" as const,
      }
    : !forecastDeliveryEnabled
      ? {
          enqueued: false as const,
          reason: "shadow_withheld" as const,
        }
      : await enqueueNotification({
          type: "forecast_alert",
          recipientUserId: payload.user_id,
          entityType: "beach",
          entityId: topMatch?.beach_id ?? null,
          payload: pushPayload,
          dedupeKey: `forecast_alert:${payload.user_id}:${payloadBeachId}:${payload.alert_date}`,
        }).catch((err) => {
          console.error(
            `${CONTEXT_TAG} enqueue threw for user ${payload.user_id}:`,
            err,
          );
          return {
            enqueued: false as const,
            reason: "internal_error" as const,
          };
        });

  if (
    !enqueueResult.enqueued &&
    enqueueResult.reason === "canonical_safety_rejected"
  ) {
    for (const item of pushSendItems) {
      await recordAttempt({
        queueId: item.id,
        ruleId: item.rule_id,
        userId: payload.user_id,
        channel: "push",
        status: "skipped_disabled",
        skipReason: `canonical_decision:${pushDecision.reasonCode}`,
      });
    }
  } else if (
    !enqueueResult.enqueued &&
    enqueueResult.reason === "shadow_withheld"
  ) {
    addShadowChannel(pushSendItems, "push");
  } else if (enqueueResult.enqueued) {
    for (const item of pushSendItems) {
      deliveryAcceptedQueueIds.add(item.id);
    }
    // Evaluator-side day gate: condition-alert-evaluate skips
    // users who already have an alert_deliveries row for
    // (user, alert_date). This is "we've enqueued for today"
    // not "we've delivered" — actual delivery is recorded by
    // the worker via the forecast_alert onChannelOutcome hook
    // (per-rule rows in alert_delivery_attempts).
    const { error: deliveryInsertError } = await supabase
      .from("alert_deliveries")
      .insert({
        user_id: payload.user_id,
        beach_id: payloadBeachId,
        alert_date: payload.alert_date,
        channel: "push",
        payload: {
          match_count: pushMatches.length,
          notification_event_id: enqueueResult.eventId,
          method: "enqueued_via_pipeline",
          matches: renderedPushMatches,
          session_decision_id: pushDecision.decisionId,
        } as import("@/types/database.generated").Json,
      });

    if (deliveryInsertError) {
      console.error(
        `${CONTEXT_TAG} Push enqueued but alert_deliveries insert failed for user ${payload.user_id}:`,
        deliveryInsertError,
      );
      result.errors++;
    } else {
      result.pushSent++;
      console.log(
        `${CONTEXT_TAG} Push enqueued for user ${payload.user_id} (event ${enqueueResult.eventId})`,
      );
    }

    // Note: per-rule alert_delivery_attempts rows are NOT
    // written here. The worker's onChannelOutcome hook
    // writes them once delivery reaches a terminal status
    // (sent / skipped_no_device / skipped_channel_disabled /
    // failed_provider / etc.), so cooldown reads on
    // status='sent' reflect actual delivery.
  } else if (enqueueResult.reason === "duplicate") {
    // Worker-level dedup caught it (a prior tick already
    // enqueued the same forecast_alert for today).
    for (const item of pushSendItems) {
      await recordAttempt({
        queueId: item.id,
        ruleId: item.rule_id,
        userId: payload.user_id,
        channel: "push",
        status: "skipped_dedup_collision",
        skipReason:
          "notification_events dedupe_key collision",
      });
    }
  } else {
    console.error(
      `${CONTEXT_TAG} enqueue failed for user ${payload.user_id}:`,
      enqueueResult,
    );
    result.errors++;
    for (const item of pushSendItems) {
      await recordAttempt({
        queueId: item.id,
        ruleId: item.rule_id,
        userId: payload.user_id,
        channel: "push",
        status: "failed_internal",
        skipReason: `enqueue: ${enqueueResult.reason}`,
      });
    }
  }
}
