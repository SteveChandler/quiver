import { buildConditionsLine } from "@/lib/mailer/templates/ConsolidatedAlertEmail";
import type {
  AlertRevalidationBeachMeta,
  QueueItemWithMeta,
} from "@/lib/alerts/payload-builder";
import type { AlertConditions, MatchingWindow } from "@/lib/alerts/types";
import { formatWaveHeightRange } from "@/lib/formatters/surf-data";
import type { PositiveRecommendationPolicyContext } from "@/lib/recommendations/major-event-hold/adapters/notification";
import {
  buildCanonicalDecisionFromAlertMatches,
  canonicalAlertCandidateId,
  type CanonicalSessionDecision,
} from "@/lib/recommendations/canonical-decision";
import {
  ALERT_MIN_DELIVERABLE_SCORE,
  type BeachEmbed,
  type Channel,
} from "./types";

export function enabledChannels(item: QueueItemWithMeta): Channel[] {
  const channels: Channel[] = [];
  if (item.notify_email) channels.push("email");
  if (item.notify_push) channels.push("push");
  return channels;
}

export function toRevalidationBeachMeta(
  beachId: string,
  beach: BeachEmbed,
): AlertRevalidationBeachMeta | null {
  if (
    typeof beach.lat !== "number" ||
    !Number.isFinite(beach.lat) ||
    typeof beach.lon !== "number" ||
    !Number.isFinite(beach.lon)
  ) {
    return null;
  }

  // The shared rating reads more beach columns than the alert conditions do, so keep them all.
  return {
    ...(beach as Partial<AlertRevalidationBeachMeta>),
    id: beach.id ?? beachId,
    name: beach.name,
    slug: beach.slug ?? null,
    lat: beach.lat,
    lon: beach.lon,
    timezone: beach.timezone ?? "America/Los_Angeles",
    wind_offshore_deg: beach.wind_offshore_deg ?? null,
    wind_offshore_tol_deg: beach.wind_offshore_tol_deg ?? null,
    aspect_deg: beach.aspect_deg ?? null,
    learned_conditions: beach.learned_conditions ?? null,
    preferred_tide_ft_min: beach.preferred_tide_ft_min ?? null,
    preferred_tide_ft_max: beach.preferred_tide_ft_max ?? null,
    preferred_tide_direction: beach.preferred_tide_direction ?? null,
    swell_window_center_deg: beach.swell_window_center_deg ?? null,
    swell_window_halfwidth_deg: beach.swell_window_halfwidth_deg ?? null,
    break_type: beach.break_type ?? null,
    skill_level: beach.skill_level ?? null,
  };
}

export function parseQueuedBestScore(value: unknown): number {
  const score =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim().length > 0
        ? Number(value)
        : Number.NaN;
  if (Number.isFinite(score)) return score;
  // Fail open so malformed queue data cannot silently mute the alert channel.
  return ALERT_MIN_DELIVERABLE_SCORE;
}

export function resolveRuleWeeklyCap(
  conditions?: AlertConditions | null,
): number | null {
  const value = conditions?.max_frequency_per_week;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    return null;
  }
  return Math.min(value, 14);
}

export function resolveQuietHoursOverride(
  items: QueueItemWithMeta[],
): { quiet_hours_start: number; quiet_hours_end: number } | null {
  for (const item of items) {
    const start =
      typeof item.conditions?.quiet_hours_start === "number"
        ? item.conditions.quiet_hours_start
        : null;
    const end =
      typeof item.conditions?.quiet_hours_end === "number"
        ? item.conditions.quiet_hours_end
        : null;
    if (
      start !== null &&
      end !== null &&
      Number.isInteger(start) &&
      Number.isInteger(end) &&
      start >= 0 &&
      start <= 23 &&
      end >= 0 &&
      end <= 23 &&
      start !== end
    ) {
      return { quiet_hours_start: start, quiet_hours_end: end };
    }
  }
  return null;
}

function waveLabelFromSnapshot(
  snapshot: Record<string, unknown>,
): string | null {
  const value = snapshot.wave_height;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return formatWaveHeightRange(value);
}

export function buildRenderedMatchDetails(
  matches: MatchingWindow[],
): Array<Record<string, unknown>> {
  return matches.map((match) => ({
    rule_id: match.rule_id,
    rule_name: match.rule_name,
    beach_id: match.beach_id,
    beach_name: match.beach_name,
    window_start: match.window_start,
    window_end: match.window_end,
    best_hour: match.best_hour,
    wave_label: waveLabelFromSnapshot(match.conditions_snapshot),
    snapshot_summary: buildConditionsLine(match.conditions_snapshot),
  }));
}

export function buildAlertSessionDecision(args: {
  matches: MatchingWindow[];
  profileExperience: unknown;
  anchorTime?: Date;
}): CanonicalSessionDecision {
  const anchorTime = args.anchorTime ?? new Date();
  const starts = args.matches
    .map((match) => Date.parse(match.window_start))
    .filter(Number.isFinite);
  const ends = args.matches
    .map((match) => Date.parse(match.window_end))
    .filter(Number.isFinite);
  const scopeStart =
    starts.length > 0
      ? new Date(Math.min(...starts)).toISOString()
      : anchorTime.toISOString();
  const scopeEnd =
    ends.length > 0
      ? new Date(Math.max(...ends)).toISOString()
      : anchorTime.toISOString();

  return buildCanonicalDecisionFromAlertMatches({
    anchorTime: anchorTime.toISOString(),
    scope: {
      kind: "plan_next_session",
      windowStart: scopeStart,
      windowEnd: scopeEnd,
      timezone: args.matches[0]?.beach_timezone ?? "UTC",
    },
    profileExperience: args.profileExperience,
    recommendationAvailability: {
      state: "available",
      holdEpoch: `notification:alert:${anchorTime.toISOString()}`,
      resolutionAsOf: anchorTime.toISOString(),
    },
    matches: args.matches,
  });
}

/** A beginner window is labelled "Beginner friendly" under any verdict. */
export function hasBeginnerWindow(item: QueueItemWithMeta): boolean {
  const reason = item.conditions_snapshot.beginner_window_reason;
  return typeof reason === "string" && reason.trim().length > 0;
}

export function selectedAlertMatch(
  matches: MatchingWindow[],
  decision: CanonicalSessionDecision,
): MatchingWindow | null {
  const candidateId = decision.selection?.candidateId;
  if (!candidateId) return null;
  return (
    matches.find((match) => canonicalAlertCandidateId(match) === candidateId) ??
    null
  );
}

export function policyContextForMatch(
  match: MatchingWindow | undefined,
): PositiveRecommendationPolicyContext | null {
  if (!match) return null;
  const startsAtMs = Date.parse(match.window_start);
  const endsAtMs = Date.parse(match.window_end);
  if (
    !Number.isFinite(startsAtMs) ||
    !Number.isFinite(endsAtMs) ||
    endsAtMs <= startsAtMs
  ) {
    return null;
  }

  return {
    kind: "positive_session_recommendation",
    beach_id: match.beach_id,
    starts_at: match.window_start,
    ends_at: match.window_end,
  };
}
