/**
 * GET /api/cron/weekly-streak-reminder
 *
 * Last-day reminder for users whose weekly session streak (2+ weeks) is at risk.
 * Runs hourly on UTC Sunday; each user is read only in their own send hour (sendHourStart).
 * The streak, "logged this week" and the period key use UTC ISO weeks, as get_user_streaks
 * (the streak the app shows) does.
 * Auth: Authorization: Bearer <CRON_SECRET> or Vercel Cron header.
 */

import { fromZonedTime } from "date-fns-tz";
import { readAllPages } from "@/lib/alerts/swell-events/paging";
import { getLocalDateString, resolveBeachTimezone } from "@/lib/utils/timezone-utils";
import { chunk } from "@/lib/utils/chunk";
import { SURF_SESSION_SOURCE_FILTER } from "@/lib/sessions/surf-session-filter";
import { normalizeIanaTimezone } from "@/lib/utils/iana-timezone";
import { enqueueNotification } from "@/lib/notifications/enqueue";
import { buildNotificationRelevanceMetadata } from "@/lib/notifications/relevance";
import {
  createErrorResponse,
  createSuccessResponse,
  handleApiError,
  validateCronRequest,
} from "@/lib/middleware/api-wrappers";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { withObservedCron } from "@/lib/cron/observability";
import { withCronOutcome } from "@/lib/cron/outcome";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

export const revalidate = 0;
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const CONTEXT_TAG = "[weekly-streak-reminder]";
const REMINDER_TYPE = "weekly_streak";
const NOTIFICATION_TYPE = "weekly_streak_reminder";
const MS_PER_WEEK = 7 * 24 * 60 * 60 * 1000;
const LOOKBACK_WEEKS = 26;
const MIN_STREAK_WEEKS = 2;
const SEND_LOCAL_HOUR = "17:00:00";
const MS_PER_HOUR = 60 * 60 * 1000;
const SEND_HOURS_BEFORE_END = 2;
// Every send hour falls on UTC Sunday (UTC+14 at 03:00Z to UTC-12 at 22:00Z). Minute 22 keeps
// clear of the :00/:30/:45 edges of the send hours in half- and quarter-hour zones.
const SENTRY_MONITOR = {
  slug: "weekly-streak-reminder",
  schedule: "22 * * * 0",
  maxRuntimeMinutes: 5,
};

interface Candidate {
  userId: string;
  streak: number;
  periodKey: string;
  ends: "today" | "tomorrow";
}

interface RunSummary {
  periodKey: string;
  candidates: number;
  sent: number;
  testAllowlistActive: boolean;
  skipped: {
    remindersDisabled: number;
    outsideSendHour: number;
    alreadyLogged: number;
    alreadyLoggedThisWeek: number;
    streakTooShort: number;
    notInTestAllowlist: number;
    sendFailed: number;
    logFailed: number;
  };
  errors: number;
  durationMs: number;
}

interface WeeklyStreakOutcome {
  summary: RunSummary;
  [key: string]: unknown;
}

async function recordWeeklyStreakOutcome(
  result: WeeklyStreakOutcome,
): Promise<WeeklyStreakOutcome> {
  return withCronOutcome(
    {
      job: "/api/cron/weekly-streak-reminder",
      unit: "reminders_sent",
      expectedMin: 1,
      getProduced: (value) => value.summary.sent,
      legitimatelyZero: (value) =>
        value.summary.candidates === 0
          ? { reason: "No user in their send hour had an at-risk weekly streak" }
          : undefined,
    },
    async () => result,
  );
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function keyToDate(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function shiftDateKey(key: string, days: number): string {
  const date = keyToDate(key);
  date.setUTCDate(date.getUTCDate() + days);
  return dateKey(date);
}

function startOfUtcIsoWeek(date: Date): string {
  const utc = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  );
  const isoDay = utc.getUTCDay() === 0 ? 7 : utc.getUTCDay();
  utc.setUTCDate(utc.getUTCDate() - isoDay + 1);
  return dateKey(utc);
}

function isoWeekKey(weekStartKey: string): string {
  const weekStart = keyToDate(weekStartKey);
  const thursday = new Date(weekStart);
  thursday.setUTCDate(thursday.getUTCDate() + 3);
  const isoYear = thursday.getUTCFullYear();
  const firstWeekStart = keyToDate(
    startOfUtcIsoWeek(new Date(Date.UTC(isoYear, 0, 4)))
  );
  const weekNumber =
    Math.floor((weekStart.getTime() - firstWeekStart.getTime()) / MS_PER_WEEK) + 1;
  return `${isoYear}-${String(weekNumber).padStart(2, "0")}`;
}

/**
 * Start of the one-hour send window: 17:00 local on the last day of the local week, or
 * 2 h before the streak ends if that is earlier. The app's streak (get_user_streaks) counts
 * date_trunc('week') weeks in the database time zone (UTC), so west of UTC the streak the
 * user sees ends at Monday 00:00 UTC, before local midnight (16:00 PST, 14:00 HST).
 */
function sendHourStart(weekStart: string, endsAt: string, timezone: string): number {
  const lastDay = shiftDateKey(weekStart, 6);
  const localEvening = fromZonedTime(`${lastDay}T${SEND_LOCAL_HOUR}`, timezone).getTime();
  const utcWeekEnd = keyToDate(shiftDateKey(
    startOfUtcIsoWeek(fromZonedTime(`${lastDay}T00:00:00`, timezone)), 7,
  )).getTime();
  const streakEnd = Math.min(new Date(endsAt).getTime(), utcWeekEnd);
  return Math.min(localEvening, streakEnd - SEND_HOURS_BEFORE_END * MS_PER_HOUR);
}

function parseTestUserAllowlist(): Set<string> {
  const raw = process.env.STREAK_REMINDER_TEST_USER_IDS ?? "";
  return new Set(
    raw
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
  );
}

async function _GET(request: Request): Promise<Response> {
  const startedAt = Date.now();

  try {
    if (!validateCronRequest(request)) {
      return createErrorResponse("Unauthorized", "Invalid cron authentication", 401);
    }

    const supabase = createSupabaseServiceRoleClient();
    const now = new Date();
    const thisWeekStart = startOfUtcIsoWeek(now);
    const periodKey = isoWeekKey(thisWeekStart);
    const allowlist = parseTestUserAllowlist();
    const summary: RunSummary = {
      periodKey,
      candidates: 0,
      sent: 0,
      testAllowlistActive: allowlist.size > 0,
      skipped: {
        remindersDisabled: 0,
        outsideSendHour: 0,
        alreadyLogged: 0,
        alreadyLoggedThisWeek: 0,
        streakTooShort: 0,
        notInTestAllowlist: 0,
        sendFailed: 0,
        logFailed: 0,
      },
      errors: 0,
      durationMs: 0,
    };

    const profiles = await readAllPages(async (offset, limit) => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, notif_reminders, timezone, home_beach:beaches!profiles_home_beach_id_fkey(timezone)")
        .order("id")
        .range(offset, offset + limit - 1);
      if (error) throw new Error(`Failed to query profiles: ${error.message}`);
      return data ?? [];
    });

    // The streak the app shows ends at next UTC Monday 00:00. East of UTC its last moment is
    // on the user's next local date, so the push says "tomorrow" there.
    const lastStreakMoment = new Date(keyToDate(shiftDateKey(thisWeekStart, 7)).getTime() - 1);
    const timezoneByUser = new Map<string, string>();
    const users: string[] = [];
    for (const profile of profiles) {
      if (!profile.id) continue;
      if (profile.notif_reminders === false) {
        summary.skipped.remindersDisabled++;
        continue;
      }
      if (allowlist.size > 0 && !allowlist.has(profile.id)) {
        summary.skipped.notInTestAllowlist++;
        continue;
      }
      const timezone = resolveBeachTimezone(
        normalizeIanaTimezone(profile.timezone) ?? normalizeIanaTimezone(profile.home_beach?.timezone),
      );
      // The local week only picks the send hour. That hour is always on both UTC Sunday and
      // local Sunday, so the streak and the period below use the UTC week.
      const localWeekStart = startOfUtcIsoWeek(keyToDate(getLocalDateString(now, timezone)));
      const localWeekEnd = fromZonedTime(`${shiftDateKey(localWeekStart, 7)}T00:00:00`, timezone).toISOString();
      // Read the user only in their send hour, so the hourly runs send once per week.
      const sendFrom = sendHourStart(localWeekStart, localWeekEnd, timezone);
      if (now.getTime() < sendFrom || now.getTime() >= sendFrom + MS_PER_HOUR) {
        summary.skipped.outsideSendHour++;
        continue;
      }
      users.push(profile.id);
      timezoneByUser.set(profile.id, timezone);
    }

    if (users.length === 0) {
      summary.durationMs = Date.now() - startedAt;
      return createSuccessResponse(await recordWeeklyStreakOutcome({ candidates: 0, sent: 0, skipped: summary.skipped, summary }));
    }

    const alreadyLogged = new Set<string>();
    // Keep UUID filters below URL limits as the profile population grows.
    for (const userIds of chunk(users, 200)) {
      const rows = await readAllPages(async (offset, limit) => {
        const { data, error } = await supabase.from("streak_reminder_log")
          .select("user_id")
          .eq("reminder_type", REMINDER_TYPE)
          .eq("period_key", periodKey)
          .in("user_id", userIds)
          .order("user_id")
          .range(offset, offset + limit - 1);
        if (error) throw new Error(`Failed to query streak_reminder_log: ${error.message}`);
        return data ?? [];
      });
      for (const row of rows) alreadyLogged.add(row.user_id);
    }
    const pendingUsers = users.filter((userId) => {
      if (!alreadyLogged.has(userId)) return true;
      summary.skipped.alreadyLogged++;
      return false;
    });

    // Mirrors get_user_streaks: date_trunc('week', arrival_time) in the database time zone (UTC).
    const weeksByUser = new Map<string, Set<string>>();
    async function loadSessionWeeks(userIds: string[], fromWeek: string, toWeek: string): Promise<void> {
      const sessions = await readAllPages(async (offset, limit) => {
        const { data, error } = await supabase.from("sessions")
          .select("user_id, arrival_time")
          .in("user_id", userIds)
          .is("deleted_at", null)
          .or(SURF_SESSION_SOURCE_FILTER)
          .gte("arrival_time", keyToDate(fromWeek).toISOString())
          .lt("arrival_time", keyToDate(toWeek).toISOString())
          .order("id")
          .range(offset, offset + limit - 1);
        if (error) throw new Error(`Failed to query sessions: ${error.message}`);
        return data ?? [];
      });
      for (const row of sessions) {
        const weeks = weeksByUser.get(row.user_id) ?? new Set<string>();
        weeks.add(startOfUtcIsoWeek(new Date(row.arrival_time)));
        weeksByUser.set(row.user_id, weeks);
      }
    }

    const lookbackWeekStart = shiftDateKey(thisWeekStart, -LOOKBACK_WEEKS * 7);
    for (const userIds of chunk(pendingUsers, 200)) {
      await loadSessionWeeks(userIds, lookbackWeekStart, shiftDateKey(thisWeekStart, 7));
    }

    const candidates: Candidate[] = [];
    for (const userId of pendingUsers) {
      const weeks = weeksByUser.get(userId) ?? new Set<string>();
      if (weeks.has(thisWeekStart)) {
        summary.skipped.alreadyLoggedThisWeek++;
        continue;
      }

      // With this week empty, the SQL's current streak (last_wk >= this week - 7) is the run
      // that ends last week.
      let streak = 0;
      let weekStart = shiftDateKey(thisWeekStart, -7);
      let loadedWeekStart = lookbackWeekStart;
      let extensionWeeks = LOOKBACK_WEEKS;
      while (weeks.has(weekStart)) {
        streak++;
        weekStart = shiftDateKey(weekStart, -7);
        if (weekStart >= loadedWeekStart) continue;
        // Only boundary streaks need more reads; growing windows avoid per-week round trips.
        extensionWeeks *= 2;
        const nextLoadedWeekStart = shiftDateKey(loadedWeekStart, -extensionWeeks * 7);
        await loadSessionWeeks([userId], nextLoadedWeekStart, loadedWeekStart);
        loadedWeekStart = nextLoadedWeekStart;
      }

      if (streak < MIN_STREAK_WEEKS) {
        summary.skipped.streakTooShort++;
        continue;
      }
      const timezone = timezoneByUser.get(userId);
      const ends = getLocalDateString(lastStreakMoment, timezone) === getLocalDateString(now, timezone)
        ? "today"
        : "tomorrow";
      candidates.push({ userId, streak, periodKey, ends });
    }

    summary.candidates = candidates.length;
    if (allowlist.size > 0) {
      console.log(
        `${CONTEXT_TAG} STREAK_REMINDER_TEST_USER_IDS active; filtered ${summary.skipped.notInTestAllowlist} user(s)`
      );
    }

    for (const candidate of candidates) {
      try {
        const enqueueResult = await enqueueNotification({
          type: NOTIFICATION_TYPE,
          recipientUserId: candidate.userId,
          payload: {
            streak: candidate.streak,
            period_key: candidate.periodKey,
            ends: candidate.ends,
            ...buildNotificationRelevanceMetadata({
              category: "session_growth",
              triggerSource: "weekly_streak_reminder",
              relevanceConfidence: "medium",
              beachConfidence: "low",
            }),
          },
          dedupeKey: `${REMINDER_TYPE}:${candidate.userId}:${candidate.periodKey}`,
        });

        if (!enqueueResult.enqueued && enqueueResult.reason !== "duplicate") {
          console.error(
            `${CONTEXT_TAG} Enqueue failed for ${candidate.userId}:`,
            enqueueResult
          );
          summary.skipped.sendFailed++;
          summary.errors++;
          continue;
        }

        const { error: insertError } = await supabase.from("streak_reminder_log")
          .insert({
            user_id: candidate.userId,
            reminder_type: REMINDER_TYPE,
            period_key: candidate.periodKey,
          });

        if (insertError) {
          console.error(
            `${CONTEXT_TAG} log insert failed for ${candidate.userId}:`,
            insertError
          );
          summary.skipped.logFailed++;
        }

        summary.sent++;
      } catch (candidateError) {
        console.error(`${CONTEXT_TAG} Error processing ${candidate.userId}:`, candidateError);
        summary.skipped.sendFailed++;
        summary.errors++;
      }
    }

    summary.durationMs = Date.now() - startedAt;
    return createSuccessResponse(await recordWeeklyStreakOutcome({
      candidates: candidates.length,
      sent: summary.sent,
      skipped: summary.skipped,
      summary,
    }));
  } catch (error) {
    return handleApiError(error);
  }
}

const handleGet = withObservedCron(
  "/api/cron/weekly-streak-reminder",
  _GET,
  SENTRY_MONITOR
);

export const GET = withErrorNoStore(handleGet, "/api/cron/weekly-streak-reminder");
