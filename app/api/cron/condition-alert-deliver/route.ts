// app/api/cron/condition-alert-deliver/route.ts
//
// Delivery cron — runs hourly at :02 (`2 * * * *`), off the minute-0 pile-up.
// Reads due items from alert_queue, consolidates per user, sends email + push.
// Cadence relaxed from `*/15 * * * *` on 2026-05-02 — initial-rollout latency budget is
// 60 min from evaluator → delivery, acceptable for surf condition alerts.
// Re-tighten if user-volume or feedback warrants it.
//
// Hardened (Task 4) with:
//   - FORECAST_ALERT_DELIVERY_ENABLED forecast send switch (default off)
//   - ALERTS_DELIVERY_USER_ALLOWLIST (comma-separated user_ids; empty = all)
//   - Per-(queue_id, channel) row in `alert_delivery_attempts` for every
//     decision (sent, skipped_*, failed_*).
//
// Forecast shadow mode runs hold, canonical, and channel checks, records the
// outcome, and consumes queue rows without calling an outbound provider.

import { NextResponse } from "next/server";
import { validateCronRequest } from "@/lib/middleware/api-wrappers";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { withCronOutcome } from "@/lib/cron/outcome";
import type { QueueItemWithMeta } from "@/lib/alerts/payload-builder";
import { isForecastAlertDeliveryEnabled } from "@/lib/flags/forecast-alert-delivery";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";
import {
  CONTEXT_TAG,
  DEGRADED_QUEUE_MARK_REASONS,
  QUEUE_MARK_REASONS,
  createQueueMarkedByReason,
  type AlertQueueRowWithBestScore,
  type QueueMarkReason,
} from "@/lib/alerts/condition-alert-deliver/types";
import {
  createDeliverRunState,
  type DeliverRunContext,
} from "@/lib/alerts/condition-alert-deliver/run-state";
import { flagDegradedConsumption } from "@/lib/alerts/condition-alert-deliver/consumption";
import {
  loadPreviousUnresolvedHoldRuns,
  refreshForecastItems,
  toQueueItem,
  withholdLowScoreItems,
} from "@/lib/alerts/condition-alert-deliver/prepare-queue";
import {
  loadEmailGateInputs,
  loadRecentSentAttempts,
  loadRecipientProfiles,
} from "@/lib/alerts/condition-alert-deliver/load-recipients";
import { applyHoldAndVerdictGates } from "@/lib/alerts/condition-alert-deliver/hold-gates";
import { deliverForecastPayloads } from "@/lib/alerts/condition-alert-deliver/forecast-delivery";
import { deliverWatchedItems } from "@/lib/alerts/condition-alert-deliver/watched-delivery";

export const revalidate = 0;
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

async function handleGet(request: Request): Promise<NextResponse> {
  if (!validateCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServiceRoleClient();

  // Env-driven gates. Default OFF for safety; staged rollout via allowlist.
  const forecastDeliveryEnabled = isForecastAlertDeliveryEnabled();
  const allowlistRaw = process.env.ALERTS_DELIVERY_USER_ALLOWLIST ?? "";
  const allowlist = new Set(
    allowlistRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const runState = createDeliverRunState(supabase);

  try {
    const summary = await withCronOutcome(
      {
        job: "/api/cron/condition-alert-deliver",
        unit: "notifications_sent",
        expectedMin: 1,
        getProduced: (result) => result.emailSent + result.pushSent,
        legitimatelyZero: (result) => {
          if (
            result.errors > 0 ||
            result.status !== "ok" ||
            result.holdStateUnavailableDeferred > 0
          ) {
            return undefined;
          }
          if (
            result.processed === 0 &&
            result.queueMarked === 0 &&
            result.emailQuietHoursSkipped === 0
          ) {
            return { reason: "No alert queue items were due for delivery" };
          }
          if (
            result.queueMarked > 0 &&
            result.queue_marked_by_reason.delivery_disabled ===
              result.queueMarked
          ) {
            return {
              reason: "Condition-alert delivery is disabled by feature flag",
            };
          }
          const deliberateSkips = QUEUE_MARK_REASONS.filter(
            (reason) =>
              reason !== "delivered" && !DEGRADED_QUEUE_MARK_REASONS.has(reason),
          ).reduce((sum, reason) => sum + result.queue_marked_by_reason[reason], 0);
          if (
            result.queueMarked > 0 &&
            deliberateSkips === result.queueMarked
          ) {
            return {
              reason: "All consumed alert queue items had deliberate skip outcomes",
            };
          }
          if (result.queueMarked === 0 && result.emailQuietHoursSkipped > 0) {
            return { reason: "Alert emails deferred during recipient quiet hours" };
          }
          return undefined;
        },
        failureReason: (result) =>
          result.status === "degraded"
            ? "Alert queue consumption was unresolved or unexplained"
            : null,
      },
      async () => {
        const result = {
          status: "ok" as "ok" | "degraded",
          processed: 0,
          emailSent: 0,
          pushSent: 0,
          queueMarked: 0,
          queue_marked_by_reason: createQueueMarkedByReason(),
          skippedStale: 0,
          holdStateUnavailableDeferred: 0,
          // Email items deferred because the recipient is inside their
          // quiet-hours window. These rows stay due+unsent so a later hourly
          // run re-evaluates and sends once they're out of quiet hours.
          emailQuietHoursSkipped: 0,
          errors: 0,
        };

        async function markQueueItemsConsumed(
          queueItems: QueueItemWithMeta[],
          reason: QueueMarkReason,
        ): Promise<boolean> {
          if (queueItems.length === 0) return true;

          const queueIds = queueItems.map((item) => item.id);
          const { error } = await supabase
            .from("alert_queue")
            .update({ sent: true })
            .in("id", queueIds);
          if (error) {
            console.error(
              `${CONTEXT_TAG} Failed to mark queue items consumed`,
              {
                reason,
                queue_ids: queueIds,
                error: error.message,
              },
            );
            result.errors++;
            return false;
          }

          result.queueMarked += queueItems.length;
          result.queue_marked_by_reason[reason] += queueItems.length;
          for (const item of queueItems) {
            console.log(`${CONTEXT_TAG} queue-consumed`, {
              reason,
              queue_id: item.id,
              rule_id: item.rule_id,
              user_id: item.user_id,
            });
          }
          return true;
        }

        const ctx: DeliverRunContext = {
          ...runState,
          supabase,
          result,
          forecastDeliveryEnabled,
          allowlist,
          markQueueItemsConsumed,
        };

        // 1. Fetch due, unsent queue items with rule + beach embeddings.
        //    Profiles are fetched in a separate query because `alert_queue.user_id`
        //    has a FK to `auth.users(id)` — not `profiles(id)` — so PostgREST
        //    cannot resolve a `profiles!inner(...)` embedding and returns PGRST200,
        //    500ing the whole cron (blocks all alert types, including similarity).
        const { data: rawItems, error: queueError } = await supabase
          .from("alert_queue")
          .select(
            `
            id, user_id, rule_id, beach_id, alert_date, send_at,
            window_start, window_end, best_hour, best_score, conditions_snapshot, sent,
            alert_rules!inner(name, preset_type, notify_email, notify_push, conditions),
            beaches!inner(
              id, name, slug, timezone, lat, lon,
              wind_offshore_deg, wind_offshore_tol_deg, aspect_deg, learned_conditions,
              preferred_tide_ft_min, preferred_tide_ft_max, preferred_tide_direction,
              swell_window_center_deg, swell_window_halfwidth_deg,
              break_type, skill_level
            )
          `,
          )
          .eq("sent", false)
          .lte("send_at", new Date().toISOString())
          .or(
            "conditions_snapshot->>alert_type.is.null,conditions_snapshot->>alert_type.neq.similarity_match",
          )
          .order("send_at", { ascending: true });

        if (queueError) throw queueError;
        const queueRows = (rawItems ??
          []) as unknown as AlertQueueRowWithBestScore[];
        if (queueRows.length === 0) {
          console.log(`${CONTEXT_TAG} No due queue items`);
          return { ...result, message: "No items due" };
        }

        console.log(`${CONTEXT_TAG} Found ${queueRows.length} due queue items`);

        await loadPreviousUnresolvedHoldRuns(ctx, queueRows);

        // 2. Reshape into flat QueueItemWithMeta (consolidateQueueItems expects this shape)
        const allItems: QueueItemWithMeta[] = queueRows.map((row) =>
          toQueueItem(row),
        );

        const watchedItems = allItems.filter(
          (i) =>
            (i.conditions_snapshot as Record<string, unknown>)?.alert_type ===
            "watched_call_update",
        );
        const forecastItems = allItems.filter(
          (i) =>
            (i.conditions_snapshot as Record<string, unknown>)?.alert_type !==
            "watched_call_update",
        );

        const items = await refreshForecastItems(ctx, forecastItems);
        const scoreEligibleItems = await withholdLowScoreItems(ctx, items);

        // 3. Recipients: profiles, recent sent attempts (throttle) and email gate inputs.
        const recipients = await loadRecipientProfiles(supabase, queueRows);
        const recentSent = await loadRecentSentAttempts(supabase);
        const emailGate = await loadEmailGateInputs(
          supabase,
          forecastDeliveryEnabled,
          scoreEligibleItems,
        );

        // 4. Resolve active operator holds and record the canonical decision
        // for shadow observability before applying delivery gates.
        const deliverableItems = await applyHoldAndVerdictGates(
          ctx,
          scoreEligibleItems,
          recipients,
        );

        await deliverForecastPayloads(ctx, deliverableItems, {
          ...recipients,
          recentSent,
          emailGate,
        });

        await deliverWatchedItems(
          ctx,
          watchedItems,
          recipients.profilesByUser,
          recentSent,
        );

        flagDegradedConsumption(result);

        console.log(`${CONTEXT_TAG} Summary:`, result);
        return result;
      },
    );
    return NextResponse.json(summary, {
      status: summary.status === "degraded" ? 503 : 200,
    });
  } catch (err) {
    console.error(`${CONTEXT_TAG} Fatal error:`, err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

export const GET = withErrorNoStore(handleGet, "/api/cron/condition-alert-deliver");
