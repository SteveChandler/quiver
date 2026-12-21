import type { QueueItemWithMeta } from "@/lib/alerts/payload-builder";
import type { ConsolidatedAlertPayload } from "@/lib/alerts/types";
import { cooldownDecision, weeklyCapDecision } from "@/lib/alerts/throttle";
import type { SkillLevel } from "@/lib/domains/user-preferences/skill-level";
import {
  buildAlertSessionDecision,
  hasBeginnerWindow,
  resolveRuleWeeklyCap,
  selectedAlertMatch,
} from "./helpers";
import type { ProfileRow, RecentSentAttempt } from "./load-recipients";
import type { DeliverRunContext } from "./run-state";
import type { Channel } from "./types";

export type PayloadGates = {
  applyThrottle: (
    channelItems: QueueItemWithMeta[],
    channel: Channel,
  ) => Promise<QueueItemWithMeta[]>;
  withholdNotIdeal: (
    channelItems: QueueItemWithMeta[],
    channel: Channel,
  ) => Promise<QueueItemWithMeta[]>;
};

/** One consolidated payload (user + beach) on its way to the email and push channels. */
export type PayloadDelivery = {
  ctx: DeliverRunContext;
  payload: ConsolidatedAlertPayload;
  payloadBeachId: string;
  profile: ProfileRow;
  profileExperience: SkillLevel | null;
  gates: PayloadGates;
  // Queue ids whose EMAIL item was deferred this run because the
  // recipient is inside their quiet-hours window. These must NOT be
  // marked sent — the row stays due+unsent so a later hourly run
  // (once send_at has passed AND they're out of quiet hours) sends it.
  quietDeferredEmailQueueIds: Set<string>;
};

export function createPayloadGates(
  ctx: DeliverRunContext,
  payload: ConsolidatedAlertPayload,
  recentSent: RecentSentAttempt[],
  profileExperience: SkillLevel | null,
): PayloadGates {
  const { forecastDeliveryEnabled, recordAttempt } = ctx;

  // Per-rule cooldown decision (cached) and per-user weekly cap decision.
  // Status priority: skipped_disabled > skipped_allowlist >
  //   skipped_cooldown > skipped_user_cap > skipped_dedup_collision >
  //   skipped_channel_disabled > skipped_no_device > failed_provider > sent.
  const throttleNow = new Date();
  const cooldownByRule = new Map<
    string,
    ReturnType<typeof cooldownDecision>
  >();
  function cooldownFor(
    ruleId: string,
  ): ReturnType<typeof cooldownDecision> {
    const cached = cooldownByRule.get(ruleId);
    if (cached) return cached;
    const decision = cooldownDecision({
      ruleId,
      now: throttleNow,
      recentSentAttempts: recentSent.map((r) => ({
        rule_id: r.rule_id,
        attempted_at: r.attempted_at,
      })),
      windowHours: 24,
    });
    cooldownByRule.set(ruleId, decision);
    return decision;
  }
  const userCap = weeklyCapDecision({
    userId: payload.user_id,
    now: throttleNow,
    recentSentAttempts: recentSent.map((r) => ({
      user_id: r.user_id,
      attempted_at: r.attempted_at,
    })),
    cap: 10,
  });

  // Apply throttle gates to a channel's contributing items, returning the
  // subset that survives. Blocked items get attempt rows written here.
  // Cooldown is checked first (higher priority), then user cap.
  async function applyThrottle(
    channelItems: QueueItemWithMeta[],
    channel: Channel,
  ): Promise<QueueItemWithMeta[]> {
    const survivors: QueueItemWithMeta[] = [];
    for (const item of channelItems) {
      const c = cooldownFor(item.rule_id);
      if (!c.ok) {
        await recordAttempt({
          queueId: item.id,
          ruleId: item.rule_id,
          userId: payload.user_id,
          channel,
          status: c.status,
          skipReason: c.reason,
        });
        continue;
      }
      const ruleCap = resolveRuleWeeklyCap(item.conditions);
      if (ruleCap !== null) {
        const count = recentSent.filter(
          (attempt) => attempt.rule_id === item.rule_id,
        ).length;
        if (count >= ruleCap) {
          await recordAttempt({
            queueId: item.id,
            ruleId: item.rule_id,
            userId: payload.user_id,
            channel,
            status: "skipped_user_cap",
            skipReason: `rule ${item.rule_id} has ${count} sent attempts in last 7d, cap is ${ruleCap}`,
          });
          continue;
        }
      }
      if (!userCap.ok) {
        await recordAttempt({
          queueId: item.id,
          ruleId: item.rule_id,
          userId: payload.user_id,
          channel,
          status: userCap.status,
          skipReason: userCap.reason,
        });
        continue;
      }
      survivors.push(item);
    }
    return survivors;
  }

  // A no verdict with a selection labels the alert "Not ideal"
  // (decisionLabel), which contradicts the user's own matched rule.
  // Step 4 applies this per user; a channel's own matches (one beach,
  // after throttle and notify flags) can still reach it, so check again
  // here. Only beginner windows, labelled "Beginner friendly", go out.
  async function withholdNotIdeal(
    channelItems: QueueItemWithMeta[],
    channel: Channel,
  ): Promise<QueueItemWithMeta[]> {
    if (!forecastDeliveryEnabled) return channelItems;
    const ruleIds = new Set(channelItems.map((item) => item.rule_id));
    const matches = payload.matches.filter(
      (match) =>
        (channel === "email" ? match.notify_email : match.notify_push) &&
        ruleIds.has(match.rule_id),
    );
    const decision = buildAlertSessionDecision({ matches, profileExperience });
    // No selection is the safety rejection below, with its own reason.
    if (decision.verdict !== "no" || !selectedAlertMatch(matches, decision)) {
      return channelItems;
    }
    const kept: QueueItemWithMeta[] = [];
    for (const item of channelItems) {
      if (hasBeginnerWindow(item)) {
        kept.push(item);
        continue;
      }
      await recordAttempt({
        queueId: item.id,
        ruleId: item.rule_id,
        userId: payload.user_id,
        channel,
        status: "skipped_disabled",
        skipReason: "canonical_decision:verdict_no",
      });
    }
    return kept;
  }

  return { applyThrottle, withholdNotIdeal };
}
