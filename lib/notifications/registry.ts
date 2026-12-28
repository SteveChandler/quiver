/**
 * Notification type registry — single source of truth for every notification
 * type Quiver emits. The delivery worker reads from this to know which
 * channels to dispatch on, which prefs gate them, and how to format push/
 * in-app payloads.
 *
 * Adding a new type:
 *   1. Add an entry below.
 *   2. (Optional) Add the per-type pref column to `profiles` if needed.
 *   3. Producers call `enqueueNotification({ type: 'your_new_type', ... })`.
 *   4. Native client `setupNotificationListeners` adds a `case` for the type
 *      in `quiver-native/src/lib/push-notifications.ts`.
 *
 * Dedupe model: enqueue-time only, via the partial unique index on
 * (recipient_user_id, type, dedupe_key) on `notification_events`. The worker
 * does NOT do windowed re-suppression — once an event is enqueued, it is
 * delivered (subject to prefs/self/quiet-hours). When a producer needs a
 * "don't re-notify within N days" semantics (e.g. follow on/off/on), it
 * encodes the time bucket in the dedupe_key itself, e.g.
 *   `follow:${actor_id}:${recipient_id}:${YYYY-WW}`
 * so the next bucket window can enqueue a fresh event.
 *
 * Plan: ~/.claude/plans/on-quiver-native-we-have-snug-tiger.md (Phase 1d).
 */

import { z } from "zod";

import type {
  NotificationDeliveryStatus,
  NotificationPushPayload,
  NotificationTypeDef,
} from "./types";
import { pushTitle } from "./copy/push-title";
import { alsoGoodSentence } from "./copy/daily-call-copy";
import {
  parseMajorSwellNotificationPayload,
  type MajorSwellNotificationPayload,
} from "./types/major-swell";
import {
  parseDailyCallPayload,
  type DailyCallPayload,
} from "./types/daily-call";
import { canonicalSessionDecisionSchema } from "@/lib/recommendations/canonical-decision/contract";
import { formatSwellPeriod, formatWindSpeed } from "@/lib/formatters/surf-data";
import { hashString } from "@/lib/utils/display-name-utils";
import { getDirectionDegrees, parseWaveHeightRange, parseWavePeriod, parseWindSpeedOrNull } from "@/lib/utils/number-parsing";
import { roundWaveHeight } from "@/lib/utils/wave-formatters";

// ─── Phase 5e: payload schemas (validatePayload source of truth) ─────────────

const likeSchema = z.object({
  session_id: z.string().min(1),
  beach_name: z.string().nullable().optional(),
});

const watchSessionReadySchema = z.object({
  session_id: z.string().min(1),
  beach_name: z.string().trim().min(1),
  wave_count: z.number().int().nonnegative(),
}).strict();

const watchSessionNeedsBeachSchema = z.object({
  import_id: z.string().min(1),
  started_at: z.string().datetime({ offset: true }),
  timezone: z.string().min(1).optional(),
}).strict();

// follow has no required fields; actor identity comes from BuildCtx.
const followSchema = z.record(z.string(), z.unknown());

const positiveRecommendationPolicyContextSchema = z
  .object({
    kind: z.literal("positive_session_recommendation"),
    beach_id: z.string().uuid(),
    starts_at: z.string().datetime({ offset: true }),
    ends_at: z.string().datetime({ offset: true }),
  })
  .strict()
  .superRefine((context, refinement) => {
    if (Date.parse(context.ends_at) <= Date.parse(context.starts_at)) {
      refinement.addIssue({
        code: "custom",
        path: ["ends_at"],
        message: "ends_at must be after starts_at",
      });
    }
  });

type PositiveRecommendationPolicyContextPayload = z.infer<
  typeof positiveRecommendationPolicyContextSchema
>;

const forecastAlertSchema = z.object({
  alert_date: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
  beach_id: z.string().nullable().optional(),
  configured_beach_id: z.string().min(1).optional(),
  beach_slug: z.string().nullable().optional(),
  forecast_at: z.string().nullable().optional(),
  policy_context: positiveRecommendationPolicyContextSchema.optional(),
  session_decision: canonicalSessionDecisionSchema.optional(),
  matches: z.unknown().optional(),
  quiet_hours_start: z.number().int().min(0).max(23).optional(),
  quiet_hours_end: z.number().int().min(0).max(23).optional(),
  queue_items: z
    .array(z.object({ queue_id: z.string(), rule_id: z.string() }))
    .optional(),
});

const watchedCallUpdateSchema = z
  .object({
    // post_window is no longer produced (#1818); it stays so queued rows and old feed items still validate.
    category: z.enum(["still_on", "call_changed", "better_nearby", "post_window"]),
    cause: z.string().min(1),
    alert_rule_id: z.string().min(1),
    beach_id: z.string().min(1),
    beach_name: z.string().min(1),
    recommendation_id: z.string().min(1),
    prior_recommendation_id: z.string().min(1),
    window_start: z.string().datetime({ offset: true }),
    window_end: z.string().datetime({ offset: true }),
    forecast_at: z.string().datetime({ offset: true }).nullable(),
    title: z.string().min(1),
    body: z.string().min(1),
    queue_items: z
      .array(z.object({ queue_id: z.string().min(1), rule_id: z.string().min(1) }))
      .optional(),
  })
  .strict();

type WatchedCallUpdatePayload = z.infer<typeof watchedCallUpdateSchema>;

const trialEndingSchema = z.object({
  title: z.string().min(1),
  body: z.string().min(1),
  trial_ends_at: z.string().min(1),
});

const logSessionNudgeSchema = z
  .object({
    cohort: z.string().min(1),
    title: z.string().min(1),
    body: z.string().min(1),
    beach_id: z.string().nullable().optional(),
    beach_name: z.string().nullable().optional(),
    policy_context: positiveRecommendationPolicyContextSchema.optional(),
    notification_category: z.string().optional(),
    trigger_source: z.string().optional(),
    relevance_confidence: z
      .enum(["high", "medium", "low", "unknown"])
      .optional(),
    beach_confidence: z.enum(["high", "medium", "low", "unknown"]).optional(),
    assumed_attendance: z.literal(false).optional(),
    attendance_confidence_score: z.number().finite().optional(),
    beach_confidence_score: z.number().finite().optional(),
    relevance_score: z.number().finite().optional(),
  })
  .strict()
  .superRefine((payload, refinement) => {
    if (
      payload.cohort === "free_home_firing" &&
      payload.policy_context === undefined
    ) {
      refinement.addIssue({
        code: "custom",
        path: ["policy_context"],
        message: "free_home_firing requires positive recommendation context",
      });
    }
  });

const weekendLocalDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return (
      !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
    );
  }, "Invalid local date");

const WEEKEND_WINDOW_VARIANT_COUNT = 6;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function weekendWindowVariant(userId: string, weekendStart: string): number {
  const weekIndex = Math.floor(Date.parse(weekendStart) / WEEK_MS);
  return ((hashString(userId) + weekIndex) % WEEKEND_WINDOW_VARIANT_COUNT + WEEKEND_WINDOW_VARIANT_COUNT)
    % WEEKEND_WINDOW_VARIANT_COUNT;
}

const weekendWindowSchema = z
  .object({
    snapshot_id: z.string().uuid(),
    weekend_start: weekendLocalDateSchema,
    weekend_end: weekendLocalDateSchema,
    qualifying_count: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    beach_id: z.string().uuid(),
    lead_beach_id: z.string().uuid(),
    lead_beach_name: z.string().min(1),
    lead_window_local: z.string().min(1),
    lead_window_time: z.string().min(1).optional(),
    lead_window_part_of_day: z.enum(["morning", "afternoon", "evening"]).optional(),
    lead_wave_height: z.string().nullish(),
    lead_period: z.string().nullish(),
    lead_wind_speed: z.string().nullish(),
    lead_wind_direction: z.string().nullish(),
    variant_index: z.number().int().min(0).max(WEEKEND_WINDOW_VARIANT_COUNT - 1).optional(),
    forecast_at: z.string().datetime({ offset: true }),
    policy_context: positiveRecommendationPolicyContextSchema,
    // The local date of the surf slot the push claims; without it the push takes no slot.
    alert_date: weekendLocalDateSchema.optional(),
    // WEEKEND_WINDOW_BODY_V2_ENABLED only: the v2 title and body.
    title: z.string().min(1).optional(),
    body: z.string().min(1).optional(),
    body_version: z.literal("v2").optional(),
  })
  .strict()
  .superRefine((payload, context) => {
    if (payload.body_version === "v2" && (!payload.title || !payload.body)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["body_version"],
        message: "a v2 body needs its title and body",
      });
    }
    const expectedEnd = new Date(`${payload.weekend_start}T00:00:00.000Z`);
    expectedEnd.setUTCDate(expectedEnd.getUTCDate() + 1);
    if (payload.weekend_end !== expectedEnd.toISOString().slice(0, 10)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["weekend_end"],
        message: "weekend_end must follow weekend_start",
      });
    }
    if (
      payload.beach_id !== payload.lead_beach_id ||
      payload.policy_context.beach_id !== payload.lead_beach_id
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["beach_id"],
        message: "beach IDs must agree with the lead result",
      });
    }
    if (payload.forecast_at !== payload.policy_context.starts_at) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["forecast_at"],
        message: "forecast_at must agree with policy_context.starts_at",
      });
    }
  });

const weeklyStreakReminderSchema = z.object({
  streak: z.number().int().min(1),
  period_key: z.string().optional(),
  // The local date of the streak's last moment, against the send date. Missing on events
  // queued before the field existed.
  ends: z.enum(["today", "tomorrow"]).optional(),
  notification_category: z.string().optional(),
  trigger_source: z.string().optional(),
  relevance_confidence: z.enum(["high", "medium", "low", "unknown"]).optional(),
  beach_confidence: z.enum(["high", "medium", "low", "unknown"]).optional(),
  assumed_attendance: z.literal(false).optional(),
});

const waterQualitySchema = z.object({
  beach_id: z.string().min(1),
  beach_slug: z.string().min(1),
  beach_name: z.string().min(1),
  status: z.enum(["good", "advisory", "closure", "unknown"]),
  previous_status: z
    .enum(["good", "advisory", "closure", "unknown"])
    .nullable(),
  status_changed_at: z.string().min(1),
  rain_advisory: z.object({
    event_id: z.string().uuid(),
    phase: z.enum(["start", "end"]),
    source: z.enum(["county_general", "metar_runoff"]),
    region: z.string().min(1),
    started_at: z.string().min(1),
    last_rain_at: z.string().nullable(),
    expires_at: z.string().min(1),
    end_reason: z.enum(["dry_72h", "county_lifted"]).nullable().optional(),
  }).optional(),
});

const dailyDigestSchema = z.object({
  alert_date: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
  match_count: z.number().int().nonnegative().optional(),
  // Phase 5h: consolidated summaries from the morning digest cron. Both
  // optional — the cron populates them as the data integrations land.
  forecast_summary: z
    .object({
      top_match: z.string().min(1),
      match_count: z.number().int().nonnegative(),
    })
    .optional(),
  water_quality_summary: z
    .object({
      advisory_count: z.number().int().nonnegative(),
      closure_count: z.number().int().nonnegative(),
    })
    .optional(),
});

// One-time ask to a push-on surfer with no home break. The native tap routes on `type` alone.
const homeBreakAskSchema = z.object({}).strict();

// Phase 5i: admin types — push-only, master-pref-only, no quiet hours.
const adminTestSchema = z.object({
  title: z.string().min(1).max(80).optional(),
  body: z.string().min(1).max(240).optional(),
});

const adminBroadcastSchema = z.object({
  title: z.string().min(1).max(80),
  body: z.string().min(1).max(240),
  url: z.string().nullable().optional(),
  data: z.record(z.string(), z.string()).optional(),
});

/**
 * Map a worker's per-channel status onto the legacy alert_delivery_attempts
 * status enum. Returns null for non-terminal-or-irrelevant statuses (e.g.
 * deferred_quiet_hours — the next worker tick will produce the real outcome).
 */
function mapWorkerStatusToAlertAttempt(
  status: NotificationDeliveryStatus,
):
  | "sent"
  | "skipped_no_device"
  | "skipped_channel_disabled"
  | "skipped_dedup_collision"
  | "skipped_disabled"
  | "failed_provider"
  | "failed_internal"
  | null {
  switch (status) {
    case "sent":
      return "sent";
    case "skipped_no_device":
      return "skipped_no_device";
    case "skipped_pref_master":
    case "skipped_pref_type":
      return "skipped_channel_disabled";
    case "skipped_dedup":
      return "skipped_dedup_collision";
    case "skipped_disabled":
    case "skipped_self":
      return "skipped_disabled";
    case "failed_provider":
      return "failed_provider";
    case "failed_internal":
      return "failed_internal";
    case "deferred_quiet_hours":
      return null;
    default:
      return null;
  }
}

// Default 10pm–4am local quiet hours (defer mode). Overridden per-type below
// where the producer's existing semantics need different behavior (e.g.
// trial_ending runs at 9am PT and never needs nighttime suppression).
const DEFAULT_QUIET = { mode: "defer", windowStart: 22, windowEnd: 4 } as const;
const NO_QUIET = { mode: "ignore" } as const;
const SURF_ALERT_PUSH_PRESENTATION = {
  iosSound: "quiver-alert.wav",
  androidChannelId: "quiver-alerts-v1",
} as const satisfies Pick<
  NotificationPushPayload,
  "iosSound" | "androidChannelId"
>;

// ─── Payload shapes (what producers pass + what builders consume) ────────────

type LikePayload = z.infer<typeof likeSchema>;

type WatchSessionReadyPayload = z.infer<typeof watchSessionReadySchema>;

type WatchSessionNeedsBeachPayload = z.infer<typeof watchSessionNeedsBeachSchema>;

type FollowPayload = z.infer<typeof followSchema>;

interface ForecastAlertPayload {
  alert_date: string;
  /** Pre-consolidated push title/body from the forecast alerts pipeline. */
  title: string;
  body: string;
  /** Optional first-match context for tap-routing to a specific beach. */
  beach_id?: string | null;
  beach_slug?: string | null;
  forecast_at?: string | null;
  policy_context?: PositiveRecommendationPolicyContextPayload;
  session_decision?: z.infer<typeof canonicalSessionDecisionSchema>;
  /** Full match list for the in-app inbox row. */
  matches?: unknown;
  /**
   * Per-rule provenance for cron-side bookkeeping. The forecast_alert
   * onChannelOutcome hook fans out into alert_delivery_attempts (one row per
   * queue item) using these IDs after the worker reaches a terminal channel
   * outcome — so cooldown / weekly-cap reads only see truly-delivered pushes.
   */
  queue_items?: Array<{ queue_id: string; rule_id: string }>;
}

type TrialEndingPayload = z.infer<typeof trialEndingSchema>;

type LogSessionNudgePayload = z.infer<typeof logSessionNudgeSchema>;


type WeekendWindowPayload = z.infer<typeof weekendWindowSchema>;

function weekendWindowCopy(p: WeekendWindowPayload): { title: string; body: string } | null {
  const window = p.lead_window_time;
  const partOfDay = p.lead_window_part_of_day;
  if (p.variant_index === undefined || !window || !partOfDay) return null;

  const height = parseWaveHeightRange(p.lead_wave_height?.replace(/–| to /g, "-"));
  const period = parseWavePeriod(p.lead_period);
  const speed = parseWindSpeedOrNull(p.lead_wind_speed);
  if (!height || !Number.isFinite(height.max) || roundWaveHeight(height.max) <= 0
    || !Number.isFinite(period) || Math.round(period) <= 0 || speed === null || speed < 0) return null;

  const direction = p.lead_wind_direction?.trim().toUpperCase();
  if (speed > 8 && (!direction || getDirectionDegrees(null, direction) === null)) return null;

  const low = roundWaveHeight(height.min);
  const high = roundWaveHeight(height.max);
  const size = low === high ? `${high} ft` : `${low}–${high} ft`;
  const swell = `${size} at ${formatSwellPeriod(period)}`;
  const wind = speed <= 8 ? "light wind" : `${formatWindSpeed(speed)} ${direction}`;
  const lead = p.lead_beach_name;
  const [dayLong] = p.lead_window_local.split(" ", 1);
  const day = dayLong.slice(0, 3);
  const count = p.qualifying_count;
  const remaining = count - 1;
  const more = remaining ? ` ${remaining} more ${remaining === 1 ? "spot" : "spots"} worth a look.` : "";
  const backups = remaining ? ` ${remaining} ${remaining === 1 ? "backup" : "backups"} lined up.` : "";
  const morePicks = remaining ? ` ${remaining} more ${remaining === 1 ? "pick" : "picks"} if it gets crowded.` : "";
  const seeAll = remaining ? ` See all ${count} picks.` : "";

  switch (p.variant_index) {
    case 0:
      return { title: `Weekend's looking fun near ${lead}`, body: `${day} ${window}: ${swell}, ${wind}.${more}` };
    case 1:
      return { title: `${lead} is the pick this weekend`, body: `${day} ${window} brings ${swell} with ${wind}.${backups}` };
    case 2:
      return { title: `Set the alarm for ${dayLong}`, body: `${lead}, ${window}: ${swell}, ${wind}.${seeAll}` };
    case 3:
      return { title: `Good window coming ${dayLong} ${partOfDay}`, body: `${lead}, ${window}: ${swell}, ${wind}.${more}` };
    case 4:
      return { title: `Your weekend starts at ${lead}`, body: `${day} ${window}: ${swell} and ${wind}.${morePicks}` };
    case 5:
      return { title: "Worth a paddle this weekend", body: `${lead} leads ${day} ${window}: ${swell}, ${wind}.${more}` };
    default:
      return null;
  }
}

type WeeklyStreakReminderPayload = z.infer<typeof weeklyStreakReminderSchema>;

type WaterQualityPayload = z.infer<typeof waterQualitySchema>;

type DailyDigestPayload = z.infer<typeof dailyDigestSchema>;

type HomeBreakAskPayload = z.infer<typeof homeBreakAskSchema>;
type AdminTestPayload = z.infer<typeof adminTestSchema>;

type AdminBroadcastPayload = z.infer<typeof adminBroadcastSchema>;

// ─── Registry ─────────────────────────────────────────────────────────────────

export const NOTIFICATION_REGISTRY = {
  like: {
    type: "like",
    channels: ["push", "in_app"],
    prefs: {
      master: { push: "notif_push_enabled", in_app: "notif_inapp_enabled" },
      // Settings UI presents "Likes" as a single notification-type toggle, not
      // a per-channel one — must gate both push and in_app, otherwise users
      // who turn off "Likes" still get inbox rows.
      perType: { push: "notif_likes", in_app: "notif_likes" },
    },
    suppressSelfNotify: true,
    quietHours: DEFAULT_QUIET,
    validatePayload: (input) => likeSchema.parse(input),
    buildPushPayload: (p, ctx) => {
      const liker = ctx.actor?.display_name || "Someone";
      return {
        title: `${liker} liked your session`,
        // No beach: the title alone, as follow sends; no stand-in text.
        body: p.beach_name?.trim() ?? "",
        data: {
          type: "like",
          session_id: p.session_id,
          liker_id: ctx.actorUserId,
        },
      };
    },
    buildInAppPayload: (p, ctx) => ({
      type: "like",
      data: { session_id: p.session_id, liker_id: ctx.actorUserId },
    }),
  } satisfies NotificationTypeDef<LikePayload>,

  follow: {
    type: "follow",
    channels: ["push", "in_app"],
    prefs: {
      master: { push: "notif_push_enabled", in_app: "notif_inapp_enabled" },
      // Same rationale as `like` — single UI toggle gates both channels.
      perType: { push: "notif_follows", in_app: "notif_follows" },
    },
    suppressSelfNotify: true,
    quietHours: DEFAULT_QUIET,
    validatePayload: (input) => followSchema.parse(input) as FollowPayload,
    buildPushPayload: (_p, ctx) => {
      const follower = ctx.actor?.display_name || "Someone";
      return {
        title: `${follower} followed you`,
        body: "",
        data: {
          type: "follow",
          // Native tap-route navigates to UserProfile { userId } — see
          // quiver-native/src/lib/push-notifications.ts:105-133.
          user_id: ctx.actorUserId,
        },
      };
    },
    buildInAppPayload: (_p, ctx) => ({
      type: "follow",
      data: { follower_id: ctx.actorUserId },
    }),
  } satisfies NotificationTypeDef<FollowPayload>,

  watched_call_update: {
    type: "watched_call_update",
    channels: ["push", "in_app"],
    prefs: {
      master: { push: "notif_push_enabled", in_app: "notif_inapp_enabled" },
      perType: { push: "notif_forecast_alerts", in_app: "notif_forecast_alerts" },
    },
    suppressSelfNotify: false,
    quietHours: DEFAULT_QUIET,
    validatePayload: (input) => watchedCallUpdateSchema.parse(input),
    cooldownMs: (payload) => ({
      still_on: 24,
      call_changed: 6,
      better_nearby: 12,
      post_window: 168,
    })[payload.category] * 60 * 60 * 1000,
    cooldownKey: (payload) => payload.category,
    buildPushPayload: (payload) => ({
      ...SURF_ALERT_PUSH_PRESENTATION,
      title: payload.title,
      body: payload.body,
      data: {
        type: "watched_call_update",
        category: payload.category,
        cause: payload.cause,
        alert_rule_id: payload.alert_rule_id,
        beach_id: payload.beach_id,
        recommendation_id: payload.recommendation_id,
        prior_recommendation_id: payload.prior_recommendation_id,
        window_start: payload.window_start,
        window_end: payload.window_end,
        forecast_at: payload.forecast_at,
      },
    }),
    buildInAppPayload: (payload) => ({
      type: "watched_call_update",
      data: {
        category: payload.category,
        cause: payload.cause,
        alert_rule_id: payload.alert_rule_id,
        beach_id: payload.beach_id,
        beach_name: payload.beach_name,
        recommendation_id: payload.recommendation_id,
        prior_recommendation_id: payload.prior_recommendation_id,
        window_start: payload.window_start,
        window_end: payload.window_end,
        forecast_at: payload.forecast_at,
        title: payload.title,
        body: payload.body,
      },
    }),
    onChannelOutcome: async ({ supabase, event, channel, status }) => {
      if (channel !== "push") return;
      const mapped = mapWorkerStatusToAlertAttempt(status);
      if (!mapped) return;
      const rows = (event.payload.queue_items ?? []).map((item) => ({
        queue_id: item.queue_id,
        rule_id: item.rule_id,
        user_id: event.recipient_user_id,
        channel: "push" as const,
        status: mapped,
        skip_reason: `watched_call:${event.payload.category}:${status}`,
        message_instance_id: event.id,
      }));
      if (rows.length === 0) return;
      const { error } = await supabase.from("alert_delivery_attempts").insert(rows);
      if (error) {
        console.error("[notifications/watched_call_update] attempt reconciliation failed", error);
      }
    },
  } satisfies NotificationTypeDef<WatchedCallUpdatePayload>,

  forecast_alert: {
    type: "forecast_alert",
    // Restore push delivery for actionable surf windows. The same per-type
    // forecast-alert toggle gates both push and in-app so users never end up
    // with a push-only or inbox-only mismatch.
    channels: ["push", "in_app"],
    prefs: {
      master: { push: "notif_push_enabled", in_app: "notif_inapp_enabled" },
      // Single UI toggle ("Forecast Alerts") gates both channels.
      perType: {
        push: "notif_forecast_alerts",
        in_app: "notif_forecast_alerts",
      },
    },
    suppressSelfNotify: false,
    surfAlertPriority: 3,
    quietHours: DEFAULT_QUIET,
    validatePayload: (input) =>
      forecastAlertSchema.parse(input) as ForecastAlertPayload,
    buildPushPayload: (p) => ({
      ...SURF_ALERT_PUSH_PRESENTATION,
      title: p.title,
      body: p.body,
      data: {
        type: "forecast_alert",
        utm_source: "quiver",
        utm_medium: "push",
        utm_campaign: "conditions_alert",
        email_type: "conditions_alert",
        alert_date: p.alert_date,
        ...(p.beach_id ? { beach_id: p.beach_id } : {}),
        ...(p.beach_slug ? { beach_slug: p.beach_slug } : {}),
        ...(p.forecast_at ? { forecast_at: p.forecast_at } : {}),
        ...(p.session_decision
          ? {
              decision_id: p.session_decision.decisionId,
              decision_verdict: p.session_decision.verdict,
            }
          : {}),
      },
    }),
    buildInAppPayload: (p) => ({
      type: "forecast_alert",
      data: {
        alert_date: p.alert_date,
        title: p.title,
        body: p.body,
        ...(p.beach_id ? { beach_id: p.beach_id } : {}),
        ...(p.beach_slug ? { beach_slug: p.beach_slug } : {}),
        ...(p.forecast_at ? { forecast_at: p.forecast_at } : {}),
        ...(p.session_decision ? { session_decision: p.session_decision } : {}),
      },
    }),
    /**
     * On terminal push outcomes only, reconcile per-rule rows into
     * alert_delivery_attempts so the condition-alert-deliver cron's cooldown
     * (`status='sent'`) and weekly-cap reads reflect actual worker delivery.
     *
     * Without this hook, the cron pre-wrote `status='sent'` at enqueue time —
     * which burns alert budget for users whose push then terminal-skipped on
     * `skipped_no_device` / `skipped_pref_master` / etc.
     */
    onChannelOutcome: async ({ supabase, event, channel, status }) => {
      if (channel !== "push") return;
      const queueItems = event.payload.queue_items ?? [];
      if (queueItems.length === 0) return;

      const mapped = mapWorkerStatusToAlertAttempt(status);
      if (!mapped) return;

      const rows = queueItems.map((qi) => ({
        queue_id: qi.queue_id,
        rule_id: qi.rule_id,
        user_id: event.recipient_user_id,
        channel: "push" as const,
        status: mapped,
        skip_reason: status,
        message_instance_id: event.id,
      }));

      const { error } = await supabase
        .from("alert_delivery_attempts")
        .insert(rows);
      if (error) {
        console.error(
          `[notifications/forecast_alert.onChannelOutcome] alert_delivery_attempts insert failed for event ${event.id}:`,
          error,
        );
      }
    },
  } satisfies NotificationTypeDef<ForecastAlertPayload>,

  daily_call: {
    type: "daily_call",
    channels: ["push", "in_app"],
    prefs: {
      master: { push: "notif_push_enabled", in_app: "notif_inapp_enabled" },
      perType: {
        push: "notif_forecast_alerts",
        in_app: "notif_forecast_alerts",
      },
    },
    suppressSelfNotify: false,
    surfAlertPriority: 2,
    quietHours: DEFAULT_QUIET,
    validatePayload: parseDailyCallPayload,
    buildPushPayload: (p) => {
      let body = p.reason;
      const options = p.options ?? [];
      const plain = options.map(({ reason: _reason, ...option }) => option);
      const lists = [
        // A beach with a reason reads best alone; the plain list is the fallback when it does not fit.
        ...(options[0]?.reason ? [options.slice(0, 1)] : []),
        ...plain.map((_option, index) => plain.slice(0, plain.length - index)),
      ];
      for (const list of lists) {
        const candidateBody = `${p.reason} ${alsoGoodSentence(list)}`;
        if (candidateBody.length > 240) continue;
        body = candidateBody;
        break;
      }
      return {
        ...SURF_ALERT_PUSH_PRESENTATION,
        title: p.title,
        body,
        data: {
          type: "daily_call",
          beach_id: p.beach_id,
          beach_slug: p.beach_slug,
          alert_date: p.alert_date,
          forecast_at: p.window_start,
          window_start: p.window_start,
          window_end: p.window_end,
          window_local: p.window_local,
          drivers: JSON.stringify(p.drivers),
          ...(options.length ? {
            options: JSON.stringify(options),
            beaches: JSON.stringify([
              { beach_id: p.beach_id, beach_name: p.beach_name, rank: 1, forecast_at: p.window_start },
              ...options.map((option, index) => ({
                beach_id: option.beach_id,
                beach_name: option.beach_name,
                rank: index + 2,
                forecast_at: option.window_start,
              })),
            ]),
          } : {}),
          reason: p.reason,
          decision_id: p.decision_id,
          // "fair" or "go" when the fair-day writer ran; absent on older events. The app caps only "fair" at FAIR.
          ...(p.call_kind ? { call_kind: p.call_kind } : {}),
        },
      };
    },
    buildInAppPayload: (p) => ({
      type: "daily_call",
      data: p,
    }),
  } satisfies NotificationTypeDef<DailyCallPayload>,

  weekend_window: {
    type: "weekend_window",
    channels: ["push"],
    prefs: {
      master: { push: "notif_push_enabled" },
      // A surf plan push, so the forecast alerts toggle owns it; the weekend runner reads the same column.
      perType: { push: "notif_forecast_alerts" },
    },
    suppressSelfNotify: false,
    // One-surf-push-a-day slot; a payload takes it only when it carries alert_date
    // (weekend-scout-runner.ts decides when it sets one). A processed or
    // processing winner keeps the day, so whichever surf push is delivered first that day wins; a pending
    // winner gives way only to a higher priority, so on a tie with swell_watch the first claim wins.
    surfAlertPriority: 1,
    surfAlertHoldNeedsAlertDate: true,
    quietHours: DEFAULT_QUIET,
    validatePayload: (input) => weekendWindowSchema.parse(input),
    buildPushPayload: (p) => {
      const countLabel = p.qualifying_count === 1 ? "spot looks" : "spots look";
      const v2 = p.body_version === "v2" && p.title && p.body ? { title: p.title, body: p.body } : null;
      return {
        ...SURF_ALERT_PUSH_PRESENTATION,
        ...(v2 ?? weekendWindowCopy(p) ?? {
          title: `${p.qualifying_count} ${countLabel} promising this weekend`,
          body: `${p.lead_beach_name} leads ${p.lead_window_local}. See your top picks and why.`,
        }),
        data: {
          type: "weekend_window",
          snapshot_id: p.snapshot_id,
          weekend_start: p.weekend_start,
          weekend_end: p.weekend_end,
          qualifying_count: p.qualifying_count,
          lead_beach_id: p.lead_beach_id,
          lead_beach_name: p.lead_beach_name,
          lead_window_local: p.lead_window_local,
        },
      };
    },
  } satisfies NotificationTypeDef<WeekendWindowPayload>,

  swell_watch: {
    type: "swell_watch",
    channels: ["push", "in_app"],
    prefs: {
      master: { push: "notif_push_enabled", in_app: "notif_inapp_enabled" },
      perType: {
        push: "notif_swell_alerts",
        in_app: "notif_swell_alerts",
      },
    },
    suppressSelfNotify: false,
    surfAlertPriority: 1,
    quietHours: DEFAULT_QUIET,
    cooldownMs: 96 * 60 * 60 * 1000,
    // First alerts keep one shared 96 h window. A follow-up is scoped to its own
    // event and kind, so it is never blocked by the first alert it follows; the
    // runner owns the 24 h spacing between follow-ups.
    cooldownKey: (p) => (
      p.kind && p.kind !== "coming" && p.event_key ? `${p.event_key}:${p.kind}` : "coming"
    ),
    validatePayload: parseMajorSwellNotificationPayload,
    buildPushPayload: (p) => ({
      ...SURF_ALERT_PUSH_PRESENTATION,
      title: p.title,
      body: p.body,
      data: {
        type: "swell_watch",
        beach_id: p.beach_id,
        ...(p.beach_slug ? { beach_slug: p.beach_slug } : {}),
        ...(p.forecast_at ? { forecast_at: p.forecast_at } : {}),
        ...(p.surf_window ? { surf_window: JSON.stringify(p.surf_window) } : {}),
        ...(p.surf_window?.state === "recommended" &&
        p.surf_window.start &&
        p.surf_window.end
          ? { destination: "beach" }
          : {}),
        ...(p.peak_date ? { peak_date: p.peak_date } : {}),
        ...(p.beaches ? { beaches: JSON.stringify(p.beaches) } : {}),
        ...(p.event_key ? { event_key: p.event_key } : {}),
        ...(p.rarity ? { rarity: p.rarity } : {}),
        ...(p.peak_height_ft ? { peak_height_ft: p.peak_height_ft } : {}),
        ...(p.peak_period_s ? { peak_period_s: p.peak_period_s } : {}),
        ...(p.kind ? { kind: p.kind } : {}),
        ...(p.title_id ? { title_id: p.title_id } : {}),
        ...(p.share_url ? { share_url: p.share_url } : {}),
        ...(p.previous_peak_height_ft ? { previous_peak_height_ft: p.previous_peak_height_ft } : {}),
        ...(p.previous_peak_date ? { previous_peak_date: p.previous_peak_date } : {}),
        awareness_signal: p.awareness_signal,
        awareness_severity: p.awareness_severity,
      },
    }),
    buildInAppPayload: (p) => ({
      type: "swell_watch",
      data: {
        beach_id: p.beach_id,
        ...(p.beach_slug ? { beach_slug: p.beach_slug } : {}),
        beach_name: p.beach_name,
        event_start_date: p.event_start_date,
        peak_date: p.peak_date,
        peak_height_ft: p.peak_height_ft,
        peak_period_s: p.peak_period_s,
        forecast_at: p.forecast_at,
        ...(p.surf_window ? { surf_window: p.surf_window } : {}),
        ...(p.surf_window?.state === "recommended" &&
        p.surf_window.start &&
        p.surf_window.end
          ? { destination: "beach" }
          : {}),
        awareness_signal: p.awareness_signal,
        awareness_severity: p.awareness_severity,
        title: p.title,
        body: p.body,
        ...(p.event_key ? { event_key: p.event_key } : {}),
        ...(p.kind ? { kind: p.kind } : {}),
        ...(p.title_id ? { title_id: p.title_id } : {}),
        ...(p.share_url ? { share_url: p.share_url } : {}),
        ...(p.previous_peak_height_ft ? { previous_peak_height_ft: p.previous_peak_height_ft } : {}),
        ...(p.previous_peak_date ? { previous_peak_date: p.previous_peak_date } : {}),
      },
    }),
  } satisfies NotificationTypeDef<MajorSwellNotificationPayload>,

  trial_ending: {
    type: "trial_ending",
    channels: ["push"],
    prefs: {
      master: { push: "notif_push_enabled" },
      perType: {},
    },
    suppressSelfNotify: false,
    // Producer cron runs at 9am PT — quiet-hour window not relevant.
    quietHours: NO_QUIET,
    validatePayload: (input) => trialEndingSchema.parse(input),
    buildPushPayload: (p) => ({
      title: p.title,
      body: p.body,
      data: { type: "trial_ending", trial_ends_at: p.trial_ends_at },
    }),
  } satisfies NotificationTypeDef<TrialEndingPayload>,

  log_session_nudge: {
    type: "log_session_nudge",
    channels: ["push"],
    prefs: {
      master: { push: "notif_push_enabled" },
      perType: { push: "notif_reminders" },
    },
    suppressSelfNotify: false,
    quietHours: NO_QUIET,
    validatePayload: (input) => logSessionNudgeSchema.parse(input),
    buildPushPayload: (p) => ({
      title: p.title,
      body: p.body,
      data: {
        type: "log_session_nudge",
        cohort: p.cohort,
        ...(p.beach_id ? { beach_id: p.beach_id } : {}),
        ...(p.beach_name ? { beach_name: p.beach_name } : {}),
        ...(p.notification_category
          ? { notification_category: p.notification_category }
          : {}),
        ...(p.trigger_source ? { trigger_source: p.trigger_source } : {}),
        ...(p.relevance_confidence
          ? { relevance_confidence: p.relevance_confidence }
          : {}),
        ...(p.beach_confidence ? { beach_confidence: p.beach_confidence } : {}),
        ...(p.assumed_attendance === false
          ? { assumed_attendance: false }
          : {}),
        ...(p.attendance_confidence_score == null
          ? {}
          : { attendance_confidence_score: p.attendance_confidence_score }),
        ...(p.beach_confidence_score == null
          ? {}
          : { beach_confidence_score: p.beach_confidence_score }),
        ...(p.relevance_score == null
          ? {}
          : { relevance_score: p.relevance_score }),
      },
    }),
  } satisfies NotificationTypeDef<LogSessionNudgePayload>,

  watch_session_ready: {
    type: "watch_session_ready",
    channels: ["push"],
    prefs: {
      master: { push: "notif_push_enabled" },
      perType: {},
    },
    suppressSelfNotify: false,
    quietHours: DEFAULT_QUIET,
    validatePayload: (input) => watchSessionReadySchema.parse(input),
    buildPushPayload: (p) => ({
      title: "Your surf is in Quiver",
      // A session with no waves counted names the beach only; "0 waves" reads as a failed upload.
      body: p.wave_count > 0
        ? `${p.beach_name}: ${p.wave_count} ${p.wave_count === 1 ? "wave" : "waves"}`
        : p.beach_name,
      data: { type: "watch_session_ready", session_id: p.session_id, url: `/sessions/${p.session_id}`, deeplink: `quiver://sessions/${p.session_id}` },
    }),
  } satisfies NotificationTypeDef<WatchSessionReadyPayload>,

  watch_session_needs_beach: {
    type: "watch_session_needs_beach",
    channels: ["push"],
    prefs: {
      master: { push: "notif_push_enabled" },
      perType: {},
    },
    suppressSelfNotify: false,
    quietHours: DEFAULT_QUIET,
    validatePayload: (input) => watchSessionNeedsBeachSchema.parse(input),
    buildPushPayload: (p) => {
      let dateFormatter: Intl.DateTimeFormat;
      try {
        dateFormatter = new Intl.DateTimeFormat("en-US", {
          month: "short", day: "numeric", timeZone: p.timezone ?? "UTC",
        });
      } catch {
        dateFormatter = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
      }
      return {
        title: "Pick the beach for your surf",
        body: `Your ${dateFormatter.format(new Date(p.started_at))} surf needs a beach before it can be saved`,
        data: { type: "watch_session_needs_beach", import_id: p.import_id, url: `/sessions/imports/${p.import_id}`, deeplink: `quiver://sessions/imports/${p.import_id}` },
      };
    },
  } satisfies NotificationTypeDef<WatchSessionNeedsBeachPayload>,

  weekly_streak_reminder: {
    type: "weekly_streak_reminder",
    channels: ["push"],
    prefs: {
      master: { push: "notif_push_enabled" },
      perType: { push: "notif_reminders" },
    },
    suppressSelfNotify: false,
    quietHours: DEFAULT_QUIET,
    validatePayload: (input) => weeklyStreakReminderSchema.parse(input),
    buildPushPayload: (p) => ({
      title: "Keep your streak alive",
      // Sent on the last local day of the streak week, before the streak the app shows ends.
      body: `Your ${p.streak}-week streak ends ${p.ends ?? "today"}. Log a session to keep it going.`,
      data: {
        type: "weekly_streak_reminder",
        streak: p.streak,
        ...(p.period_key ? { period_key: p.period_key } : {}),
        ...(p.notification_category
          ? { notification_category: p.notification_category }
          : {}),
        ...(p.trigger_source ? { trigger_source: p.trigger_source } : {}),
        ...(p.relevance_confidence
          ? { relevance_confidence: p.relevance_confidence }
          : {}),
        ...(p.beach_confidence ? { beach_confidence: p.beach_confidence } : {}),
        ...(p.assumed_attendance === false
          ? { assumed_attendance: false }
          : {}),
      },
    }),
  } satisfies NotificationTypeDef<WeeklyStreakReminderPayload>,

  water_quality: {
    type: "water_quality",
    // Water-quality status changes (advisory / closure / all-clear) are
    // actionable safety info, so they go out as push AND land in the in-app
    // inbox. The single "Water quality" Settings toggle (notif_water_quality)
    // gates both channels — same pattern as like/follow/forecast_alert — so a
    // user who turns it off never gets a push or an inbox row.
    channels: ["push", "in_app"],
    prefs: {
      master: { push: "notif_push_enabled", in_app: "notif_inapp_enabled" },
      perType: { push: "notif_water_quality", in_app: "notif_water_quality" },
    },
    suppressSelfNotify: false,
    quietHours: DEFAULT_QUIET,
    validatePayload: (input) => waterQualitySchema.parse(input),
    buildPushPayload: (p) => {
      // Severity ordering: a closure is unambiguously more urgent than an
      // advisory, and an all-clear is reassuring. Recovery is detected via the
      // transition back to 'good' from a prior advisory/closure.
      const isRecovery =
        p.status === "good" &&
        (p.previous_status === "advisory" || p.previous_status === "closure");

      let title: string;
      let body: string;
      if (p.rain_advisory?.phase === "start") {
        title = `Rain advisory: ${p.beach_name}`;
        body = p.rain_advisory.source === "county_general"
          ? "County of San Diego rain advisory. Runoff can raise bacteria until the County lifts it."
          : "Rain fell nearby. Runoff can raise bacteria near drains and creeks for 72 h.";
      } else if (p.rain_advisory?.phase === "end") {
        title = `All clear: ${p.beach_name}`;
        body = p.rain_advisory.end_reason === "county_lifted"
          ? `The County lifted its rain advisory for ${p.beach_name}.`
          : `72 h since the last rain at ${p.beach_name}. The rain advisory has ended.`;
      } else if (p.status === "closure") {
        title = `Beach closed: ${p.beach_name}`;
        body = "High bacteria levels. Don't enter the water.";
      } else if (p.status === "advisory") {
        title = `Water advisory: ${p.beach_name}`;
        body = "Elevated bacteria. Check before paddling out.";
      } else if (isRecovery) {
        title = `All clear: ${p.beach_name}`;
        body = "Water quality is back to safe levels.";
      } else {
        // 'good' with no prior advisory/closure, or 'unknown' — the producer
        // gates these out, but keep the payload safe if one slips through.
        title = `Water update: ${p.beach_name}`;
        body = "Water quality status updated.";
      }
      return {
        title: pushTitle(title),
        body,
        data: {
          type: "water_quality",
          beach_id: p.beach_id,
          beach_slug: p.beach_slug,
          status: p.status,
          ...(p.rain_advisory ? { rain_advisory_phase: p.rain_advisory.phase } : {}),
        },
      };
    },
    buildInAppPayload: (p) => ({
      // Existing legacy in-app rows use 'water_quality_alert' as `type` —
      // keep that to avoid breaking the inbox UI's filtering/icons.
      type: "water_quality_alert",
      data: {
        beach_id: p.beach_id,
        beach_slug: p.beach_slug,
        beach_name: p.beach_name,
        status: p.status,
        previous_status: p.previous_status,
        status_changed_at: p.status_changed_at,
        ...(p.rain_advisory ? { rain_advisory: p.rain_advisory } : {}),
      },
    }),
  } satisfies NotificationTypeDef<WaterQualityPayload>,

  daily_digest: {
    type: "daily_digest",
    // Daily digest is intentionally disabled. Existing legacy rows remain
    // schema-valid, but the worker will not deliver them on any channel.
    channels: [],
    prefs: {
      master: { push: "notif_push_enabled", in_app: "notif_inapp_enabled" },
      perType: {},
    },
    suppressSelfNotify: false,
    quietHours: NO_QUIET,
    validatePayload: (input) => dailyDigestSchema.parse(input),
    buildPushPayload: (p) => {
      // Phase 5h: prefer consolidated summary copy when forecast/water-quality
      // summaries are present. Falls back to the producer-supplied title/body
      // (legacy / cron-not-yet-enriched path).
      let body = p.body;
      const wqs = p.water_quality_summary;
      if (wqs && (wqs.advisory_count > 0 || wqs.closure_count > 0)) {
        const parts: string[] = [];
        if (wqs.closure_count > 0) {
          parts.push(
            `${wqs.closure_count} closure${wqs.closure_count === 1 ? "" : "s"}`,
          );
        }
        if (wqs.advisory_count > 0) {
          parts.push(
            `${wqs.advisory_count} advisor${wqs.advisory_count === 1 ? "y" : "ies"}`,
          );
        }
        body = `${p.body} • Water quality: ${parts.join(" + ")}`;
      }
      return {
        title: p.title,
        body,
        data: { type: "daily_digest", alert_date: p.alert_date },
      };
    },
    buildInAppPayload: (p) => ({
      type: "daily_digest",
      data: {
        alert_date: p.alert_date,
        title: p.title,
        body: p.body,
        match_count: p.match_count ?? 0,
        ...(p.forecast_summary ? { forecast_summary: p.forecast_summary } : {}),
        ...(p.water_quality_summary
          ? { water_quality_summary: p.water_quality_summary }
          : {}),
      },
    }),
  } satisfies NotificationTypeDef<DailyDigestPayload>,

  home_break_ask: {
    type: "home_break_ask",
    channels: ["push"],
    prefs: {
      master: { push: "notif_push_enabled" },
      perType: {},
    },
    suppressSelfNotify: false,
    quietHours: DEFAULT_QUIET,
    validatePayload: (input) => homeBreakAskSchema.parse(input),
    // No deeplink: native tries data.deeplink before the type switch, and the home_break_ask case
    // must run so Home drops the sign.
    buildPushPayload: (_payload) => ({
      title: "Which break is yours?",
      body: "Set it once. We watch swell, wind and tide there and send you the best window.",
      data: { type: "home_break_ask" },
    }),
  } satisfies NotificationTypeDef<HomeBreakAskPayload>,

  admin_test: {
    type: "admin_test",
    channels: ["push"],
    prefs: {
      // Honors master push pref so admins can verify their own
      // notif_push_enabled toggle. No per-type gate — there's no Settings
      // toggle for "admin test pushes" and there shouldn't be.
      master: { push: "notif_push_enabled" },
      perType: {},
    },
    suppressSelfNotify: false,
    quietHours: NO_QUIET,
    validatePayload: (input) => adminTestSchema.parse(input),
    buildPushPayload: (p) => {
      const nowIso = new Date().toISOString();
      return {
        title: p.title ?? "Quiver Test Push",
        body:
          p.body ??
          `Test push sent at ${nowIso}. If you see this, FCM is working.`,
        data: { type: "admin_test", url: "/profile", sent_at: nowIso },
      };
    },
  } satisfies NotificationTypeDef<AdminTestPayload>,

  admin_broadcast: {
    type: "admin_broadcast",
    channels: ["push"],
    prefs: {
      // Honors master push pref. Bypasses per-type prefs (no per-type
      // Settings toggle) AND quiet hours (mode='bypass') because broadcasts
      // are emergency-class — outage notices, app-killer issues, etc.
      master: { push: "notif_push_enabled" },
      perType: {},
    },
    suppressSelfNotify: false,
    quietHours: { mode: "bypass" },
    validatePayload: (input) => adminBroadcastSchema.parse(input),
    buildPushPayload: (p) => ({
      title: p.title,
      body: p.body,
      data: {
        type: "admin_broadcast",
        ...(p.url ? { url: p.url } : {}),
        ...(p.data ?? {}),
      },
    }),
  } satisfies NotificationTypeDef<AdminBroadcastPayload>,
} as const;

export type NotificationType = keyof typeof NOTIFICATION_REGISTRY;

export function isKnownNotificationType(t: string): t is NotificationType {
  return Object.prototype.hasOwnProperty.call(NOTIFICATION_REGISTRY, t);
}

export function getRegistryEntry(t: NotificationType): NotificationTypeDef {
  return NOTIFICATION_REGISTRY[t] as NotificationTypeDef;
}
