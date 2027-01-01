import type { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import type { QueueItemWithMeta } from "@/lib/alerts/payload-builder";
import type { AlertSurfer } from "@/lib/alerts/rate-alert-hour";
import type { AttemptStatus } from "@/lib/alerts/throttle";
import { getUtcDayBounds } from "@/lib/alerts/timezone-utils";
import {
  selectFreshAlertWindow,
  type EnhancedForecastAlertRow,
} from "@/lib/alerts/revalidate-alert-window";
import { loadAlertTideSamples, type AlertTideClient } from "@/lib/alerts/alert-tide-samples";
import { isAlertHourlyWindowsEnabledFor } from "@/lib/flags/alert-hourly-windows";
import {
  CONTEXT_TAG,
  type AlertQueueRefreshUpdateWithBestScore,
  type Channel,
  type ForecastAlertShadowOutcome,
  type QueueMarkReason,
  type RecordedAttempt,
} from "./types";

export type ServiceRoleClient = Awaited<
  ReturnType<typeof createSupabaseServiceRoleClient>
>;

type RecordAttemptArgs = {
  queueId: string;
  ruleId: string;
  userId: string;
  channel: Channel;
  status: AttemptStatus;
  skipReason?: string;
  messageInstanceId?: string;
};

type DeliverRunState = {
  recordedAttemptsByQueue: Map<string, RecordedAttempt[]>;
  deliveryAcceptedQueueIds: Set<string>;
  previousUnresolvedHoldRunsByQueue: Map<string, number>;
  shadowOutcomesByQueue: Map<string, ForecastAlertShadowOutcome>;
  recordAttempt: (args: RecordAttemptArgs) => Promise<void>;
  persistShadowOutcome: (item: QueueItemWithMeta) => Promise<void>;
  addShadowChannel: (items: QueueItemWithMeta[], channel: Channel) => void;
  refreshQueueItemFromLatestForecasts: (
    item: QueueItemWithMeta,
    surfer: AlertSurfer,
  ) => Promise<{ item: QueueItemWithMeta | null; diagnostic?: string }>;
  persistRefreshedQueueItem: (item: QueueItemWithMeta) => Promise<boolean>;
};

export type DeliverRunResult = {
  status: "ok" | "degraded";
  processed: number;
  emailSent: number;
  pushSent: number;
  queueMarked: number;
  queue_marked_by_reason: Record<QueueMarkReason, number>;
  skippedStale: number;
  holdStateUnavailableDeferred: number;
  emailQuietHoursSkipped: number;
  errors: number;
};

/** Everything a delivery phase shares: one run's client, flags, counters and per-queue state. */
export type DeliverRunContext = DeliverRunState & {
  supabase: ServiceRoleClient;
  result: DeliverRunResult;
  forecastDeliveryEnabled: boolean;
  allowlist: Set<string>;
  markQueueItemsConsumed: (
    queueItems: QueueItemWithMeta[],
    reason: QueueMarkReason,
  ) => Promise<boolean>;
};

export function createDeliverRunState(
  supabase: ServiceRoleClient,
): DeliverRunState {
  const recordedAttemptsByQueue = new Map<string, RecordedAttempt[]>();
  const deliveryAcceptedQueueIds = new Set<string>();
  const previousUnresolvedHoldRunsByQueue = new Map<string, number>();
  const shadowOutcomesByQueue = new Map<string, ForecastAlertShadowOutcome>();

  async function recordAttempt(args: {
    queueId: string;
    ruleId: string;
    userId: string;
    channel: Channel;
    status: AttemptStatus;
    skipReason?: string;
    messageInstanceId?: string;
  }): Promise<void> {
    const { error } = await supabase.from("alert_delivery_attempts").insert({
      queue_id: args.queueId,
      rule_id: args.ruleId,
      user_id: args.userId,
      channel: args.channel,
      status: args.status,
      skip_reason: args.skipReason ?? null,
      ...(args.messageInstanceId
        ? { message_instance_id: args.messageInstanceId }
        : {}),
    });
    if (error) {
      console.error(
        `${CONTEXT_TAG} attempt-write-failed:`,
        error.message,
        args,
      );
      return;
    }
    const attempts = recordedAttemptsByQueue.get(args.queueId) ?? [];
    attempts.push({
      channel: args.channel,
      status: args.status,
      skipReason: args.skipReason ?? null,
    });
    recordedAttemptsByQueue.set(args.queueId, attempts);
  }

  async function persistShadowOutcome(item: QueueItemWithMeta): Promise<void> {
    const outcome = shadowOutcomesByQueue.get(item.id);
    if (!outcome) {
      throw new Error(`missing shadow outcome for queue row ${item.id}`);
    }

    const { error } = await (supabase.from("alert_queue") as any)
      .update({ delivery_shadow_outcome: outcome })
      .eq("id", item.id);
    if (error) {
      throw new Error(
        `failed to persist shadow outcome for alert_queue row ${item.id}: ${error.message}`,
      );
    }
  }

  function addShadowChannel(
    items: QueueItemWithMeta[],
    channel: Channel,
  ): void {
    for (const item of items) {
      const outcome = shadowOutcomesByQueue.get(item.id);
      if (!outcome || outcome.would_use_channels.includes(channel)) continue;
      outcome.would_use_channels.push(channel);
    }
  }

  async function refreshQueueItemFromLatestForecasts(
    item: QueueItemWithMeta,
    surfer: AlertSurfer,
  ): Promise<{ item: QueueItemWithMeta | null; diagnostic?: string }> {
    if (!item.conditions || !item.beach_meta) return { item };

    const { start, end } = getUtcDayBounds(
      item.alert_date,
      item.beach_timezone,
    );
    const { data: forecastRows, error } = await supabase
      .from("enhanced_forecasts")
      .select("*")
      .eq("beach_id", item.beach_id)
      .gte("forecast_at", start)
      .lt("forecast_at", end)
      .order("forecast_at", { ascending: true });

    if (error) {
      console.warn(
        `${CONTEXT_TAG} forecast revalidation failed for queue ${item.id}; using queued snapshot:`,
        error.message,
      );
      return { item };
    }

    if (!forecastRows || forecastRows.length === 0) return { item };

    const hourly = isAlertHourlyWindowsEnabledFor(item.user_id);
    const tideSamples = hourly
      ? await loadAlertTideSamples(supabase as unknown as AlertTideClient, item.beach_id, start, end)
      : null;
    const { window: freshWindow, diagnostic } = selectFreshAlertWindow({
      conditions: item.conditions,
      forecastRows: forecastRows as EnhancedForecastAlertRow[],
      beach: item.beach_meta,
      surfer,
      diagnosticAt: item.best_hour,
      hourly,
      tideSamples,
    });
    if (!freshWindow) return { item: null, diagnostic };

    return {
      item: {
        ...item,
        window_start: freshWindow.window_start,
        window_end: freshWindow.window_end,
        best_hour: freshWindow.best_hour,
        forecast_id: freshWindow.forecast_id,
        best_score: freshWindow.best_score,
        conditions_snapshot: {
          ...freshWindow.conditions_snapshot,
          ...(freshWindow.forecast_id
            ? { forecast_id: freshWindow.forecast_id }
            : {}),
        },
      },
    };
  }

  async function persistRefreshedQueueItem(
    item: QueueItemWithMeta,
  ): Promise<boolean> {
    const update: AlertQueueRefreshUpdateWithBestScore = {
      window_start: item.window_start,
      window_end: item.window_end,
      best_hour: item.best_hour,
      best_score: item.best_score,
      conditions_snapshot: item.conditions_snapshot,
    };

    // alert_queue.best_score exists in DB but generated types are stale.
    const { error } = await (supabase.from("alert_queue") as any)
      .update(update)
      .eq("id", item.id);

    if (
      error?.code === "23505" &&
      error.message.includes('"idx_alert_queue_rule_dedup"')
    ) {
      // Another queue row owns this refreshed rule/date/window.
      return false;
    }
    if (error) {
      throw new Error(
        `failed to persist refreshed alert_queue row ${item.id}: ${error.message}`,
      );
    }
    return true;
  }

  return {
    recordedAttemptsByQueue,
    deliveryAcceptedQueueIds,
    previousUnresolvedHoldRunsByQueue,
    shadowOutcomesByQueue,
    recordAttempt,
    persistShadowOutcome,
    addShadowChannel,
    refreshQueueItemFromLatestForecasts,
    persistRefreshedQueueItem,
  };
}
