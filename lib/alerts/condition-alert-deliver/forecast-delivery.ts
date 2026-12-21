import { getBaseUrl } from "@/lib/mailer/client";
import {
  createResendRateLimiter,
  type SequentialRateLimiter,
} from "@/lib/utils/email-rate-limiter";
import {
  consolidateQueueItems,
  type QueueItemWithMeta,
} from "@/lib/alerts/payload-builder";
import type { ConsolidatedAlertPayload } from "@/lib/alerts/types";
import { getLocalHour } from "@/lib/utils/timezone-utils";
import {
  DEFAULT_QUIET,
  isInQuietWindow,
  resolveNotificationTimezone,
} from "@/lib/notifications/quiet-hours";
import { parseSkillLevel } from "@/lib/domains/user-preferences/skill-level";
import { addItemReason, markQueueItemsByReason, reasonForProcessedForecastItem } from "./consumption";
import { deliverEmailChannel } from "./email-channel";
import { resolveQuietHoursOverride } from "./helpers";
import type {
  EmailGateInputs,
  RecentSentAttempt,
  RecipientProfiles,
} from "./load-recipients";
import { createPayloadGates, type PayloadDelivery } from "./payload-gates";
import { deliverPushChannel } from "./push-channel";
import type { DeliverRunContext } from "./run-state";
import { CONTEXT_TAG, type QueueMarkReason } from "./types";

export type ForecastDeliveryInputs = RecipientProfiles & {
  recentSent: RecentSentAttempt[];
  emailGate: EmailGateInputs;
};

/** Consolidates deliverable items per user + beach and delivers each payload in turn. */
export async function deliverForecastPayloads(
  ctx: DeliverRunContext,
  deliverableItems: QueueItemWithMeta[],
  inputs: ForecastDeliveryInputs,
): Promise<void> {
  const payloads = consolidateQueueItems(deliverableItems);
  const baseUrl = getBaseUrl();
  const rateLimiter = createResendRateLimiter();

  for (const payload of payloads) {
    await deliverForecastPayload(ctx, payload, deliverableItems, inputs, {
      baseUrl,
      rateLimiter,
    });
  }
}

async function deliverForecastPayload(
  ctx: DeliverRunContext,
  payload: ConsolidatedAlertPayload,
  deliverableItems: QueueItemWithMeta[],
  { profilesByUser, ratingSkillByUser, recentSent, emailGate }: ForecastDeliveryInputs,
  { baseUrl, rateLimiter }: { baseUrl: string; rateLimiter: SequentialRateLimiter },
): Promise<void> {
  const {
    result,
    forecastDeliveryEnabled,
    recordAttempt,
    persistShadowOutcome,
    shadowOutcomesByQueue,
    markQueueItemsConsumed,
  } = ctx;

  const payloadBeachId = payload.matches[0]?.beach_id ?? null;
  result.processed++;
  const contributingItems = deliverableItems.filter(
    (item) =>
      item.user_id === payload.user_id &&
      item.beach_id === payloadBeachId,
  );
  const emailItems = contributingItems.filter((i) => i.notify_email);
  const pushItems = contributingItems.filter((i) => i.notify_push);
  const profile = profilesByUser.get(payload.user_id);
  if (!profile) {
    console.warn(
      `${CONTEXT_TAG} No profile found for user ${payload.user_id}, skipping`,
    );
    for (const item of emailItems) {
      await recordAttempt({
        queueId: item.id,
        ruleId: item.rule_id,
        userId: payload.user_id,
        channel: "email",
        status: "failed_internal",
        skipReason: "profile missing for queued alert user",
      });
    }
    for (const item of pushItems) {
      await recordAttempt({
        queueId: item.id,
        ruleId: item.rule_id,
        userId: payload.user_id,
        channel: "push",
        status: "failed_internal",
        skipReason: "profile missing for queued alert user",
      });
    }
    const marked = await markQueueItemsConsumed(
      contributingItems,
      "orphaned_profile",
    );
    if (marked) result.errors++;
    return;
  }
  const profileExperience = parseSkillLevel(
    ratingSkillByUser.get(payload.user_id) ?? null,
  );

  const gates = createPayloadGates(ctx, payload, recentSent, profileExperience);

  // Quiet-hours guard for the EMAIL channel. Mirrors the push worker:
  // resolve the recipient timezone the same way, honor the per-rule
  // quiet_hours override (else DEFAULT_QUIET), and defer the whole email
  // send if the recipient is currently inside the window. Most dawn
  // alerts have a pre-dawn send_at (after the 04:00 window end), so this
  // rarely triggers — it's an edge-case correctness fix.
  const emailQuietHoursOverride = resolveQuietHoursOverride(emailItems);
  const recipientTimezone = resolveNotificationTimezone(
    profile.timezone,
  );
  const recipientLocalHour = getLocalHour(
    new Date(),
    recipientTimezone,
  );
  const emailInQuietHours =
    emailItems.length > 0 &&
    isInQuietWindow(
      recipientLocalHour,
      emailQuietHoursOverride?.quiet_hours_start ??
        DEFAULT_QUIET.windowStart,
      emailQuietHoursOverride?.quiet_hours_end ??
        DEFAULT_QUIET.windowEnd,
    );

  const quietDeferredEmailQueueIds = new Set<string>();
  const delivery: PayloadDelivery = {
    ctx,
    payload,
    payloadBeachId,
    profile,
    profileExperience,
    gates,
    quietDeferredEmailQueueIds,
  };

  try {
    // ---- Email branch ----
    if (emailItems.length > 0) {
      await deliverEmailChannel(delivery, {
        emailItems,
        emailInQuietHours,
        emailGate,
        baseUrl,
        rateLimiter,
      });
    }

    // ---- Push branch ----
    if (pushItems.length > 0) {
      await deliverPushChannel(delivery, pushItems);
    }

    if (!forecastDeliveryEnabled) {
      for (const item of contributingItems) {
        await persistShadowOutcome(item);
        const outcome = shadowOutcomesByQueue.get(item.id)!;
        for (const channel of outcome.would_use_channels) {
          await recordAttempt({
            queueId: item.id,
            ruleId: item.rule_id,
            userId: payload.user_id,
            channel,
            status: "shadow_withheld",
            skipReason: JSON.stringify(outcome),
          });
        }
      }
    }

    // 6. Mark queue items as sent. EXCEPT
    //    rows whose email item was quiet-hours-deferred this run: those
    //    stay due+unsent so a later hourly tick re-evaluates and sends.
    //    (Push on the same row is dedup-protected by the push
    //    alert_deliveries row + dedupeKey, so re-processing is safe.)
    const processedItemsByReason = new Map<
      QueueMarkReason,
      QueueItemWithMeta[]
    >();
    for (const item of contributingItems) {
      if (quietDeferredEmailQueueIds.has(item.id)) continue;
      const reason = reasonForProcessedForecastItem(ctx, item);
      if (reason) addItemReason(processedItemsByReason, reason, item);
    }
    await markQueueItemsByReason(ctx, processedItemsByReason);
  } catch (userErr) {
    console.error(
      `${CONTEXT_TAG} Error processing user ${payload.user_id}:`,
      userErr,
    );
    result.errors++;
  }
}
