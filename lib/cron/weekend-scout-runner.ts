import type { EnqueueArgs, EnqueueResult } from '@/lib/notifications/types';
import {
  createErrorResponse,
  createSuccessResponse,
  handleApiError,
  validateCronRequest,
} from '@/lib/middleware/api-wrappers';
import { enqueueNotification } from '@/lib/notifications/enqueue';
import { weekendWindowVariant } from '@/lib/notifications/registry';
import { formatWindowLabel } from '@/lib/notifications/copy/daily-call-copy';
import { createSupabaseServiceRoleClient } from '@/lib/supabase/server';
import {
  createOrGetWeekendScoutSnapshot,
  type CreateWeekendScoutSnapshotResult,
} from '@/lib/services/discovery/weekend-scout-snapshots';
import {
  fetchWeekendScoutHomeBeach,
  getWeekendScoutDates,
  resolveWeekendScoutOrigin,
  type WeekendScoutBuildOptions,
  type WeekendScoutLocation,
} from '@/lib/services/discovery/weekend-scout';
import { selectBeach } from '@/lib/recommendations/selection';
import { withCronOutcome, type CronOutcomeOptions } from '@/lib/cron/outcome';
import { getLocalHour } from '@/lib/utils/timezone-utils';
import { isWeekendWindowBodyV2Enabled } from '@/lib/flags/weekend-window';
import { createDailyCallBodyV2Deps, dailyCallSlotDate, withinReadBudget } from '@/lib/cron/daily-call-runner';
import {
  writeWeekendWindowBody,
  type WeekendWindowBodyRequest,
  type WeekendWindowBodyResult,
} from '@/lib/cron/weekend-window-body';
import type { Beach } from '@/types/database';

export interface WeekendScoutCronProfile {
  id: string;
  notifPushEnabled: boolean | null;
  /** profiles.notif_forecast_alerts: the toggle the registry gates weekend_window on. */
  notifForecastAlerts: boolean | null;
  location: WeekendScoutLocation | null;
  homeBeachId: string | null;
  /** profiles.timezone; the slot date reads it as the Daily Call does. */
  timezone?: string | null;
}

export interface WeekendScoutCronDependencies {
  now: Date;
  validateRequest: (request: Request) => boolean;
  loadProfiles: () => Promise<WeekendScoutCronProfile[]>;
  fetchHomeBeach: (beachId: string) => ReturnType<typeof fetchWeekendScoutHomeBeach>;
  createSnapshot: (
    userId: string,
    weekendStart: string,
    options: WeekendScoutBuildOptions,
  ) => Promise<CreateWeekendScoutSnapshotResult>;
  enqueue: (args: EnqueueArgs) => Promise<EnqueueResult>;
  /** WEEKEND_WINDOW_BODY_V2_ENABLED; read once per run. */
  isBodyV2Enabled?: () => boolean;
  /** The lead beach row and the surfer's experience level, for the v2 body; v2 only. */
  loadBodyV2Context?: (userId: string, beachId: string) => Promise<{ beach: Beach; experienceLevel: string | null } | null>;
  /** The v2 title and body for the lead window; v2 only. */
  writeBodyV2?: (
    request: WeekendWindowBodyRequest,
    summary: { skippedCounts: Record<string, number> },
  ) => Promise<WeekendWindowBodyResult>;
}

/**
 * After this many ms from the run's start the v2 reads stop and pushes send today's copy, so the
 * serial per-surfer reads leave room in the route's 300 s; the Daily Call's start budget, by the same idea.
 */
export const WEEKEND_BODY_V2_BUDGET_MS = 240_000;

interface WeekendScoutRunSummary {
  skipped: boolean;
  reason?: string;
  evaluated: number;
  candidates: number;
  homeBeachOrigin: number;
  sent: number;
  duplicates: number;
  testAllowlistActive: boolean;
  skippedCounts: {
    disabledPrefs: number;
    notInAllowlist: number;
    missingLocation: number;
    staleLocation: number;
    candidateLimitReached: number;
    notLocalFridayNoon: number;
    noCandidates: number;
    noQualifyingWindows: number;
    enqueueFailed: number;
    // v2 flag on only: why a push sent today's copy, and the reads that cost one sentence.
    bodyV2_deadline: number;
    bodyV2_no_context: number;
    bodyV2_no_rows: number;
    bodyV2_source_mismatch: number;
    bodyV2_no_body: number;
    bodyV2_error: number;
    hazard_load_failed: number;
    board_load_failed: number;
    tide_turns_load_failed: number;
    tide_copy_missing: number;
  };
  errors: number;
  durationMs: number;
  /** v2 flag on only: pushes that sent today's weekend copy because the v2 writer could not write one. */
  bodyV2Fallback?: number;
}

function defaultSkippedCounts(): WeekendScoutRunSummary['skippedCounts'] {
  return {
    disabledPrefs: 0,
    notInAllowlist: 0,
    missingLocation: 0,
    staleLocation: 0,
    candidateLimitReached: 0,
    notLocalFridayNoon: 0,
    noCandidates: 0,
    noQualifyingWindows: 0,
    enqueueFailed: 0,
    bodyV2_deadline: 0,
    bodyV2_no_context: 0,
    bodyV2_no_rows: 0,
    bodyV2_source_mismatch: 0,
    bodyV2_no_body: 0,
    bodyV2_error: 0,
    hazard_load_failed: 0,
    board_load_failed: 0,
    tide_turns_load_failed: 0,
    tide_copy_missing: 0,
  };
}

type HomeBeach = Awaited<ReturnType<typeof fetchWeekendScoutHomeBeach>>;

/** The home beach embedded in the profiles read; deleted or private beaches give no origin. */
export function homeBeachFromProfileRow(row: { home_beach?: unknown }): HomeBeach {
  const raw = Array.isArray(row.home_beach) ? row.home_beach[0] : row.home_beach;
  if (!raw || typeof raw !== 'object') return null;
  const beach = raw as { id: string; name: string; lat: unknown; lon: unknown; timezone: string | null; deleted_at: string | null; is_private: boolean | null };
  if (beach.deleted_at !== null || beach.is_private === true) return null;
  return { id: beach.id, name: beach.name, lat: beach.lat, lon: beach.lon, timezone: beach.timezone } as HomeBeach;
}

function defaultDependencies(now: Date): WeekendScoutCronDependencies {
  const supabase = createSupabaseServiceRoleClient();
  // Filled by loadProfiles so the hourly run makes no per-user beach query.
  const homeBeaches = new Map<string, HomeBeach>();
  return {
    now,
    validateRequest: validateCronRequest,
    loadProfiles: async () => {
      const { data, error } = await (supabase as any)
        .from('profiles')
        .select(`
          id,
          notif_push_enabled,
          notif_forecast_alerts,
          timezone,
          home_beach_id,
          home_beach:beaches!profiles_home_beach_id_fkey(id, name, lat, lon, timezone, deleted_at, is_private),
          user_location_snapshots(lat, lon, timezone, captured_at)
        `)
        .is('deleted_at', null);
      if (error) throw new Error(`Failed to load Weekend Scout users: ${error.message}`);
      return (data ?? []).map((row: any): WeekendScoutCronProfile => {
        const joined = Array.isArray(row.user_location_snapshots)
          ? row.user_location_snapshots[0]
          : row.user_location_snapshots;
        if (row.home_beach_id) homeBeaches.set(row.home_beach_id, homeBeachFromProfileRow(row));
        return {
          id: row.id,
          notifPushEnabled: row.notif_push_enabled,
          notifForecastAlerts: row.notif_forecast_alerts,
          homeBeachId: row.home_beach_id,
          timezone: row.timezone ?? null,
          location: joined ? {
            lat: joined.lat,
            lon: joined.lon,
            timezone: joined.timezone,
            capturedAt: joined.captured_at,
          } : null,
        };
      });
    },
    fetchHomeBeach: async (beachId) => (
      homeBeaches.has(beachId) ? homeBeaches.get(beachId) ?? null : fetchWeekendScoutHomeBeach(beachId, supabase)
    ),
    createSnapshot: (userId, weekendStart, options) => (
      createOrGetWeekendScoutSnapshot(userId, weekendStart, undefined, options)
    ),
    enqueue: (args) => enqueueNotification(args, supabase),
    isBodyV2Enabled: isWeekendWindowBodyV2Enabled,
    loadBodyV2Context: async (userId, beachId) => {
      const [beach, profile] = await withinReadBudget(Promise.all([
        (supabase as any).from('beaches').select('*').eq('id', beachId).maybeSingle(),
        (supabase as any).from('profiles').select('experience_level').eq('id', userId).maybeSingle(),
      ]));
      if (beach.error) throw new Error(`Failed to load the weekend lead beach: ${beach.error.message}`);
      if (profile.error) throw new Error(`Failed to load the weekend profile: ${profile.error.message}`);
      if (!beach.data) return null;
      return { beach: beach.data as Beach, experienceLevel: profile.data?.experience_level ?? null };
    },
    writeBodyV2: (() => {
      // One set of reads per run, as the Daily Call keeps them.
      let bodyDeps: ReturnType<typeof createDailyCallBodyV2Deps> | null = null;
      return (request, summary) => {
        bodyDeps ??= createDailyCallBodyV2Deps(supabase);
        return writeWeekendWindowBody(request, bodyDeps, summary);
      };
    })(),
  };
}

function parseAllowlist(): Set<string> {
  return new Set(
    (process.env.WEEKEND_WINDOW_TEST_USER_IDS ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  );
}

function partOfDay(hour: number): 'morning' | 'afternoon' | 'evening' {
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

export function isLocalFridayNoon(now: Date, timezone: string): boolean {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      hour: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(now);
    const weekday = parts.find((part) => part.type === 'weekday')?.value;
    const hour = Number(parts.find((part) => part.type === 'hour')?.value);
    return weekday === 'Fri' && hour === 12;
  } catch {
    return false;
  }
}

function increment(
  summary: WeekendScoutRunSummary,
  key: keyof WeekendScoutRunSummary['skippedCounts'],
): void {
  summary.skippedCounts[key] += 1;
}

function skipKey(
  status: Exclude<CreateWeekendScoutSnapshotResult, { status: 'ready' }>['status'],
): keyof WeekendScoutRunSummary['skippedCounts'] {
  const keys = {
    missing_location: 'missingLocation',
    stale_location: 'staleLocation',
    candidate_limit_reached: 'candidateLimitReached',
    no_candidates: 'noCandidates',
    no_qualifying_windows: 'noQualifyingWindows',
  } as const;
  return keys[status];
}

/** The Daily Call's slot date for this surfer, so the two pushes meet in one slot on the same local day. */
async function slotDate(
  deps: WeekendScoutCronDependencies,
  profile: WeekendScoutCronProfile,
  loadHomeBeach: () => Promise<HomeBeach>,
): Promise<string> {
  const home = await loadHomeBeach();
  const coordinate = (value: unknown): number | null => {
    const parsed = Number(value);
    return value === null || value === undefined || !Number.isFinite(parsed) ? null : parsed;
  };
  return dailyCallSlotDate(deps.now, {
    location: profile.location ? {
      lat: profile.location.lat,
      lon: profile.location.lon,
      captured_at: profile.location.capturedAt,
      timezone: profile.location.timezone,
    } : null,
    timezone: profile.timezone ?? null,
    homeBeach: home ? { lat: coordinate(home.lat), lon: coordinate(home.lon), timezone: home.timezone } : null,
  });
}

/** The v2 copy, or null for today's copy; a failed read or writer costs only the v2 body, never the push. */
async function weekendBodyV2(args: {
  deps: WeekendScoutCronDependencies;
  summary: WeekendScoutRunSummary;
  userId: string;
  beachId: string;
  request: Omit<WeekendWindowBodyRequest, 'beach' | 'profile'>;
}): Promise<{ title: string; body: string } | null> {
  const { deps, summary } = args;
  if (!deps.loadBodyV2Context || !deps.writeBodyV2) return null;
  try {
    const context = await deps.loadBodyV2Context(args.userId, args.beachId);
    if (!context) {
      increment(summary, 'bodyV2_no_context');
      return null;
    }
    const result = await deps.writeBodyV2({
      ...args.request,
      beach: context.beach,
      profile: { id: args.userId, experienceLevel: context.experienceLevel },
    }, summary);
    if (result.status === 'written') return result.copy;
    increment(summary, `bodyV2_${result.status}`);
    return null;
  } catch (error) {
    console.warn(`[weekend-scout] v2 body failed for ${args.userId}:`, error);
    increment(summary, 'bodyV2_error');
    return null;
  }
}

export async function runWeekendScoutCron(
  request: Request,
  dependencies?: WeekendScoutCronDependencies,
  outcome?: CronOutcomeOptions<WeekendScoutRunSummary>,
): Promise<Response> {
  const startedAt = Date.now();
  const deps = dependencies ?? defaultDependencies(new Date());
  if (!deps.validateRequest(request)) {
    return createErrorResponse('Unauthorized', 'Invalid cron authentication', 401);
  }

  const summary: WeekendScoutRunSummary = {
    skipped: false,
    evaluated: 0,
    candidates: 0,
    homeBeachOrigin: 0,
    sent: 0,
    duplicates: 0,
    testAllowlistActive: false,
    skippedCounts: defaultSkippedCounts(),
    errors: 0,
    durationMs: 0,
  };

  const respond = async (value: WeekendScoutRunSummary): Promise<Response> =>
    createSuccessResponse(
      outcome ? await withCronOutcome(outcome, async () => value) : value,
    );

  if (process.env.WEEKEND_WINDOW_ENABLED !== 'true') {
    summary.skipped = true;
    summary.reason = 'disabled';
    summary.durationMs = Date.now() - startedAt;
    return respond(summary);
  }

  // Read once: off sends today's body. The alert_date (the one-surf-push-a-day slot) goes out either way.
  const bodyV2On = deps.isBodyV2Enabled?.() === true;
  if (bodyV2On) summary.bodyV2Fallback = 0;

  try {
    const allowlist = parseAllowlist();
    summary.testAllowlistActive = allowlist.size > 0;
    const profiles = await deps.loadProfiles();

    for (const profile of profiles) {
      summary.evaluated += 1;
      if (profile.notifPushEnabled === false || profile.notifForecastAlerts === false) {
        increment(summary, 'disabledPrefs');
        continue;
      }
      if (allowlist.size > 0 && !allowlist.has(profile.id)) {
        increment(summary, 'notInAllowlist');
        continue;
      }
      // One home beach read per surfer: the origin and the slot date share it.
      let homeBeachRead: Promise<HomeBeach> | undefined;
      const loadHomeBeach = (): Promise<HomeBeach> => {
        homeBeachRead ??= profile.homeBeachId ? deps.fetchHomeBeach(profile.homeBeachId) : Promise.resolve(null);
        return homeBeachRead;
      };
      try {
        const resolved = await resolveWeekendScoutOrigin(profile.location, deps.now, loadHomeBeach);
        if (resolved.status !== 'ready') {
          increment(summary, skipKey(resolved.status));
          continue;
        }
        const { origin } = resolved;
        if (!isLocalFridayNoon(deps.now, origin.timezone)) {
          increment(summary, 'notLocalFridayNoon');
          continue;
        }

        summary.candidates += 1;
        if (origin.source.kind === 'home_beach') summary.homeBeachOrigin += 1;
        const weekendStart = getWeekendScoutDates(deps.now, origin.timezone).start;
        const created = await deps.createSnapshot(profile.id, weekendStart, { now: deps.now, origin });
        if (created.status !== 'ready') {
          increment(summary, skipKey(created.status));
          continue;
        }

        const safeLeadBeach = created.leadBeachId
          ? await selectBeach({
              id: created.leadBeachId,
              name: created.leadBeachName,
            })
          : null;
        if (!safeLeadBeach) {
          summary.skippedCounts.noCandidates += 1;
          continue;
        }
        const leadResult = created.snapshot.results.find(
          (result) => result.beachId === created.leadBeachId,
        );
        if (!leadResult) {
          summary.skippedCounts.noCandidates += 1;
          continue;
        }
        const { bestWindow } = leadResult;
        const { leadWindowTimezone } = created;
        const [start, end] = bestWindow.displayWindowStart && bestWindow.displayWindowEnd
          ? [bestWindow.displayWindowStart, bestWindow.displayWindowEnd]
          : [bestWindow.start, bestWindow.end];

        const pastDeadline = bodyV2On && Date.now() - startedAt >= WEEKEND_BODY_V2_BUDGET_MS;
        if (pastDeadline) increment(summary, 'bodyV2_deadline');
        const v2 = bodyV2On && leadWindowTimezone && !pastDeadline
          ? await weekendBodyV2({
              deps,
              summary,
              userId: profile.id,
              beachId: created.leadBeachId,
              request: {
                window: { start, end },
                peakTime: bestWindow.peakTime,
                shown: { waveHeight: bestWindow.waveHeight, period: bestWindow.period, windSpeed: bestWindow.windSpeed },
                timezone: leadWindowTimezone,
                qualifyingCount: created.snapshot.qualifyingCount,
                now: deps.now,
              },
            })
          : null;
        if (bodyV2On && !v2) summary.bodyV2Fallback = (summary.bodyV2Fallback ?? 0) + 1;

        let enqueueResult: EnqueueResult;
        try {
          enqueueResult = await deps.enqueue({
            type: 'weekend_window',
            recipientUserId: profile.id,
            dedupeKey: `weekend_window:${profile.id}:${created.snapshot.weekendStart}`,
            payload: {
              snapshot_id: created.snapshot.snapshotId,
              weekend_start: created.snapshot.weekendStart,
              weekend_end: created.snapshot.weekendEnd,
              qualifying_count: created.snapshot.qualifyingCount,
              beach_id: created.leadBeachId,
              lead_beach_id: created.leadBeachId,
              lead_beach_name: safeLeadBeach.name,
              lead_window_local: created.leadWindowLocal,
              lead_wave_height: bestWindow.waveHeight,
              lead_period: bestWindow.period,
              lead_wind_speed: bestWindow.windSpeed,
              lead_wind_direction: bestWindow.windDirection,
              variant_index: weekendWindowVariant(profile.id, created.snapshot.weekendStart),
              ...(leadWindowTimezone ? {
                lead_window_time: formatWindowLabel(start, end, leadWindowTimezone, { forBody: true }),
                lead_window_part_of_day: partOfDay(getLocalHour(new Date(start), leadWindowTimezone)),
              } : {}),
              forecast_at: bestWindow.start,
              policy_context: {
                kind: 'positive_session_recommendation',
                beach_id: created.leadBeachId,
                starts_at: bestWindow.start,
                ends_at: bestWindow.end,
              },
              // The slot date is the send's local date where the surfer is, the Daily Call's alert_date.
              alert_date: await slotDate(deps, profile, loadHomeBeach),
              ...(v2 ? { title: v2.title, body: v2.body, body_version: 'v2' as const } : {}),
            },
          });
        } catch (error) {
          console.error(`[weekend-scout] Enqueue failed for ${profile.id}:`, error);
          increment(summary, 'enqueueFailed');
          summary.errors += 1;
          continue;
        }
        if (enqueueResult.enqueued) {
          summary.sent += 1;
        } else if (enqueueResult.reason === 'duplicate') {
          summary.duplicates += 1;
        } else {
          increment(summary, 'enqueueFailed');
          summary.errors += 1;
        }
      } catch (error) {
        console.error(`[weekend-scout] Error processing ${profile.id}:`, error);
        summary.errors += 1;
      }
    }

    summary.durationMs = Date.now() - startedAt;
    return respond(summary);
  } catch (error) {
    return handleApiError(error);
  }
}
