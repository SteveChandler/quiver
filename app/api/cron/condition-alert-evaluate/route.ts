// app/api/cron/condition-alert-evaluate/route.ts
import { NextResponse } from "next/server";
import { validateCronRequest } from "@/lib/middleware/api-wrappers";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { withCronOutcome } from "@/lib/cron/outcome";
import { findMatchingWindows } from "@/lib/alerts/window-finder";
import { evaluateWatchedCall } from "@/lib/alerts/watched-call-evaluator";
import { selectActionableAlertWindow } from "@/lib/alerts/actionable-window-selector";
import { getDaylightWindow } from "@/lib/alerts/sunrise";
import { prepareAlertForecastHours, type EnhancedForecastAlertRow } from "@/lib/alerts/revalidate-alert-window";
import { createAlertTideCache, type AlertTideClient } from "@/lib/alerts/alert-tide-samples";
import { isAlertHourlyWindowsEnabledFor } from "@/lib/flags/alert-hourly-windows";
import { CAPS, resolveEntitlement } from "@/lib/alerts/entitlements";
import { foundingAccessAppliesTo, getFoundingAccessSettings } from "@/lib/flags/founding-access";
import { getUpcomingSurfDate, getUtcDayBounds } from "@/lib/alerts/timezone-utils";
import type { AlertConditions, BeachAlertMeta } from "@/lib/alerts/types";
import type { Database } from "@/types/database.generated";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { getMinRideable, MINIMUM_VIABLE_WINDOW_MINUTES } from "@/lib/utils/surf-call-logic";
import type { Beach } from "@/types/database";
import { parseSkillLevel } from "@/lib/domains/user-preferences/skill-level";
import { alertSurferFor, fetchAlertSizeClasses } from "@/lib/alerts/alert-surfer";
import { resolveNotificationMajorEventHold } from "@/lib/recommendations/major-event-hold/adapters/notification";
import type { RecommendationHoldReasonCode } from "@/lib/recommendations/major-event-hold/types";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

export const revalidate = 0;
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const CONTEXT_TAG = "[condition-alert-evaluate]";

type ProfileRow = Pick<
  Database["public"]["Tables"]["profiles"]["Row"],
  | "id"
  | "home_beach_id"
  | "timezone"
  | "notif_forecast_alerts"
  | "notif_email_enabled"
  | "notif_push_enabled"
  | "experience_level"
  | "created_at"
>;
type BeachRow = Beach;
type EntitlementRow = Pick<
  Database["public"]["Tables"]["user_entitlements"]["Row"],
  "user_id" | "is_pro" | "is_trialing" | "billing_issue" | "expires_at"
>;
type AlertQueueInsertWithBestScore =
  Database["public"]["Tables"]["alert_queue"]["Insert"] & {
    best_score: number;
  };

interface ConditionAlertEvaluationSummary {
  status: "ok" | "degraded";
  evaluated: number;
  matched: number;
  queued: number;
  skipped: number;
  skipped_unsurfable: number;
  skipped_by_reason: Record<RecommendationHoldReasonCode, number>;
  errors: number;
}

type ForecastDayRead = {
  data: Database["public"]["Tables"]["enhanced_forecasts"]["Row"][] | null;
  error: PostgrestError | null;
};

// One enhanced_forecasts read per beach and day per run: rules from many users on one beach share it.
// A failed read leaves the map, so the next rule retries it as it did before.
function createForecastReadMemo(
  supabase: SupabaseClient<Database>,
): (beachId: string, start: string, end: string) => Promise<ForecastDayRead> {
  const reads = new Map<string, Promise<ForecastDayRead>>();
  return async (beachId, start, end) => {
    const key = `${beachId}|${start}|${end}`;
    let pending = reads.get(key);
    if (!pending) {
      pending = (async (): Promise<ForecastDayRead> => {
        const { data, error } = await supabase
          .from("enhanced_forecasts")
          .select("*")
          .eq("beach_id", beachId)
          .gte("forecast_at", start)
          .lt("forecast_at", end)
          .order("forecast_at", { ascending: true });
        return { data, error };
      })();
      reads.set(key, pending);
    }
    const shared = pending;
    try {
      const result = await shared;
      if (result.error && reads.get(key) === shared) reads.delete(key);
      // Each rule gets its own copy of the rows, as it did with its own read.
      return { data: structuredClone(result.data), error: result.error };
    } catch (error) {
      if (reads.get(key) === shared) reads.delete(key);
      throw error;
    }
  };
}

async function handleGet(request: Request) {
  if (!validateCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createSupabaseServiceRoleClient();
  const tideFor = createAlertTideCache(supabase as unknown as AlertTideClient);
  const forecastsFor = createForecastReadMemo(supabase);

  try {
    const summary = await withCronOutcome(
      {
        job: "/api/cron/condition-alert-evaluate",
        unit: "alerts_queued",
        expectedMin: 1,
        getProduced: (result) => result.queued,
        legitimatelyZero: (result) => {
          if (
            result.status === "ok" &&
            result.errors === 0 &&
            result.skipped_by_reason.hold_state_unavailable === 0
          ) {
            return { reason: "No actionable alert windows matched this cycle" };
          }
          return undefined;
        },
        failureReason: (result) =>
          result.status === "degraded"
            ? "Matched alert windows dropped without a safety hold"
            : null,
      },
      async () => {
        const result: ConditionAlertEvaluationSummary = {
          status: "ok",
          evaluated: 0,
          matched: 0,
          queued: 0,
          skipped: 0,
          skipped_unsurfable: 0,
          skipped_by_reason: {
            hold_state_unavailable: 0,
            major_event_hold: 0,
            water_quality_hold: 0,
          },
          errors: 0,
        };

        // 1. Fetch all enabled rules — flat select, no embeds.
        //    Previously this used profiles!inner(...) which requires PostgREST to
        //    resolve the two-hop FK alert_rules.user_id → auth.users.id ← profiles.id.
        //    That embed was throwing silently in prod (A2 diagnosis H1, ~60% confidence).
        const { data: rules, error: rulesError } = await supabase
          .from("alert_rules")
          .select("id, user_id, beach_id, name, conditions, notify_email, notify_push, preset_type, created_at")
          .eq("enabled", true)
          .or("preset_type.is.null,preset_type.neq.similarity_match");

        if (rulesError) throw rulesError;
        if (!rules || rules.length === 0) {
          console.log(`${CONTEXT_TAG} No enabled alert rules found`);
          return { ...result, message: "No rules to evaluate" };
        }

        // 2. Collect distinct user + beach IDs for batch lookups.
        const userIds = [...new Set(rules.map((r) => r.user_id))];
        const beachIds = [...new Set(rules.map((r) => r.beach_id))];

        // 3. Three flat selects in parallel — no join resolution, no relationship hop.
        //    The founding access settings are read once per run; the signup
        //    cutoff is applied per user from profiles.created_at.
        const [profilesRes, beachesRes, entitlementsRes, foundingSettings] = await Promise.all([
          supabase
            .from("profiles")
            .select("id, home_beach_id, timezone, notif_forecast_alerts, notif_email_enabled, notif_push_enabled, experience_level, created_at")
            .in("id", userIds),
          supabase
            .from("beaches")
            .select("*")
            .in("id", beachIds),
          supabase
            .from("user_entitlements")
            .select("user_id, is_pro, is_trialing, billing_issue, expires_at")
            .in("user_id", userIds),
          getFoundingAccessSettings(),
        ]);

        if (profilesRes.error) throw profilesRes.error;
        if (beachesRes.error) throw beachesRes.error;
        // user_entitlements legitimately has no rows for free users — only throw on hard errors.
        if (entitlementsRes.error) throw entitlementsRes.error;

        // 4. Build O(1) lookup maps.
        const profilesById = new Map<string, ProfileRow>();
        for (const p of profilesRes.data ?? []) profilesById.set(p.id, p);

        const beachesById = new Map<string, BeachRow>();
        for (const b of beachesRes.data ?? []) beachesById.set(b.id, b);

        const missingHomeBeachIds = [...new Set(
          (profilesRes.data ?? [])
            .map((profile) => profile.home_beach_id)
            .filter((id): id is string => id !== null && !beachesById.has(id)),
        )];
        if (missingHomeBeachIds.length > 0) {
          const { data: homeBeaches, error: homeBeachesError } = await supabase
            .from("beaches")
            .select("*")
            .in("id", missingHomeBeachIds);
          if (homeBeachesError) throw homeBeachesError;
          for (const beach of homeBeaches ?? []) beachesById.set(beach.id, beach);
        }

        const entitlementByUserId = new Map<string, EntitlementRow>();
        for (const e of entitlementsRes.data ?? []) entitlementByUserId.set(e.user_id, e);

        // 5. Group rules by user, skipping users with no profile or alerts disabled.
        const byUser = new Map<string, typeof rules>();
        for (const rule of rules) {
          const profile = profilesById.get(rule.user_id);
          if (!profile) {
            console.error(`${CONTEXT_TAG} No profile found for user ${rule.user_id}, skipping rule ${rule.id}`);
            result.errors++;
            continue;
          }
          if (!profile.notif_forecast_alerts) {
            result.skipped++;
            continue;
          }
          const beach = beachesById.get(rule.beach_id);
          if (!beach) {
            console.error(`${CONTEXT_TAG} No beach found for beach_id ${rule.beach_id}, skipping rule ${rule.id}`);
            result.errors++;
            continue;
          }
          const existing = byUser.get(rule.user_id) ?? [];
          existing.push(rule);
          byUser.set(rule.user_id, existing);
        }

        const sizeClassesByUser = await fetchAlertSizeClasses(supabase, [...byUser.keys()]);

        // 6. Evaluate each user's rules.
        for (const [userId, userRules] of byUser) {
          try {
            const profile = profilesById.get(userId)!;
            // The rating skill, not the raw one: deliver holds and decides with the same value.
            const surfer = alertSurferFor(userId, profile.experience_level, sizeClassesByUser);
            const profileExperience = parseSkillLevel(surfer.skillLevel);
            const homeBeachId = profile.home_beach_id;
            const homeBeach = homeBeachId ? beachesById.get(homeBeachId) : undefined;
            const now = new Date();
            const surfDatesByBeach = new Map(userRules.map((rule) => [
              rule.beach_id,
              getUpcomingSurfDate(now, homeBeach?.timezone ?? profile.timezone ?? beachesById.get(rule.beach_id)!.timezone),
            ]));

            // A surf alert is unique per beach, not per user. This lets an
            // actionable second break through while keeping repeat windows at
            // the same break quiet for the rest of the local day.
            // `beach_id` is introduced by the same migration as this
            // behavior; keep this boundary untyped until generated DB types
            // are refreshed in the deployment environment.
            const { data: existing, error: existingError } = await (supabase as any)
              .from("alert_deliveries")
              .select("beach_id, alert_date")
              .eq("user_id", userId)
              .in("alert_date", [...new Set(surfDatesByBeach.values())]);

            if (existingError) throw existingError;

            const deliveredBeachDates = new Set(
              ((existing ?? []) as Array<{ beach_id?: unknown; alert_date?: unknown }>)
                .filter((delivery) => typeof delivery.beach_id === "string" && typeof delivery.alert_date === "string")
                .map((delivery) => `${delivery.beach_id}:${delivery.alert_date}`),
            );
            // A watched call queues nothing; it stays in so that it retires on a day its beach had an alert.
            const eligibleRules = userRules.filter(
              (rule) => rule.preset_type === "watched_call"
                || !deliveredBeachDates.has(`${rule.beach_id}:${surfDatesByBeach.get(rule.beach_id)}`),
            );
            if (eligibleRules.length === 0) {
              result.skipped += userRules.length;
              continue;
            }

            // Apply entitlement caps — skip newest rules first.
            const entitlementRow = entitlementByUserId.get(userId) ?? null;
            const foundingAccess = foundingAccessAppliesTo(
              foundingSettings,
              profilesById.get(userId)?.created_at,
            );
            const tier = resolveEntitlement(userId, entitlementRow, foundingAccess);
            const caps = CAPS[tier];
            const sortedRules = [...eligibleRules].sort(
              (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
            );
            const activeRules = sortedRules.slice(0, caps.totalRules);

            for (const rule of activeRules) {
              result.evaluated++;
              const beach = beachesById.get(rule.beach_id) as BeachAlertMeta;
              const userLocalDate = surfDatesByBeach.get(rule.beach_id)!;
              const conditions = rule.conditions as AlertConditions;

              // A watched call queues no push: the button only watches the spot. The rule retires once its window ends.
              if (rule.preset_type === "watched_call") {
                result.skipped++;
                const watched = conditions.watched_call;
                if (!watched || evaluateWatchedCall({ watched, now: new Date() }).keepWatchActive) continue;
                const { error: retireError } = await supabase
                  .from("alert_rules")
                  .update({ enabled: false })
                  .eq("id", rule.id);
                if (retireError) {
                  console.error(`${CONTEXT_TAG} Failed to retire watched call:`, retireError);
                  result.errors++;
                }
                continue;
              }

              const { start: todayStart, end: todayEnd } = getUtcDayBounds(userLocalDate, beach.timezone);

              const { data: forecasts, error: forecastsError } = await forecastsFor(rule.beach_id, todayStart, todayEnd);

              if (forecastsError) throw forecastsError;

              if (!forecasts || forecasts.length === 0) continue;

              // For the surfability gate the preparation also returns the MAX numeric from
              // each raw wave_height string, not parseFloat's first-number result:
              // enhanced_forecasts.wave_height is sometimes a range like "1-2ft" (see
              // lib/services/forecast/apply-beach-height-offset.ts). The parsed lower bound
              // is conservative for matching; "is anything in this window rideable?" wants
              // the upper. Hourly matching (ALERT_HOURLY_WINDOWS) interpolates both.
              const hourly = isAlertHourlyWindowsEnabledFor(userId);
              const tideSamples = hourly ? await tideFor(rule.beach_id, todayStart, todayEnd) : null;
              const { daylight, maxWaveByForecastAt, rateHour } = prepareAlertForecastHours(
                forecasts as EnhancedForecastAlertRow[],
                beach,
                { hourly, surfer, tideSamples },
              );
              if (daylight.length === 0) continue;

              const allWindows = findMatchingWindows(conditions, daylight, beach, rateHour);
              if (allWindows.length === 0) continue;

              // Surfability gate: a rule can match conditions the user picked
              // (e.g. waves > 1ft) on a day that's still genuinely unsurfable
              // for the beach (max wave in the window below the break-type
              // minimum, or window shorter than 30 min). Suppress those — the
              // user only wants a report when paddling out is actually worth
              // it.
              //
              // We gate on the MAX wave height across the window's hours, not
              // the best-scoring hour from the snapshot. The snapshot picks the
              // hour with the best composite score (clean wind / matching
              // swell), which can be a small-but-glassy hour even when a later
              // hour in the same window has rideable size. Using the max
              // captures "is there ANY rideable hour in this window?"
              //
              // Mirrors the NO conditions in lib/utils/surf-call-logic.ts
              // computeSurfCall (waves below getMinRideable, no viable window).
              // Inlined here because the alert pipeline shapes
              // (FoundWindow/ForecastHour/BeachAlertMeta) don't match the
              // discovery shapes computeSurfCall expects.
              const beachRow = beachesById.get(rule.beach_id)!;
              const minRideable = getMinRideable(beachRow as unknown as Beach);
              const windows = allWindows.filter((w) => {
                const startMs = new Date(w.window_start).getTime();
                const endMs = new Date(w.window_end).getTime();
                const durationMinutes = (endMs - startMs) / 60000;
                if (durationMinutes < MINIMUM_VIABLE_WINDOW_MINUTES) return false;

                const maxWave = daylight.reduce<number | null>((max, hour) => {
                  const t = new Date(hour.forecast_at).getTime();
                  // window_end is exclusive: on hourly rows the hour at window_end is a real, non-matching hour.
                  if (t < startMs || t >= endMs) return max;
                  // Prefer the upper bound from the raw range string when
                  // available; fall back to the parsed lower bound.
                  const candidate =
                    maxWaveByForecastAt.get(hour.forecast_at) ??
                    (typeof hour.wave_height === "number" && Number.isFinite(hour.wave_height)
                      ? hour.wave_height
                      : null);
                  if (candidate === null) return max;
                  return max === null ? candidate : Math.max(max, candidate);
                }, null);

                // If we have any wave-height samples in the window and the max
                // is below the rideable minimum, drop. If we have no samples
                // (all null), let it through — fail-open for missing data
                // beats a silent suppression on every report.
                if (maxWave !== null && maxWave < minRideable) return false;

                return true;
              });
              if (windows.length === 0) {
                result.skipped_unsurfable++;
                continue;
              }

              const matchedWindow = selectActionableAlertWindow(windows, new Date());
              if (!matchedWindow) continue;

              result.matched++;

              // Local midnight can resolve to the previous solar day in Hawaii.
              const { sunrise } = getDaylightWindow(beach.lat, beach.lon, new Date(matchedWindow.window_start));

              let holdSuppressed = false;
              for (const window of [matchedWindow]) {
                const holdResolution = await resolveNotificationMajorEventHold({
                  eventId: `condition-alert-evaluate:${rule.id}:${window.window_start}`,
                  type: "forecast_alert",
                  payload: {
                    beach_id: rule.beach_id,
                    configured_beach_id: rule.beach_id,
                    forecast_at: window.best_hour,
                    policy_context: {
                      kind: "positive_session_recommendation",
                      beach_id: rule.beach_id,
                      starts_at: window.window_start,
                      ends_at: window.window_end,
                    },
                  },
                  profileExperience,
                });
                if (holdResolution.status === "suppressed") {
                  result.skipped++;
                  result.skipped_by_reason[holdResolution.reasonCode]++;
                  console.warn(`${CONTEXT_TAG} Suppressed matched alert window`, {
                    rule_id: rule.id,
                    user_id: userId,
                    beach_id: rule.beach_id,
                    reason_code: holdResolution.reasonCode,
                  });
                  holdSuppressed = true;
                  continue;
                }

                const sendAtDate = new Date(new Date(window.window_start).getTime() - 2 * 60 * 60 * 1000);
                const clampedSendAt = sendAtDate < sunrise ? sunrise : sendAtDate;
                const sendAt = clampedSendAt < new Date() ? new Date() : clampedSendAt;
                const queueRow: AlertQueueInsertWithBestScore = {
                  user_id: userId,
                  rule_id: rule.id,
                  beach_id: rule.beach_id,
                  alert_date: userLocalDate,
                  send_at: sendAt.toISOString(),
                  window_start: window.window_start,
                  window_end: window.window_end,
                  best_hour: window.best_hour,
                  best_score: window.best_score,
                  // conditions_snapshot is Record<string,unknown> from MatchingWindow
                  // but the DB column is typed as Json — structurally compatible.
                  conditions_snapshot: window.conditions_snapshot as import("@/types/database.generated").Json,
                };

                const { error: insertError } = await supabase
                  .from("alert_queue")
                  .upsert(
                    queueRow,
                    { onConflict: "rule_id,alert_date,window_start", ignoreDuplicates: true }
                  );

                if (insertError) {
                  console.error(`${CONTEXT_TAG} Failed to queue alert:`, insertError);
                  result.errors++;
                } else {
                  result.queued++;
                }
              }

              if (!holdSuppressed) {
                await supabase
                  .from("alert_rules")
                  .update({ last_matched_at: new Date().toISOString() })
                  .eq("id", rule.id);
              }
            }
          } catch (err) {
            console.error(`${CONTEXT_TAG} Error evaluating user ${userId}:`, err);
            result.errors++;
          }
        }

        // A matched window that never reaches the queue is only expected when a
        // real safety hold suppressed it (`major_event_hold`) — that is the hold
        // system working, and must stay `ok` or every big-swell day alarms falsely.
        // `hold_state_unavailable` is the opposite: the hold could not be resolved
        // at all, so the alert was dropped by a failure. That is the state which
        // silently killed every forecast alert from 2026-07-26 onward.
        if (result.skipped_by_reason.hold_state_unavailable > 0) {
          result.status = "degraded";
          console.warn(`${CONTEXT_TAG} Matched alert windows dropped without a safety hold`, {
            matched: result.matched,
            queued: result.queued,
            skipped_by_reason: result.skipped_by_reason,
            errors: result.errors,
          });
        }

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

export const GET = withErrorNoStore(handleGet, "/api/cron/condition-alert-evaluate");
