import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  createSuccessResponse,
  createValidationError,
  withAuth,
  withRateLimit,
  type AuthenticatedContext,
} from '@/lib/middleware/api-wrappers';
import { generateWeekScoutForecast } from '@/lib/services/discovery/week-scout';
import { reuseWeekScoutAnswer, type AnswerReuse } from '@/lib/services/discovery/week-scout-answer-reuse';
import { parseSessionTime } from '@/lib/scoring/session-time-preference';
import {
  buildDriveRangeCandidatePool,
  buildWeekendScoutCandidatePool,
} from '@/lib/services/discovery/weekend-scout-candidate-pool';
import {
  getWeekScoutLocation,
  INTERACTIVE_LOCATION_MAX_AGE_MS,
  resolveWeekScoutScopeAnchor,
} from '@/lib/services/discovery/week-scout-scope';
import { calculateDistanceInMiles } from '@/lib/utils/distance-utils';
import { retryAfterSeconds } from '@/lib/utils/retry-after';
import { driveRadiusMiles, MAX_DRIVE_RADIUS_MILES } from '@/lib/profile/drive-range';
import {
  isWeekScoutSwellsEnabled,
  isWeekScoutSwellsUserAllowed,
} from '@/lib/flags/week-scout-swells';
import { createSupabaseServiceRoleClient } from '@/lib/supabase/server';
import { bindStory, isWeekScoutStoryEnabled, prepareStory } from '@/lib/services/discovery/week-scout-story-serve';
import { isWeekScoutStoryUserAllowed } from '@/lib/flags/week-scout-story';
import {
  FARTHER_OUT_MAX_MILES,
  isWeekScoutFartherOutEnabled,
  loadFartherOutPool,
  rankFartherOut,
  settleFartherOut,
  withinFartherOutBudget,
  type FartherOutCandidate,
} from '@/lib/services/discovery/week-scout-farther-out';
import {
  formatServerTiming,
  recordStage,
  runWithStageTimings,
  startInstanceProbe,
  timeStage,
  timeStageSync,
} from '@/lib/observability/request-timing';

export const dynamic = 'force-dynamic';

/**
 * Request-size and timeout budget.
 *
 * Measured 2026-07-29 against production data, after the Week Scout hot-path
 * fix removed the per-candidate Intl.DateTimeFormat cost:
 *
 *   candidates |  1     8      20     40
 *   before     |  633ms 2002ms 4295ms 8214ms   (~195ms marginal per beach)
 *   after      |  199ms  305ms  532ms  786ms   (~15ms marginal per beach)
 *
 * MAX_CANDIDATE_BEACHES matches WEEK_SCOUT_MAX_CANDIDATES in quiver-native, so
 * a well-behaved client is never rejected. At that ceiling the scoring work is
 * well under a second, which leaves maxDuration as pure headroom for cold
 * starts and slow upstream reads rather than a limit the happy path approaches.
 */
export const maxDuration = 30;

// Leave headroom before both Vercel and the native client's 25 s timeout.
const WEEK_SCOUT_DEADLINE_MS = 20_000;
const MAX_LEGACY_CANDIDATE_BEACHES = 30;
const MAX_RADIUS_MILES = MAX_DRIVE_RADIUS_MILES;
const MAP_PREFILTER_MARGIN_RATIO = 0.006;
const MAP_PREFILTER_MARGIN_MIN_MILES = 0.01;
const LEGACY_LOCATION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const WeekScoutFilterSchema = z.enum(['longboard', 'beginner', 'quiet', 'beach', 'reef', 'nearby']);
const CompleteRadiusScopeSchema = z.object({
  kind: z.literal('complete-radius'),
  filters: z.array(WeekScoutFilterSchema).optional(),
  mapBounds: z.object({
    minLat: z.number().finite().min(-90).max(90),
    maxLat: z.number().finite().min(-90).max(90),
    minLon: z.number().finite().min(-180).max(180),
    maxLon: z.number().finite().min(-180).max(180),
  }).refine((bounds) => bounds.minLat <= bounds.maxLat && bounds.minLon <= bounds.maxLon, 'Invalid map bounds').nullable().optional(),
  /** A searched town or beach that re-centres the drive-range scope instead of the phone. */
  origin: z.object({
    lat: z.number().finite().min(-90).max(90),
    lon: z.number().finite().min(-180).max(180),
  }).nullable().optional(),
});

function isValidLocalDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));

  return (
    parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day
  );
}

function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

const WeekScoutRequestSchema = z.object({
  candidateBeachIds: z
    .array(z.string().uuid())
    .transform((ids) => Array.from(new Set(ids)))
    .refine(
      (ids) => ids.length <= MAX_LEGACY_CANDIDATE_BEACHES,
      `At most ${MAX_LEGACY_CANDIDATE_BEACHES} candidate beaches are allowed`,
    ).optional(),
  candidateScope: z.union([z.literal('complete-radius'), CompleteRadiusScopeSchema]).optional(),
  localTimezone: z.string().min(1).refine(isValidTimezone, 'Invalid IANA timezone'),
  startLocalDate: z.string().refine(isValidLocalDate, 'Invalid local date'),
  dayCount: z.union([z.literal(7), z.literal(10)]),
}).refine((value) => Boolean(value.candidateScope) || Boolean(value.candidateBeachIds?.length), {
  message: 'Candidate IDs or complete-radius scope is required',
});

async function weekScoutHandler(
  request: NextRequest,
  { user, supabase }: AuthenticatedContext,
): Promise<NextResponse> {
  // Rate limiting plus authentication: everything before the handler runs.
  recordStage('auth', performance.now() - requestStartedAt(request));
  // Installed native clients need a stable canonical contract. Keep the flag
  // as an emergency kill switch, but default the endpoint on so an omitted
  // preview/production env value cannot turn every mobile forecast into a 404.
  if (process.env.WEEK_SCOUT_ENDPOINT_ENABLED === 'false') {
    return NextResponse.json(
      { success: false, error: 'Week Scout endpoint is not enabled' },
      { status: 404 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return createValidationError('Invalid JSON body');
  }

  const parsed = WeekScoutRequestSchema.safeParse(body);
  if (!parsed.success) {
    return createValidationError('Invalid Week Scout request', parsed.error.flatten());
  }
  const tags: RequestTags = {
    dayCount: parsed.data.dayCount,
    platform: request.headers.get('x-quiver-platform'),
    update: request.headers.get('x-quiver-update-id')?.slice(0, 64) ?? null,
    user: shortHash(user.id),
    bodyKey: shortHash(`${user.id}|${JSON.stringify({ ...parsed.data, dayCount: undefined })}`),
  };
  requestTags.set(request, tags);
  const completeRadiusScope = parsed.data.candidateScope === 'complete-radius'
    ? { kind: 'complete-radius' as const }
    : parsed.data.candidateScope;

  // The profile and the location snapshot are independent reads; run them together.
  const [profileRead, snapshotRead] = await timeStage('profile', () => Promise.all([
    readWeekScoutProfile(supabase, user.id),
    readLocationSnapshot(supabase, user.id),
  ]));
  const { profile, error: profileError } = profileRead;
  tags.profileKey = profileError === null ? shortHash(`${user.id}|${JSON.stringify(profile ?? null)}`) : null;
  tags.locKey = weekScoutLocationKey(user.id, snapshotRead);
  // The story input depends on neither the pool nor the ranking; only binding
  // needs the live forecast, so it loads from here on. Never rejects.
  const storyEnabled = isWeekScoutStoryEnabled() && isWeekScoutStoryUserAllowed(user.id);
  const pendingStory = storyEnabled
    ? timeStage('story-load', () => prepareStory({
      client: createSupabaseServiceRoleClient(),
      homeBeachId: profileError === null ? profile?.home_beach_id ?? null : null,
      startLocalDate: parsed.data.startLocalDate,
      now: new Date(),
    })).catch(() => null)
    : null;
  const poolStartedAt = performance.now();
  // Without a profile the legacy ranking stands: no session-time narrowing and
  // distance friction from 10 miles.
  const surferDriveRadiusMiles = profileError === null
    ? driveRadiusMiles(profile?.max_drive_minutes)
    : undefined;

  const userLocation = getWeekScoutLocation(snapshotRead, Date.now(),
    completeRadiusScope?.kind === 'complete-radius'
      ? INTERACTIVE_LOCATION_MAX_AGE_MS
      : LEGACY_LOCATION_MAX_AGE_MS);

  let candidateBeachIds = parsed.data.candidateBeachIds ?? [];
  let scopeRadiusMiles: number | null = null;
  let scopeCandidateCounts: { enumerated: number; hydrated: number; filteredOut: number; capped?: number } | null = null;
  let scopeAnchor: 'origin' | 'location' | 'home' | null = null;
  let scopeCoveredMiles: number | null = null;
  let scopeWidenedFromMiles: number | null = null;
  let scopeNearestBeach: { id: string; name: string; slug: string; lat: number; lon: number; distanceMiles: number } | null = null;
  let rankingLocation = userLocation;
  let candidateBeaches: Array<{ beachId: string; beachName: string; beachSlugOrRef: string; distanceMiles: number | null; timezone: string | null; lat: number; lon: number }> | undefined;
  // Opt-in so installed clients that never ask pay nothing and see no change.
  const wantsFartherOut = new URL(request.url).searchParams.get('fartherOut') === '1' && isWeekScoutFartherOutEnabled();
  let fartherOut: { anchor: { lat: number; lon: number }; innerRadiusMiles: number; pool: Promise<FartherOutCandidate[]> } | null = null;
  if (completeRadiusScope?.kind === 'complete-radius' && !completeRadiusScope.mapBounds) {
    if (profileError !== null) throw new Error(`Failed to load Week Scout profile: ${profileError}`);
    const homeBeachId = profile?.home_beach_id ?? null;
    // A searched origin when the surfer picked one; otherwise where the phone is
    // when it synced in the last 15 minutes, else the home break, the same
    // anchor Home seeds from while it locates.
    const resolvedAnchor = await resolveWeekScoutScopeAnchor(supabase, completeRadiusScope.origin ?? null, userLocation, homeBeachId);
    if (!resolvedAnchor) return createValidationError('A current location or map scope is required for complete-radius Week Scout');
    const { anchor } = resolvedAnchor;
    scopeAnchor = resolvedAnchor.source;
    rankingLocation = anchor;
    scopeRadiusMiles = Math.min(Math.max(0.5, driveRadiusMiles(profile?.max_drive_minutes)), MAX_RADIUS_MILES);
    if (wantsFartherOut && scopeRadiusMiles < FARTHER_OUT_MAX_MILES) {
      const pending = loadFartherOutPool(user.id, {
        anchor,
        homeBeachId,
        innerRadiusMiles: scopeRadiusMiles,
        experienceLevel: profile?.experience_level ?? null,
        filters: completeRadiusScope.filters,
      });
      // Settled later; the handler keeps a failed read from becoming an unhandled rejection meanwhile.
      pending.catch(() => undefined);
      fartherOut = { anchor, innerRadiusMiles: scopeRadiusMiles, pool: pending };
    }
    const pool = await buildDriveRangeCandidatePool(user.id, {
      anchor,
      homeBeachId,
      maxDriveMinutes: profile?.max_drive_minutes ?? null,
      experienceLevel: profile?.experience_level ?? null,
      filters: completeRadiusScope.filters,
    });
    candidateBeachIds = pool.candidates.map((candidate) => candidate.beach.id);
    if (pool.widenedFromMiles !== undefined) {
      scopeWidenedFromMiles = pool.widenedFromMiles;
      scopeRadiusMiles = MAX_RADIUS_MILES;
      // A widened scope already reaches past the outer ring.
      fartherOut = null;
    }
    scopeNearestBeach = pool.nearestBeach ?? null;
    scopeCandidateCounts = {
      enumerated: pool.enumeratedCount,
      hydrated: pool.enumeratedCount,
      filteredOut: pool.filteredOutCount,
      capped: pool.cappedCount,
    };
    // Past the nearby cap the scout covers less than the whole range;
    // report the distance it actually reached so "within N miles" stays true.
    scopeCoveredMiles = typeof pool.farthestNearbyMiles === 'number' && Number.isFinite(pool.farthestNearbyMiles)
      ? Math.min(scopeRadiusMiles, pool.farthestNearbyMiles)
      : scopeRadiusMiles;
    candidateBeaches = pool.candidates.map((candidate) => ({
      beachId: candidate.beach.id,
      beachName: candidate.beach.name,
      beachSlugOrRef: candidate.beach.slug ?? candidate.beach.id,
      distanceMiles: candidate.distanceMiles,
      timezone: candidate.beach.timezone ?? null,
      lat: candidate.beach.lat,
      lon: candidate.beach.lon,
    }));
  } else if (completeRadiusScope?.kind === 'complete-radius') {
    const mapBounds = completeRadiusScope.mapBounds!;
    if (!userLocation && completeRadiusScope.filters?.includes('nearby')) {
      return createValidationError('A current location is required for the nearby filter');
    }
    const candidateOrigin = {
      lat: (mapBounds.minLat + mapBounds.maxLat) / 2,
      lon: (mapBounds.minLon + mapBounds.maxLon) / 2,
    };
    const radiusMiles = Math.max(
      calculateDistanceInMiles(candidateOrigin, { lat: mapBounds.minLat, lon: mapBounds.minLon }),
      calculateDistanceInMiles(candidateOrigin, { lat: mapBounds.minLat, lon: mapBounds.maxLon }),
      calculateDistanceInMiles(candidateOrigin, { lat: mapBounds.maxLat, lon: mapBounds.minLon }),
      calculateDistanceInMiles(candidateOrigin, { lat: mapBounds.maxLat, lon: mapBounds.maxLon }),
    );
    const mapPrefilterMargin = radiusMiles * MAP_PREFILTER_MARGIN_RATIO + MAP_PREFILTER_MARGIN_MIN_MILES;
    if (radiusMiles + mapPrefilterMargin > MAX_RADIUS_MILES) {
      return createValidationError('Map scope exceeds the supported 100-mile extent');
    }
    const boundedRadiusMiles = Math.min(radiusMiles, MAX_RADIUS_MILES);
    scopeRadiusMiles = boundedRadiusMiles;
    const pool = await buildWeekendScoutCandidatePool(user.id, {
      userLocation: candidateOrigin,
      // The RPC uses a different geodesic implementation than the client
      // corner calculation. Expand only the prefilter; map bounds remain the
      // exact final inclusion check in the candidate pool.
      radiusMiles: boundedRadiusMiles + mapPrefilterMargin,
      requirePagedCoverage: true,
      filters: completeRadiusScope.filters,
      mapBounds,
      nearbyLocation: userLocation ?? null,
    });
    if (pool.incomplete) {
      return NextResponse.json({ success: false, error: 'Week Scout candidate coverage is incomplete' }, { status: 503 });
    }
    candidateBeachIds = pool.candidates.map((candidate) => candidate.beach.id);
    scopeCandidateCounts = {
      enumerated: pool.enumeratedCount ?? 0,
      hydrated: pool.hydratedCount ?? 0,
      filteredOut: pool.filteredOutCount ?? 0,
    };
    candidateBeaches = pool.candidates.map((candidate) => ({
      beachId: candidate.beach.id,
      beachName: candidate.beach.name,
      beachSlugOrRef: candidate.beach.slug ?? candidate.beach.id,
      // Map-centered enumeration is not a user travel distance.
      distanceMiles: userLocation
        ? calculateDistanceInMiles(userLocation, { lat: candidate.beach.lat, lon: candidate.beach.lon })
        : null,
      timezone: candidate.beach.timezone ?? null,
      lat: candidate.beach.lat,
      lon: candidate.beach.lon,
    }));
  } else if (profileError === null) {
    try {
      const homeBeachId = profile?.home_beach_id ?? null;
      const resolvedAnchor = await resolveWeekScoutScopeAnchor(supabase, null, userLocation, homeBeachId);
      if (resolvedAnchor) {
        const { anchor } = resolvedAnchor;
        const pool = await buildDriveRangeCandidatePool(user.id, {
          anchor,
          homeBeachId,
          maxDriveMinutes: profile?.max_drive_minutes ?? null,
          experienceLevel: profile?.experience_level ?? null,
          filters: undefined,
          widenEmptyRange: false,
        });
        const poolIds = pool.candidates.map((candidate) => candidate.beach.id);
        const allowedIds = new Set(poolIds);
        const submittedInRange = candidateBeachIds.filter((id) => allowedIds.has(id));
        if (poolIds.length > 0) {
          candidateBeachIds = submittedInRange.length > 0 ? submittedInRange : poolIds;
        }
        rankingLocation = anchor;
      }
    } catch (error) {
      console.error('Failed to bound legacy Week Scout candidates', error);
    }
  }
  // The preference only narrows the pick; if it can't be read, rank every window.
  const sessionTime = profileError === null ? parseSessionTime(profile?.preferred_session_time) : null;
  const swellsEnabled = isWeekScoutSwellsEnabled() && isWeekScoutSwellsUserAllowed(user.id);
  recordStage('pool', performance.now() - poolStartedAt);
  tags.candidates = candidateBeachIds.length;
  const forecastRequest = {
    candidateBeachIds,
    ...(sessionTime ? { sessionTime } : {}),
    localTimezone: parsed.data.localTimezone,
    startLocalDate: parsed.data.startLocalDate,
    dayCount: parsed.data.dayCount,
    ...(rankingLocation ? { userLocation: rankingLocation } : {}),
    ...(surferDriveRadiusMiles !== undefined ? { driveRadiusMiles: surferDriveRadiusMiles } : {}),
    ...(completeRadiusScope?.kind === 'complete-radius'
      ? { requirePerRowFreshness: true }
      : {}),
    ...(swellsEnabled || storyEnabled ? { includeSwells: true } : {}),
  };
  // Saved spots, location, scope and dates are all in forecastRequest; the profile key adds
  // skill and session settings. Board and learned-preference changes wait out REUSE_MS (30 s).
  const answerKey = createHash('sha256')
    .update(`${user.id}|${tags.profileKey ?? ''}|${JSON.stringify(forecastRequest)}`)
    .digest('hex');
  const pendingForecast = timeStage('forecast', () => reuseWeekScoutAnswer(
    answerKey,
    user.id,
    () => generateWeekScoutForecast(user.id, forecastRequest),
    (reuse) => { tags.answerReuse = reuse; },
  ));
  // Ranked beside the main answer and outside its reuse key, so the normal response is untouched.
  const pendingFartherOut = fartherOut
    ? settleFartherOut((async () => rankFartherOut(user.id, {
      pool: await fartherOut.pool,
      inRangeIds: candidateBeachIds,
      innerRadiusMiles: fartherOut.innerRadiusMiles,
      anchor: fartherOut.anchor,
      request: {
        ...(sessionTime ? { sessionTime } : {}),
        localTimezone: parsed.data.localTimezone,
        startLocalDate: parsed.data.startLocalDate,
        dayCount: parsed.data.dayCount,
        userLocation: fartherOut.anchor,
        ...(surferDriveRadiusMiles !== undefined ? { driveRadiusMiles: surferDriveRadiusMiles } : {}),
        requirePerRowFreshness: true,
      },
      inRange: pendingForecast,
    }))())
    : null;
  const forecast = await pendingForecast;
  const fartherOutDays = pendingFartherOut ? await withinFartherOutBudget(pendingFartherOut) : null;
  const { coverage: forecastCoverage, swells, ...forecastPayload } = forecast;
  const unavailableStory = () => bindStory({ region: null, availability: 'unavailable', input: null, selections: null, live: forecast });
  const bindLiveStory = pendingStory ? await pendingStory : null;
  const story = storyEnabled
    ? await timeStage('story-bind', async () => (bindLiveStory
      ? await bindLiveStory(forecast).catch(unavailableStory)
      : unavailableStory()))
    : null;
  const coverage = completeRadiusScope?.kind === 'complete-radius'
    ? {
        scope: {
          kind: 'complete-radius' as const,
          radiusMiles: scopeRadiusMiles,
          mapBounded: completeRadiusScope.mapBounds !== null && completeRadiusScope.mapBounds !== undefined,
          ...(scopeAnchor ? { anchor: scopeAnchor } : {}),
          ...(scopeCoveredMiles !== null ? { coveredMiles: scopeCoveredMiles } : {}),
          ...(scopeWidenedFromMiles !== null ? { widenedFromMiles: scopeWidenedFromMiles } : {}),
          ...(scopeNearestBeach ? { nearestBeach: scopeNearestBeach } : {}),
          candidates: scopeCandidateCounts ?? { enumerated: 0, hydrated: 0, filteredOut: 0 },
        },
        freshness: { state: 'unknown' as const },
        expiresAt: forecastCoverage?.expiresAt ?? forecast.generatedAt,
        days: forecastCoverage?.days ?? [],
      }
    : undefined;
  return timeStageSync('serialize', () => createSuccessResponse({
    ...forecastPayload,
    ...(fartherOutDays && fartherOutDays.size > 0
      ? {
          days: forecastPayload.days.map((day) => {
            const row = fartherOutDays.get(day.localDate);
            return row ? { ...day, fartherOut: row } : day;
          }),
        }
      : {}),
    ...(candidateBeaches ? { candidateBeaches } : {}),
    ...(coverage ? { coverage } : {}),
    ...(swellsEnabled && swells ? { swells } : {}),
    ...(story ? { story } : {}),
  }));
}

async function readWeekScoutProfile(
  supabase: AuthenticatedContext['supabase'],
  userId: string,
): Promise<{
  profile: { max_drive_minutes?: number | null; preferred_session_time?: string | null; home_beach_id?: string | null; experience_level?: string | null } | null;
  error: string | null;
}> {
  try {
    const result = await supabase
      .from('profiles')
      .select('max_drive_minutes, preferred_session_time, home_beach_id, experience_level')
      .eq('id', userId)
      .maybeSingle();
    return result.error ? { profile: null, error: result.error.message } : { profile: result.data, error: null };
  } catch (error) {
    return { profile: null, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Location is optional; a failed read preserves the legacy conditions-only ranking. */
async function readLocationSnapshot(
  supabase: AuthenticatedContext['supabase'],
  userId: string,
): Promise<{ lat?: unknown; lon?: unknown; captured_at?: unknown } | null> {
  try {
    const { data } = await supabase
      .from('user_location_snapshots')
      .select('lat, lon, captured_at')
      .eq('user_id', userId)
      .maybeSingle();
    return data;
  } catch {
    return null;
  }
}

const protectedPOST = withRateLimit(
  withAuth(weekScoutHandler, { errorMessage: 'Error generating Week Scout forecast' }),
  'surf-discovery',
);

const requestStarts = new WeakMap<object, number>();
const requestStartedAt = (request: NextRequest): number => requestStarts.get(request) ?? performance.now();
// Who asked for what, so the timing line can show which app build sends which horizon
// and pair a user's back-to-back requests without logging the raw user id.
// The three keys say which inputs changed between two same-day requests: the body
// (scope, filters, map bounds, candidates, date), the profile fields the ranking reads,
// and the phone location rounded as the app's location bucket (2 decimals). Each key is
// salted with the user id, so a log reader cannot recover a location by enumeration.
type RequestTags = {
  dayCount: number;
  platform: string | null;
  update: string | null;
  user: string;
  bodyKey: string;
  profileKey?: string | null;
  locKey?: string | null;
  /** Candidate beaches sent to the ranking; its cost grows with this count. */
  candidates?: number;
  /** miss = computed here; joined/hit = reused an identical answer on this instance. */
  answerReuse?: AnswerReuse;
};
const requestTags = new WeakMap<object, RequestTags>();

function shortHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 8);
}

function weekScoutLocationKey(userId: string, snapshot: { lat?: unknown; lon?: unknown } | null): string | null {
  const { lat, lon } = snapshot ?? {};
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return shortHash(`${userId}|${lat.toFixed(2)},${lon.toFixed(2)}`);
}

export const POST = async (
  ...args: Parameters<typeof protectedPOST>
): Promise<NextResponse> => {
  const startedAt = performance.now();
  requestStarts.set(args[0], startedAt);
  const stopProbe = startInstanceProbe();
  const { stages, result } = runWithStageTimings(() => protectedPOST(...args));
  let response: NextResponse | null = null;
  let outcome: 'deadline' | undefined;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<null>((resolve) => {
      timeoutId = setTimeout(() => resolve(null), WEEK_SCOUT_DEADLINE_MS);
    });
    // Rank work can be shared with other requests, so bound the response wait.
    response = await Promise.race([result, deadline]);
    if (response === null) {
      outcome = 'deadline';
      response = NextResponse.json(
        { success: false, error: 'Week Scout request timed out' },
        { status: 504, headers: { 'Retry-After': String(retryAfterSeconds()) } },
      );
    }
  } finally {
    clearTimeout(timeoutId);
    const instance = stopProbe();
    const totalMs = Math.round(performance.now() - startedAt);
    // One line per request via console.info, which production log levels keep.
    console.info(`[WeekScoutTiming] ${JSON.stringify({ status: response?.status ?? null, outcome, totalMs, ...requestTags.get(args[0]), ...instance, stages })}`);
  }
  response.headers.set(
    'Server-Timing',
    formatServerTiming([...stages, { name: 'total', ms: Math.round(performance.now() - startedAt) }]),
  );
  response.headers.delete('ETag');
  response.headers.set(
    'Cache-Control',
    'private, no-store, no-cache, must-revalidate',
  );
  return response;
};
