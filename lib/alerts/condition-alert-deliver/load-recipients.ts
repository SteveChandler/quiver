import type { QueueItemWithMeta } from "@/lib/alerts/payload-builder";
import { isAlertEmailGateEnabled } from "@/lib/flags/alert-email-gate";
import {
  ALERT_EMAIL_HISTORY_DAYS,
  alertEmailDaysEngagedByUser,
} from "@/lib/alerts/email-gate";
import { selectAllPages } from "@/lib/services/wave-stations/paging";
import { alertSurferFor, fetchAlertSizeClasses } from "@/lib/alerts/alert-surfer";
import type { AlertSurfer } from "@/lib/alerts/rate-alert-hour";
import type { ServiceRoleClient } from "./run-state";
import { CONTEXT_TAG, type AlertQueueRowWithBestScore } from "./types";

export type ProfileRow = {
  id: string;
  // profiles.email is nullable in the schema. Historical rows can have
  // NULL even though auth.users.email is set (signup-trigger ordering
  // edge case fixed forward in migration 20260503*). The email branch
  // below guards on this; push delivery still proceeds on null email.
  email: string | null;
  display_name: string | null;
  notif_email_enabled: boolean;
  notif_push_enabled: boolean;
  // The push worker's per-type gate for forecast_alert; the email gate
  // must not count push as delivered when this is false.
  notif_forecast_alerts: boolean | null;
  experience_level: string | null;
  // Drives the email quiet-hours window resolution (same source the
  // push worker uses via resolveNotificationTimezone). Nullable;
  // falls back to DEFAULT_TIMEZONE.
  timezone: string | null;
};

export type RecipientProfiles = {
  profilesByUser: Map<string, ProfileRow>;
  ratingSkillByUser: Map<string, string | null>;
  /** Who each alert is rated for. A queue row whose profile is gone has no entry. */
  surferByUser: Map<string, AlertSurfer>;
};

export type RecentSentAttempt = {
  rule_id: string;
  user_id: string;
  attempted_at: Date;
  skip_reason: string | null;
};

export type EmailGateInputs = {
  emailGateReadable: boolean;
  activeDeviceUserIds: Set<string>;
  alertEmailDaysEngaged: Map<string, boolean[]>;
};

/**
 * Fetches profile data for the queue's user set in a single query.
 * profiles.id is a 1:1 mirror of auth.users.id, so we can key by user_id.
 */
export async function loadRecipientProfiles(
  supabase: ServiceRoleClient,
  queueRows: AlertQueueRowWithBestScore[],
): Promise<RecipientProfiles> {
  const userIds = Array.from(new Set(queueRows.map((r) => r.user_id)));
  const { data: profileRows, error: profilesError } = await supabase
    .from("profiles")
    .select(
      "id, email, display_name, notif_email_enabled, notif_push_enabled, notif_forecast_alerts, timezone, experience_level",
    )
    .in("id", userIds);

  if (profilesError) throw profilesError;

  const profilesByUser = new Map<string, ProfileRow>();
  // One rating skill per user, so the hold gate and every decision rate the same skill.
  const ratingSkillByUser = new Map<string, string | null>();
  const surferByUser = new Map<string, AlertSurfer>();
  const sizeClassesByUser = await fetchAlertSizeClasses(supabase, userIds);
  for (const row of (profileRows ?? []) as ProfileRow[]) {
    const surfer = alertSurferFor(row.id, row.experience_level, sizeClassesByUser);
    profilesByUser.set(row.id, row);
    surferByUser.set(row.id, surfer);
    ratingSkillByUser.set(row.id, surfer.skillLevel);
  }
  return { profilesByUser, ratingSkillByUser, surferByUser };
}

/**
 * Fetches recent 'sent' attempts once for cooldown (per-rule, 24h) and
 * weekly cap (per-user, 7d) decisions. The 7d window covers both.
 * Reads every page: a capped response would hide sends from both gates.
 */
export async function loadRecentSentAttempts(
  supabase: ServiceRoleClient,
): Promise<RecentSentAttempt[]> {
  const sinceWeek = new Date(
    Date.now() - 7 * 24 * 60 * 60 * 1000,
  ).toISOString();
  // The id breaks attempted_at ties, so page order is stable. Each row written or deleted
  // during the read can repeat or skip at most one row at a page boundary, so this
  // matters only above one page.
  const recentSentRows = await selectAllPages<{
    rule_id: string;
    user_id: string;
    attempted_at: string;
    skip_reason: string | null;
  }>((from, to) =>
    supabase
      .from("alert_delivery_attempts")
      .select("rule_id, user_id, attempted_at, skip_reason")
      .eq("status", "sent")
      .gte("attempted_at", sinceWeek)
      .order("attempted_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );

  return recentSentRows.map((r) => ({
    rule_id: r.rule_id,
    user_id: r.user_id,
    attempted_at: new Date(r.attempted_at),
    skip_reason: r.skip_reason ?? null,
  }));
}

/**
 * Email gate inputs, read once per run. A failed read turns the
 * gate off for this run (emails send as before) rather than
 * stopping push delivery with a throw.
 */
export async function loadEmailGateInputs(
  supabase: ServiceRoleClient,
  forecastDeliveryEnabled: boolean,
  scoreEligibleItems: QueueItemWithMeta[],
): Promise<EmailGateInputs> {
  const emailGateEnabled =
    forecastDeliveryEnabled && isAlertEmailGateEnabled();
  const activeDeviceUserIds = new Set<string>();
  let alertEmailDaysEngaged = new Map<string, boolean[]>();
  let emailGateReadable = emailGateEnabled;
  const emailGateUserIds = Array.from(
    new Set(
      scoreEligibleItems
        .filter((item) => item.notify_email)
        .map((item) => item.user_id),
    ),
  );
  if (emailGateEnabled && emailGateUserIds.length > 0) {
    try {
      // Same device definition as the push worker (lib/notifications/worker.ts dispatchPush).
      const devices = await selectAllPages<{ user_id: string }>(
        (from, to) =>
          supabase
            .from("user_devices")
            .select("user_id")
            .in("user_id", emailGateUserIds)
            .is("retired_at", null)
            .order("id", { ascending: true })
            .range(from, to),
      );
      for (const device of devices) activeDeviceUserIds.add(device.user_id);

      const alertEmailHistoryStart = new Date(
        Date.now() - ALERT_EMAIL_HISTORY_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString();
      const alertEmails = await selectAllPages<{
        user_id: string;
        local_date: string | null;
        sent_at: string;
        opened_at: string | null;
        clicked_at: string | null;
      }>((from, to) =>
        supabase
          .from("email_send_log")
          .select("user_id, local_date, sent_at, opened_at, clicked_at")
          .in("user_id", emailGateUserIds)
          .eq("email_type", "conditions_alert")
          .gte("sent_at", alertEmailHistoryStart)
          .order("sent_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      );
      alertEmailDaysEngaged = alertEmailDaysEngagedByUser(alertEmails);
    } catch (gateReadError) {
      emailGateReadable = false;
      console.error(
        `${CONTEXT_TAG} email gate read failed; sending alert emails ungated this run`,
        gateReadError,
      );
    }
  }
  return { emailGateReadable, activeDeviceUserIds, alertEmailDaysEngaged };
}
