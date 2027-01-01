import type { QueueItemWithMeta } from "@/lib/alerts/payload-builder";
import type { AlertSurfer } from "@/lib/alerts/rate-alert-hour";
import {
  enabledChannels,
  parseQueuedBestScore,
  toRevalidationBeachMeta,
} from "./helpers";
import type { DeliverRunContext } from "./run-state";
import {
  ALERT_MIN_DELIVERABLE_SCORE,
  type AlertQueueRowWithBestScore,
  type BeachEmbed,
  type RuleEmbed,
} from "./types";

/** Counts earlier runs that left each queue row on an unresolved hold state. */
export async function loadPreviousUnresolvedHoldRuns(
  ctx: DeliverRunContext,
  queueRows: AlertQueueRowWithBestScore[],
): Promise<void> {
  const { supabase, previousUnresolvedHoldRunsByQueue } = ctx;
  const {
    data: unresolvedHoldAttemptsRaw,
    error: unresolvedHoldAttemptsError,
  } = await supabase
    .from("alert_delivery_attempts")
    .select("queue_id, channel")
    .in(
      "queue_id",
      queueRows.map((row) => row.id),
    )
    .eq("status", "skipped_disabled")
    .eq("skip_reason", "major_event_hold:hold_state_unavailable");
  if (unresolvedHoldAttemptsError) throw unresolvedHoldAttemptsError;

  const unresolvedCountsByQueueChannel = new Map<string, number>();
  for (const attempt of (unresolvedHoldAttemptsRaw ?? []) as Array<{
    queue_id: string;
    channel: string;
  }>) {
    const key = `${attempt.queue_id}:${attempt.channel}`;
    unresolvedCountsByQueueChannel.set(
      key,
      (unresolvedCountsByQueueChannel.get(key) ?? 0) + 1,
    );
  }
  for (const row of queueRows) {
    const priorRuns = Math.max(
      unresolvedCountsByQueueChannel.get(`${row.id}:email`) ?? 0,
      unresolvedCountsByQueueChannel.get(`${row.id}:push`) ?? 0,
    );
    previousUnresolvedHoldRunsByQueue.set(row.id, priorRuns);
  }
}

/** Flattens a queue row and its rule + beach embeds into the shape consolidateQueueItems expects. */
export function toQueueItem(row: AlertQueueRowWithBestScore): QueueItemWithMeta {
  const rule = row.alert_rules as unknown as RuleEmbed;
  const beach = row.beaches as unknown as BeachEmbed;
  const conditionsSnapshot = (row.conditions_snapshot ?? {}) as Record<
    string,
    unknown
  >;
  return {
    id: row.id,
    user_id: row.user_id,
    rule_id: row.rule_id,
    beach_id: row.beach_id,
    alert_date: String(row.alert_date),
    send_at: row.send_at,
    window_start: row.window_start,
    window_end: row.window_end,
    best_hour: row.best_hour,
    forecast_id:
      typeof conditionsSnapshot.forecast_id === "string"
        ? conditionsSnapshot.forecast_id
        : undefined,
    conditions_snapshot: conditionsSnapshot,
    sent: row.sent,
    rule_name: rule.name,
    preset_type: rule.preset_type,
    beach_name: beach.name,
    beach_slug: beach.slug ?? null,
    beach_skill_level: beach.skill_level ?? null,
    beach_timezone: beach.timezone ?? "America/Los_Angeles",
    notify_email: rule.notify_email,
    notify_push: rule.notify_push,
    conditions: rule.conditions ?? null,
    beach_meta: toRevalidationBeachMeta(row.beach_id, beach),
    best_score: parseQueuedBestScore(row.best_score),
  };
}

/**
 * Revalidates each forecast item against the latest forecasts. Returns the refreshed
 * items whose window has not ended; consumes duplicates and stale items.
 */
export async function refreshForecastItems(
  ctx: DeliverRunContext,
  forecastItems: QueueItemWithMeta[],
  surferByUser: ReadonlyMap<string, AlertSurfer>,
): Promise<QueueItemWithMeta[]> {
  const {
    refreshQueueItemFromLatestForecasts,
    persistRefreshedQueueItem,
    recordAttempt,
    markQueueItemsConsumed,
    result,
  } = ctx;
  const items: QueueItemWithMeta[] = [];
  const staleItems: Array<{ item: QueueItemWithMeta; skipReason: string }> = [];
  for (const item of forecastItems) {
    const { item: refreshed, diagnostic } = await refreshQueueItemFromLatestForecasts(
      item,
      surferByUser.get(item.user_id) ?? { skillLevel: null, sizeClasses: null },
    );
    if (refreshed && Date.parse(refreshed.window_end) > Date.now()) {
      const persisted = await persistRefreshedQueueItem(refreshed);
      if (!persisted) {
        for (const channel of enabledChannels(item)) {
          await recordAttempt({
            queueId: item.id,
            ruleId: item.rule_id,
            userId: item.user_id,
            channel,
            status: "skipped_dedup_collision",
            skipReason: "refreshed rule/date/window already belongs to another queue row",
          });
        }
        await markQueueItemsConsumed([item], "deduplicated");
        continue;
      }
      items.push(refreshed);
    } else {
      staleItems.push({
        item,
        skipReason: refreshed
          ? `window_ended_unrevalidated:window_end=${refreshed.window_end}`
          : `no_matching_window${diagnostic ? `:${diagnostic}` : ""}`,
      });
    }
  }

  if (staleItems.length > 0) {
    for (const { item, skipReason } of staleItems) {
      for (const channel of enabledChannels(item)) {
        await recordAttempt({
          queueId: item.id,
          ruleId: item.rule_id,
          userId: item.user_id,
          channel,
          status: "skipped_stale_forecast",
          skipReason,
        });
      }
    }
    const marked = await markQueueItemsConsumed(staleItems.map(({ item }) => item), "stale");
    if (marked) result.skippedStale += staleItems.length;
  }
  return items;
}

/** Consumes items below the deliverable score floor; returns the rest. */
export async function withholdLowScoreItems(
  ctx: DeliverRunContext,
  items: QueueItemWithMeta[],
): Promise<QueueItemWithMeta[]> {
  const { recordAttempt, markQueueItemsConsumed } = ctx;
  const lowScoreItems = items.filter(
    (item) =>
      parseQueuedBestScore(item.best_score) < ALERT_MIN_DELIVERABLE_SCORE,
  );
  if (lowScoreItems.length > 0) {
    for (const item of lowScoreItems) {
      for (const channel of enabledChannels(item)) {
        await recordAttempt({
          queueId: item.id,
          ruleId: item.rule_id,
          userId: item.user_id,
          channel,
          // The status CHECK excludes a dedicated below-floor status.
          status: "skipped_disabled",
          skipReason: `below_score_floor:score=${parseQueuedBestScore(item.best_score)}<floor ${ALERT_MIN_DELIVERABLE_SCORE}`,
        });
      }
    }
    await markQueueItemsConsumed(lowScoreItems, "below_score_floor");
  }
  const scoreEligibleItems = items.filter(
    (item) =>
      parseQueuedBestScore(item.best_score) >=
      ALERT_MIN_DELIVERABLE_SCORE,
  );
  return scoreEligibleItems;
}
