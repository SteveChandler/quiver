import type { AttemptStatus } from "@/lib/alerts/throttle";
import type { AlertConditions } from "@/lib/alerts/types";
import type { CanonicalSessionDecision } from "@/lib/recommendations/canonical-decision";

export const CONTEXT_TAG = "[condition-alert-deliver]";
export const HOLD_STATE_UNAVAILABLE_MAX_ATTEMPTS = 3;

export const QUEUE_MARK_REASONS = [
  "delivered",
  "stale",
  "below_score_floor",
  "major_event_hold",
  "contact_policy_hold",
  "canonical_safety_rejected",
  "canonical_decision:verdict_no",
  "shadow_withheld",
  "delivery_disabled",
  "allowlist_excluded",
  "cooldown",
  "user_cap",
  "channel_disabled",
  "missing_destination",
  "deduplicated",
  "no_enabled_channels",
  "mixed_deliberate_skip",
  "orphaned_profile",
  "failed_delivery",
  "invalid_payload",
  "unrecorded_consumption",
  "hold_state_unavailable_retry_exhausted",
] as const;

export type QueueMarkReason = (typeof QUEUE_MARK_REASONS)[number];

/**
 * Minimum best_score worth interrupting someone for. Rules match on thresholds, which
 * says a session is acceptable, not that it is worth the drive. In the 7 days after the
 * 2026-08-10 pipeline repair, 9 of 56 queued alerts scored below this — the weakest 0.09.
 */
export const ALERT_MIN_DELIVERABLE_SCORE = 0.3;

export type RecordedAttempt = {
  channel: Channel;
  status: AttemptStatus;
  skipReason: string | null;
};

export type ForecastAlertShadowOutcome = {
  status: "shadow_withheld";
  verdict: CanonicalSessionDecision["verdict"];
  reason_code: CanonicalSessionDecision["reasonCode"];
  preset_type: string | null;
  would_use_channels: Channel[];
};

export function createQueueMarkedByReason(): Record<QueueMarkReason, number> {
  return Object.fromEntries(
    QUEUE_MARK_REASONS.map((reason) => [reason, 0]),
  ) as Record<QueueMarkReason, number>;
}

export const DEGRADED_QUEUE_MARK_REASONS = new Set<QueueMarkReason>([
  "orphaned_profile",
  "failed_delivery",
  "invalid_payload",
  "unrecorded_consumption",
  "hold_state_unavailable_retry_exhausted",
]);

export type Channel = "email" | "push";

export type RuleEmbed = {
  name: string;
  preset_type: string | null;
  notify_email: boolean;
  notify_push: boolean;
  conditions?: AlertConditions | null;
};

export type BeachEmbed = {
  id?: string;
  name: string;
  slug?: string | null;
  timezone?: string | null;
  lat?: number | null;
  lon?: number | null;
  wind_offshore_deg?: number | null;
  wind_offshore_tol_deg?: number | null;
  learned_conditions?: unknown;
  aspect_deg?: number | null;
  preferred_tide_ft_min?: number | null;
  preferred_tide_ft_max?: number | null;
  preferred_tide_direction?: string | null;
  swell_window_center_deg?: number | null;
  swell_window_halfwidth_deg?: number | null;
  break_type?: string | null;
  skill_level?: string | null;
};

export type AlertQueueRowWithBestScore = {
  id: string;
  user_id: string;
  rule_id: string;
  beach_id: string;
  alert_date: string;
  send_at: string;
  window_start: string;
  window_end: string;
  best_hour: string;
  best_score: number | string | null;
  conditions_snapshot: unknown;
  sent: boolean;
  alert_rules: unknown;
  beaches: unknown;
};

export type AlertQueueRefreshUpdateWithBestScore = {
  window_start: string;
  window_end: string;
  best_hour: string;
  best_score: number;
  conditions_snapshot: Record<string, unknown>;
};
