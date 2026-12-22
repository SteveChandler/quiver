import { randomUUID } from "node:crypto";
import { sendEmail, MAIL_FROM, MAIL_REPLY_TO } from "@/lib/mailer/client";
import { ConsolidatedAlertEmail } from "@/lib/mailer/templates/ConsolidatedAlertEmail";
import { logEmailDelivery } from "@/lib/services/email-logging-service";
import type { SequentialRateLimiter } from "@/lib/utils/email-rate-limiter";
import type { QueueItemWithMeta } from "@/lib/alerts/payload-builder";
import { buildConsolidatedSubject } from "@/lib/alerts/consolidated-subject";
import { collapseSameWindowMatches } from "@/lib/alerts/collapse-matches";
import {
  generateDisableToken,
  generateEmailUnsubscribeToken,
} from "@/lib/alerts/email-token";
import { decideAlertEmail } from "@/lib/alerts/email-gate";
import {
  buildAlertSessionDecision,
  buildRenderedMatchDetails,
  selectedAlertMatch,
} from "./helpers";
import type { EmailGateInputs } from "./load-recipients";
import type { PayloadDelivery } from "./payload-gates";
import { CONTEXT_TAG } from "./types";

type EmailChannelInputs = {
  emailItems: QueueItemWithMeta[];
  emailInQuietHours: boolean;
  emailGate: EmailGateInputs;
  baseUrl: string;
  rateLimiter: SequentialRateLimiter;
};

/** The email branch for one payload with at least one email item. */
export async function deliverEmailChannel(
  delivery: PayloadDelivery,
  { emailItems, emailInQuietHours, emailGate, baseUrl, rateLimiter }: EmailChannelInputs,
): Promise<void> {
  const { ctx, payload, payloadBeachId, profile, gates, quietDeferredEmailQueueIds } =
    delivery;
  const { supabase, result, forecastDeliveryEnabled, allowlist, recordAttempt } = ctx;
  const { applyThrottle, withholdNotIdeal } = gates;
  const { emailGateReadable, activeDeviceUserIds, alertEmailDaysEngaged } = emailGate;

  if (allowlist.size > 0 && !allowlist.has(payload.user_id)) {
    for (const item of emailItems) {
      await recordAttempt({
        queueId: item.id,
        ruleId: item.rule_id,
        userId: payload.user_id,
        channel: "email",
        status: "skipped_allowlist",
        skipReason: `user not in ALERTS_DELIVERY_USER_ALLOWLIST`,
      });
    }
  } else if (emailInQuietHours) {
    // Defer the whole email send: no resend, no alert_deliveries
    // dedup row, no logDelivery, no sent attempt. Cooldown/cap reads
    // only count status='sent' rows, so this deferral cannot
    // suppress the later real send. The row is left due+unsent
    // below so a later hourly run sends once they're out of quiet
    // hours and send_at has passed.
    for (const item of emailItems) {
      if (forecastDeliveryEnabled) {
        quietDeferredEmailQueueIds.add(item.id);
      }
    }
    if (forecastDeliveryEnabled) {
      result.emailQuietHoursSkipped += emailItems.length;
    }
    console.log(
      forecastDeliveryEnabled
        ? `${CONTEXT_TAG} Email deferred for user ${payload.user_id} (quiet hours; ${emailItems.length} item(s) left due)`
        : `${CONTEXT_TAG} Email shadow-blocked for user ${payload.user_id} (quiet hours)`,
    );
  } else {
    // Throttle (cooldown per-rule, weekly cap per-user). Items that
    // trip throttle get an attempt row written here and don't proceed
    // to channel-pref/dedup/provider. Status priority places these
    // skips above channel_disabled/dedup_collision.
    const emailThrottleSurvivors = await applyThrottle(
      emailItems,
      "email",
    );
    const emailGateSkips: Array<{
      item: QueueItemWithMeta;
      reason: string;
    }> = [];
    const emailSurvivors = emailThrottleSurvivors.filter((item) => {
      if (!emailGateReadable) return true;
      const decision = decideAlertEmail({
        ruleNotifyPush: item.notify_push,
        profilePushEnabled: profile.notif_push_enabled,
        profileForecastAlertsPush: profile.notif_forecast_alerts,
        hasActiveDevice: activeDeviceUserIds.has(payload.user_id),
        recentAlertEmailDaysEngaged:
          alertEmailDaysEngaged.get(payload.user_id) ?? [],
      });
      if (decision.send) return true;
      emailGateSkips.push({ item, reason: decision.reason });
      return false;
    });
    // channel_disabled consumes the queue row: push (if any) marks
    // it delivered, and an email cut for no opens is not retried.
    async function recordEmailGateSkips(): Promise<void> {
      for (const { item, reason } of emailGateSkips) {
        await recordAttempt({
          queueId: item.id,
          ruleId: item.rule_id,
          userId: payload.user_id,
          channel: "email",
          status: "skipped_channel_disabled",
          skipReason: reason,
        });
      }
    }
    if (emailThrottleSurvivors.length === 0) {
      // All items blocked by throttle; rows already recorded.
    } else if (!profile.notif_email_enabled) {
      for (const item of emailThrottleSurvivors) {
        await recordAttempt({
          queueId: item.id,
          ruleId: item.rule_id,
          userId: payload.user_id,
          channel: "email",
          status: "skipped_channel_disabled",
          skipReason: "profile.notif_email_enabled=false",
        });
      }
    } else if (!profile.email || profile.email.trim() === "") {
      // Resend rejects null/empty `to` with "The `to` field must be a
      // `string`.", which surfaced as failed_provider on 2026-04-27.
      // Guard before the provider call. Push delivery is independent
      // and continues for the same user below.
      for (const item of emailThrottleSurvivors) {
        await recordAttempt({
          queueId: item.id,
          ruleId: item.rule_id,
          userId: payload.user_id,
          channel: "email",
          status: "skipped_no_email",
          skipReason: "profile.email is null or empty",
        });
      }
    } else if (emailSurvivors.length === 0) {
      await recordEmailGateSkips();
    } else {
      await recordEmailGateSkips();
      // Dedup: only send if no email delivery recorded today
      const { data: existingEmail, error: existingEmailError } =
        await supabase
          .from("alert_deliveries")
          .select("id")
          .eq("user_id", payload.user_id)
          .eq("beach_id", payloadBeachId)
          .eq("alert_date", payload.alert_date)
          .eq("channel", "email")
          .limit(1);
      if (existingEmailError) throw existingEmailError;
      const emailSendItems =
        existingEmail && existingEmail.length > 0
          ? []
          : await withholdNotIdeal(emailSurvivors, "email");

      if (existingEmail && existingEmail.length > 0) {
        for (const item of emailSurvivors) {
          await recordAttempt({
            queueId: item.id,
            ruleId: item.rule_id,
            userId: payload.user_id,
            channel: "email",
            status: "skipped_dedup_collision",
            skipReason:
              "alert_deliveries row already exists for (user, date, email)",
          });
        }
      } else if (emailSendItems.length > 0) {
        await sendForecastEmail(delivery, emailSendItems, {
          recipientEmail: profile.email,
          baseUrl,
          rateLimiter,
        });
      }
    }
  }
}

/** Renders, sends and records one consolidated alert email. */
async function sendForecastEmail(
  delivery: PayloadDelivery,
  emailSendItems: QueueItemWithMeta[],
  {
    recipientEmail,
    baseUrl,
    rateLimiter,
  }: { recipientEmail: string; baseUrl: string; rateLimiter: SequentialRateLimiter },
): Promise<void> {
  const { ctx, payload, payloadBeachId, profile, profileExperience, quietDeferredEmailQueueIds } =
    delivery;
  const {
    supabase,
    result,
    forecastDeliveryEnabled,
    recordAttempt,
    addShadowChannel,
    deliveryAcceptedQueueIds,
  } = ctx;

  const messageInstanceId = randomUUID();
  const survivorRuleIds = new Set(
    emailSendItems.map((i) => i.rule_id),
  );
  const candidateEmailMatches = payload.matches
    .filter(
      (m) => m.notify_email && survivorRuleIds.has(m.rule_id),
    )
    .map((m) => ({
      ...m,
      disable_token: generateDisableToken(m.rule_id),
    }));
  const manageAlertsUrl = `${baseUrl}/settings`;
  const unsubscribeToken = generateEmailUnsubscribeToken(
    payload.user_id,
  );
  const unsubscribeUrl =
    `${baseUrl}/api/alerts/unsubscribe-email?user_id=${payload.user_id}` +
    `&token=${unsubscribeToken}`;
  const alertDate = new Date(
    payload.alert_date,
  ).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const emailDecision = buildAlertSessionDecision({
    matches: candidateEmailMatches,
    profileExperience,
  });
  // Same rule as push: no selection means every beach in this
  // payload was vetoed, so the email must not name it either.
  const primaryEmailMatch = selectedAlertMatch(
    candidateEmailMatches,
    emailDecision,
  );
  const emailSelectionRejected = primaryEmailMatch === null;
  if (forecastDeliveryEnabled && !emailSelectionRejected) {
    await rateLimiter.throttle();
  }
  // Two rules at one beach and window render as one card.
  // Every surviving queue item still records its attempt.
  const emailMatches = collapseSameWindowMatches(
    candidateEmailMatches,
  );
  const renderedEmailMatches =
    buildRenderedMatchDetails(emailMatches);
  const emailSubject = buildConsolidatedSubject(
    emailMatches,
    alertDate,
    emailDecision.verdict,
  );
  const sendResult = emailSelectionRejected || !forecastDeliveryEnabled
    ? { data: null, error: null }
    : await sendEmail({
        purpose: "condition_alert",
        alertContact: { userId: payload.user_id, episode: emailSendItems.map(item => item.id).sort().join(":") },
        from: MAIL_FROM,
        replyTo: MAIL_REPLY_TO,
        to: recipientEmail,
        subject: emailSubject,
        react: ConsolidatedAlertEmail({
          displayName: profile.display_name,
          alertDate,
          matches: emailMatches,
          manageAlertsUrl,
          unsubscribeUrl,
          baseUrl,
          messageInstanceId,
        }),
        unsubscribeUrl,
      });
  const { data: sendData, error: sendError } = sendResult;

  if (emailSelectionRejected) {
    for (const item of emailSendItems) {
      await recordAttempt({
        queueId: item.id,
        ruleId: item.rule_id,
        userId: payload.user_id,
        channel: "email",
        status: "skipped_disabled",
        skipReason: `canonical_decision:${emailDecision.reasonCode}`,
      });
    }
  } else if (!forecastDeliveryEnabled) {
    addShadowChannel(emailSendItems, "email");
  } else if ("deferred" in sendResult && sendResult.deferred === "quiet_hours") {
    // The contact gate has its own quiet window. It has not
    // handed off to the provider, so retain these rows for retry.
    for (const item of emailSendItems) {
      quietDeferredEmailQueueIds.add(item.id);
    }
    result.emailQuietHoursSkipped += emailSendItems.length;
  } else if (sendError) {
    const errorMessage =
      (sendError as { message?: string })?.message ??
      String(sendError);
    const contactHeld = errorMessage.startsWith("Contact held: ");
    if (!contactHeld) {
      console.error(
        `${CONTEXT_TAG} Email send failed for user ${payload.user_id}:`,
        sendError,
      );
      result.errors++;
    }
    for (const item of emailSendItems) {
      await recordAttempt({
        queueId: item.id,
        ruleId: item.rule_id,
        userId: payload.user_id,
        channel: "email",
        // The CHECK has no contact-policy status; keep the reason in skip_reason.
        status: contactHeld ? "skipped_disabled" : "failed_provider",
        skipReason: errorMessage,
        messageInstanceId,
      });
    }
  } else {
    for (const item of emailSendItems) {
      deliveryAcceptedQueueIds.add(item.id);
    }
    result.emailSent++;
    // Write dedup record
    const { error: deliveryInsertError } = await supabase
      .from("alert_deliveries")
      .insert({
        user_id: payload.user_id,
        beach_id: payloadBeachId,
        alert_date: payload.alert_date,
        channel: "email",
        payload: {
          match_count: emailMatches.length,
          beaches: emailMatches.map((m) => m.beach_name),
          matches: renderedEmailMatches,
        } as import("@/types/database.generated").Json,
      });

    if (deliveryInsertError) {
      console.error(
        `${CONTEXT_TAG} Email sent but alert_deliveries insert failed for user ${payload.user_id}:`,
        deliveryInsertError,
      );
      result.errors++;
    }

    // Before the email log: these rows hold the rule cooldown for the next run.
    for (const item of emailSendItems) {
      await recordAttempt({
        queueId: item.id,
        ruleId: item.rule_id,
        userId: payload.user_id,
        channel: "email",
        status: "sent",
        messageInstanceId,
      });
    }

    const emailLogEntry = {
      userId: payload.user_id,
      emailType: "conditions_alert" as const,
      messageInstanceId,
      subject: emailSubject,
      meta: {
        match_count: emailMatches.length,
        beaches: emailMatches.map((m) => m.beach_name),
        matches: renderedEmailMatches,
        session_decision_id: emailDecision.decisionId,
      },
      resendMessageId: sendData?.id,
    };
    // A throw here would skip the push branch, and the sent rows above would
    // hold that push on cooldown in the next run.
    try {
      await logEmailDelivery(supabase, emailLogEntry);
    } catch (emailLogError) {
      console.error(
        `${CONTEXT_TAG} Email sent but email log failed for user ${payload.user_id}:`,
        emailLogError,
      );
      result.errors++;
    }
    console.log(
      `${CONTEXT_TAG} Email sent to user ${payload.user_id} (${emailMatches.length} matches)`,
    );
  }
}
