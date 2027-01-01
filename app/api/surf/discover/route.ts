// TODO: needs envelope test — cover isCalibrated stamping (true/false/batch mixed)
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  withAuth,
  withRateLimit,
  createSuccessResponse,
  validateOrError,
  type AuthenticatedContext,
} from '@/lib/middleware/api-wrappers';
import { discoverSurfSpots } from '@/lib/services/surf-discovery-service';
import {
  DISCOVERY_STAGES,
  DiscoveryStageTimer,
  type DiscoveryStageSnapshot,
} from '@/lib/services/discovery/discovery-stage-timer';
import { CANDIDATE_POOL_LIMIT } from '@/lib/services/discovery/candidate-pool-builder';
import {
  hasExplicitMajorEventHold,
  hasNoDiscoveryCandidates,
} from '@/lib/services/discovery/discovery-availability';
import { resolveFeatureAccessFromRow } from '@/lib/alerts/entitlements';
import { gateSurfDiscoveryResponse } from '@/lib/services/discovery/surf-discovery-gating';
import { sanitizeSurfDiscoveryForSerializationMajorEventHold } from '@/lib/services/discovery/major-event-hold';
import { getProfileExperienceLevel } from '@/lib/profile/skill-level';
import { getSkillLevelOrDefault } from '@/lib/domains/user-preferences/skill-level';
import { isSkillAwareGoChecksOn } from '@/lib/flags/skill-aware-go-checks';
import { buildCanonicalDecisionFromSurfDiscovery } from '@/lib/recommendations/canonical-decision';
import { driveRadiusMiles, MAX_DRIVE_RADIUS_MILES } from '@/lib/profile/drive-range';
import { findNearestBeach } from '@/lib/alerts/user-pool';
import type {
  SurfDiscoveryEntitlement,
  SurfDiscoveryResponse,
  SurfDiscoveryScope,
  TimeSlot,
} from '@/types/personalization';
import { retryAfterSeconds } from '@/lib/utils/retry-after';
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

export const dynamic = 'force-dynamic';
export const maxDuration = 30; // Allow 30s for GPS discovery + batch forecast fetching

/**
 * Query Parameter Schema
 *
 * Validates discovery query parameters
 */
const QuerySchema = z.object({
  // GPS location (required for discovery)
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
  radius: z.coerce.number().positive().max(100).optional(), // miles
  // Window horizon
  horizonHours: z.coerce.number().int().min(1).max(72).optional(),
  // Result limits
  maxResults: z.coerce.number().int().min(1).max(10).optional(),
  // Discovery mode
  mode: z.enum(['best-window', 'now', 'my-spots']).optional(),
  // Opt-in (web Home): widen an empty drive range and name the nearest beach.
  widenEmpty: z.literal('1').optional(),
  // Explicit curated beaches to score in the same batch as nearby discovery.
  includeBeachIds: z.string().optional().transform((value, ctx) => {
    if (!value) return [];
    const ids = Array.from(new Set(
      value.split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    ));
    if (ids.length > 12) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'includeBeachIds may include at most 12 beach IDs',
      });
      return z.NEVER;
    }
    const uuid = z.string().uuid();
    for (const id of ids) {
      if (!uuid.safeParse(id).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'includeBeachIds must be a comma-separated list of UUIDs',
        });
        return z.NEVER;
      }
    }
    return ids;
  }),
});

function discoveryServerTiming(
  timings: Array<[string, number]>,
  stages: DiscoveryStageSnapshot,
  startedAt: number,
): string {
  const knownStage = (stage: string): boolean =>
    (DISCOVERY_STAGES as readonly string[]).includes(stage);
  const duration = (ms: number): number => Math.max(0, Math.round(ms));
  const entries = [
    ...stages.pending.filter(({ stage }) => knownStage(stage))
      .map(({ stage, durationMs }) => `d-${stage};desc="pending";dur=${duration(durationMs)}`),
    // Only plain stage tokens reach the header, so no value can add its own parameters.
    ...Array.from(new Map(timings)).filter(([stage]) => /^[a-z][a-z-]{0,39}$/.test(stage))
      .map(([stage, ms]) => `${stage};dur=${duration(ms)}`),
    ...stages.completed.filter(({ stage }) => knownStage(stage))
      .sort((a, b) => b.durationMs - a.durationMs)
      .map(({ stage, durationMs }) => `d-${stage};dur=${duration(durationMs)}`),
  ];
  // Reserve total and prioritize pending dependencies when the header fills up.
  let header = `total;dur=${duration(Date.now() - startedAt)}`;
  for (const entry of entries.slice(0, 32)) {
    if (header.length + entry.length + 2 > 1000) continue;
    header += `, ${entry}`;
  }
  return header;
}

function retryableDiscoveryResponse(
  error: unknown,
  timings: Array<[string, number]>,
  stageTimer: DiscoveryStageTimer,
  startedAt: number,
): NextResponse {
  const candidateCode =
    error && typeof error === 'object' && 'code' in error
      ? error.code
      : undefined;
  const code =
    candidateCode === 'timeout' ||
    candidateCode === 'forecast_unavailable' ||
    candidateCode === 'hold_state_unavailable' ||
    candidateCode === 'internal_error'
      ? candidateCode
      : 'internal_error';

  const stages = error && typeof error === 'object' && 'stageTimings' in error
    ? (error.stageTimings as DiscoveryStageSnapshot | undefined) ?? stageTimer.snapshot()
    : stageTimer.snapshot();
  return NextResponse.json(
    {
      success: false,
      error: 'Recommendations are temporarily unavailable',
      code,
      retryable: true,
    },
    {
      status: code === 'timeout' ? 504 : 503,
      headers: {
        'Retry-After': String(retryAfterSeconds()),
        'Server-Timing': discoveryServerTiming(timings, stages, startedAt),
      },
    },
  );
}

/**
 * Radius from the user's saved drive range. The profile read is best-effort:
 * on failure we use the never-set default rather than widening to 100 miles.
 */
async function resolveProfileRadiusMiles(
  supabase: AuthenticatedContext['supabase'],
  userId: string,
): Promise<number> {
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('max_drive_minutes')
      .eq('id', userId)
      .maybeSingle();
    if (error) {
      console.warn('[surf/discover] Failed to load drive range:', error.message);
      return driveRadiusMiles(null);
    }
    return driveRadiusMiles(data?.max_drive_minutes);
  } catch (err) {
    console.warn('[surf/discover] Error loading drive range:', err);
    return driveRadiusMiles(null);
  }
}

/**
 * GET /api/surf/discover
 *
 * Returns ranked surf spot recommendations based on user's GPS location.
 * Discovers nearby beaches, orders the candidate pool by distance blended with
 * the user's stored preferences, scores them with detailed condition matching,
 * and returns the top ranked list.
 *
 * @param request - Next.js request with query params
 * @returns SurfDiscoveryResponse with ranked recommendations
 *
 * Query Parameters:
 * - lat (required): User's latitude for GPS discovery
 * - lon (required): User's longitude for GPS discovery
 * - radius (optional): Search radius in miles. When omitted, the user's
 *   profile drive range (max_drive_minutes) sets it; never set = 30 miles,
 *   explicit "No limit" (200 minutes) = 100 miles.
 * - maxResults (optional): Maximum recommendations (default: 5, max: 10)
 * - mode (optional): Discovery mode ('best-window' default, 'now' for immediate current-condition ranking)
 * - timeSlot (optional): Time slot preference ('any', 'lunch-session', 'afternoon', 'dawn-patrol', default: 'any')
 * - includeBeachIds (optional): Comma-separated curated beach UUIDs to score alongside nearby discovery
 * - widenEmpty (optional): "1" widens a drive range that holds no beach to
 *   100 miles (scope.widenedFromMiles) and, when nothing is within 100 miles,
 *   names the nearest beach (scope.nearestBeach). The origin never moves.
 *
 * Authentication: Required (user session)
 * Rate Limit: 10 requests/minute
 * Cache: Private, 5 minutes
 *
 * @example
 * GET /api/surf/discover?lat=32.7157&lon=-117.1611
 * GET /api/surf/discover?lat=32.7157&lon=-117.1611&radius=50&maxResults=10
 * GET /api/surf/discover?lat=32.7157&lon=-117.1611&timeSlot=dawn-patrol
 */
async function surfDiscoveryHandler(
  request: NextRequest,
  { user, supabase }: AuthenticatedContext
): Promise<NextResponse> {
  const anchor = new Date();
  const stageTimer = new DiscoveryStageTimer(anchor.getTime());
  // 1. Parse and validate query parameters
  const { searchParams } = new URL(request.url);
  const queryData = {
    lat: searchParams.get('lat') || undefined,
    lon: searchParams.get('lon') || undefined,
    radius: searchParams.get('radius') || undefined,
    horizonHours: searchParams.get('horizonHours') || undefined,
    maxResults: searchParams.get('maxResults') || undefined,
    mode: searchParams.get('mode') || undefined,
    widenEmpty: searchParams.get('widenEmpty') || undefined,
    includeBeachIds: searchParams.get('includeBeachIds') || undefined,
  };

  const validationResult = validateOrError(QuerySchema, queryData);
  if ('error' in validationResult) {
    return validationResult.error;
  }

  const { lat, lon, radius, horizonHours, maxResults, mode, widenEmpty, includeBeachIds } = validationResult.data;

  // Parse timeSlot query parameter
  const timeSlotParam = searchParams.get('timeSlot');
  const validTimeSlots: TimeSlot[] = ['any', 'lunch-session', 'afternoon', 'dawn-patrol'];
  const timeSlot: TimeSlot = validTimeSlots.includes(timeSlotParam as TimeSlot)
    ? (timeSlotParam as TimeSlot)
    : 'any';

  // 2. Validate GPS parameters (Phase 2)
  let userLocation: { lat: number; lon: number } | undefined;
  if (lat !== undefined && lon !== undefined) {
    userLocation = { lat, lon };
  } else if (lat !== undefined || lon !== undefined) {
    return NextResponse.json(
      {
        success: false,
        error: 'Both lat and lon must be provided for GPS discovery',
      },
      { status: 400 }
    );
  }

  // Server-Timing (ms) per stage, so production latency can be read per request.
  const timings: Array<[string, number]> = [];
  const time = async <T,>(stage: string, work: Promise<T>): Promise<T> => {
    const startedAt = Date.now();
    try {
      return await work;
    } finally {
      timings.push([stage, Date.now() - startedAt]);
    }
  };

  // Skill level is only needed after discovery; read it alongside everything
  // else instead of adding a serial round trip at the end.
  const profileExperiencePromise = getProfileExperienceLevel(supabase, user.id).catch(
    () => null,
  );

  // 3. Resolve user entitlement so the orchestrator can gate the Pro
  //    similarity layer. entitlementFromRow returns "premium" for active
  //    Pro/trial (with billing-issue grace-period carve-out) and "free"
  //    otherwise. Missing row, RLS error, or query failure all fall back
  //    to free — safer than over-granting Pro on a transient DB blip.
  // An explicit request radius wins over the saved drive range.
  const [{ data: entitlementRow }, radiusMiles] = await time(
    'entitlement',
    Promise.all([
      supabase
        .from('user_entitlements')
        .select('is_pro, is_trialing, billing_issue, expires_at')
        .eq('user_id', user.id)
        .maybeSingle(),
      radius !== undefined
        ? Promise.resolve(radius)
        : resolveProfileRadiusMiles(supabase, user.id),
    ]),
  );
  // The saved drive range also waives distance friction inside it. An explicit
  // radius is a search extent, not the surfer's range, so it keeps the friction.
  const driveRadiusMiles = radius === undefined ? radiusMiles : undefined;
  const { isPro, hasFeatureAccess, foundingAccess } = await resolveFeatureAccessFromRow(
    user.id,
    entitlementRow,
  );
  const entitlement: SurfDiscoveryEntitlement = {
    tier: isPro ? 'premium' : 'free',
    hasPaidAccess: hasFeatureAccess,
    canSeeBestSpot: hasFeatureAccess,
    foundingAccess,
  };

  // 4. Call service to get ranked recommendations
  const runDiscovery = (
    stage: string,
    searchRadiusMiles: number | undefined,
  ): ReturnType<typeof discoverSurfSpots> =>
    time(stage, discoverSurfSpots(user.id, {
      userLocation,
      radiusMiles: searchRadiusMiles,
      ...(driveRadiusMiles !== undefined ? { driveRadiusMiles } : {}),
      horizonHours: mode === 'my-spots' ? 72 : horizonHours,
      maxResults,
      // Consider the full pool. `maxResults` alone controls how many spots the
      // user sees; shrinking the pool to match it makes the physically nearest
      // handful the entire ranking universe and hides better spots a few miles
      // out. Measured in San Diego (49 vs 7 beaches considered): ~720ms at a
      // pool of 8 vs ~1200ms at 60, well inside the 12s batch timeout — so if
      // this route ever needs bounding again, bound `maxConcurrent` or the
      // radius, not the ranking universe.
      candidatePoolLimit: CANDIDATE_POOL_LIMIT,
      discoveryMode: mode === 'my-spots' ? 'best-window' : mode ?? 'best-window',
      savedSpotsOnly: mode === 'my-spots',
      timeSlot,
      isPro: hasFeatureAccess,
      includeBeachIds,
      throwOnFailure: true,
      stageTimer,
      onStageTiming: (discoverStage, durationMs) => {
        timings.push([`${stage}-${discoverStage}`, durationMs]);
      },
    }));
  let discovery;
  let scope: SurfDiscoveryScope | undefined;
  try {
    discovery = await runDiscovery('discover', radiusMiles);
    // Mirrors Week Scout (#1093): a range with no beach in it widens to the
    // maximum from the same origin; past that, name the nearest beach so the
    // client can offer to scout from it. Ranking keeps the surfer's own range.
    if (widenEmpty && radius === undefined && mode !== 'my-spots' && userLocation && localScopeState(discovery) === 'empty') {
      const fromMiles = radiusMiles ?? MAX_DRIVE_RADIUS_MILES;
      let widenedScopeState: ReturnType<typeof localScopeState> = 'empty';
      if (fromMiles < MAX_DRIVE_RADIUS_MILES) {
        const widened = await runDiscovery('discover-widened', MAX_DRIVE_RADIUS_MILES);
        widenedScopeState = localScopeState(widened);
        if (hasExplicitMajorEventHold(widened)) {
          // A real safety hold is authoritative even if geographic coverage
          // is unknown; do not replace it with the earlier successful reply.
          discovery = widened;
        } else if (widenedScopeState === 'present') {
          discovery = widened;
          scope = { widenedFromMiles: fromMiles };
        }
      }
      if (widenedScopeState === 'empty') {
        const nearestBeach = await time(
          'nearest',
          findNearestBeach({ supabase, userId: user.id, location: userLocation }),
        ).catch((err: unknown) => {
          console.warn('[surf/discover] Nearest beach lookup failed:', err);
          return null;
        });
        // A disagreement with the distance lookup is not proof that every
        // recommendable beach is outside coverage (e.g. a capped nearby result).
        if (nearestBeach && nearestBeach.distanceMiles > MAX_DRIVE_RADIUS_MILES) {
          scope = { nearestBeach };
        }
      }
    }
  } catch (error) {
    return retryableDiscoveryResponse(error, timings, stageTimer, anchor.getTime());
  }

  // 3a. Stamp empirical shoaling calibration status onto each recommendation's
  // forecast so the honesty-layer UI can distinguish calibrated face heights
  // from forecast-only sig-wave heights. Clients read `forecast.isCalibrated`;
  // they should not interpret `beach.shoaling_factors`, which rides along on
  // the full beach row. Errors default every entry to `false` (safer
  // conservative render).
  const recsForCalibration = [
    ...discovery.recommendations,
    ...(discovery.includedRecommendations ?? []),
  ];
  if (recsForCalibration.length > 0) {
    const calibratedMap = new Map<string, boolean>();
    // Discovery loads full beach rows, so calibration is usually already in
    // hand; only rows that arrived without the column cost a round trip.
    for (const rec of recsForCalibration) {
      const beach = rec.beach as { id: string; shoaling_factors?: unknown };
      if ('shoaling_factors' in beach) {
        calibratedMap.set(beach.id, beach.shoaling_factors != null);
      }
    }
    const beachIds = Array.from(
      new Set(
        recsForCalibration
          .map((r) => r.beach.id)
          .filter((id) => !calibratedMap.has(id)),
      )
    );
    try {
      const { data: beachRows, error: beachError } = beachIds.length === 0
        ? { data: [], error: null }
        : await supabase
          .from('beaches')
          .select('id, shoaling_factors')
          .in('id', beachIds);
      if (beachError) {
        console.warn(
          '[surf/discover] Failed to fetch calibration status:',
          beachError.message
        );
      } else {
        (beachRows || []).forEach((row: { id: string; shoaling_factors: unknown }) => {
          calibratedMap.set(row.id, row.shoaling_factors !== null);
        });
      }
    } catch (err) {
      console.warn('[surf/discover] Error fetching calibration status:', err);
    }
    discovery.recommendations = discovery.recommendations.map((rec) => ({
      ...rec,
      forecast: {
        ...rec.forecast,
        isCalibrated: calibratedMap.get(rec.beach.id) ?? false,
      },
    }));
    discovery.includedRecommendations = discovery.includedRecommendations?.map((rec) => ({
      ...rec,
      forecast: {
        ...rec.forecast,
        isCalibrated: calibratedMap.get(rec.beach.id) ?? false,
      },
    }));
  }

  const rawExperience = await profileExperiencePromise;
  const profileExperience = isSkillAwareGoChecksOn(user.id)
    ? getSkillLevelOrDefault(rawExperience)
    : rawExperience;
  const hasIncomingMajorEventHold = hasExplicitMajorEventHold(discovery);
  const isSuccessfulNoCandidateResult =
    hasNoDiscoveryCandidates(discovery) &&
    !hasIncomingMajorEventHold;
  const sanitizedDiscovery =
    hasIncomingMajorEventHold
      ? discovery
      : isSuccessfulNoCandidateResult
      ? {
          ...discovery,
          metadata: {
            ...discovery.metadata,
            outcome: 'no_candidates' as const,
          },
          recommendationAvailability: {
            state: 'available' as const,
            holdEpoch: 'no-candidates',
          },
        }
      : await time(
          'holds',
          sanitizeSurfDiscoveryForSerializationMajorEventHold(
            discovery,
            profileExperience,
          ),
        );
  if (
    sanitizedDiscovery.recommendationAvailability?.state === 'none' &&
    sanitizedDiscovery.recommendationAvailability.reasonCode ===
      'hold_state_unavailable'
  ) {
    return retryableDiscoveryResponse(
      Object.assign(new Error('Recommendation hold state unavailable'), {
        code: 'hold_state_unavailable',
      }),
      timings,
      stageTimer,
      anchor.getTime(),
    );
  }
  const gatedDiscovery = gateSurfDiscoveryResponse(
    sanitizedDiscovery,
    entitlement,
  );

  const decisionTimezone =
    gatedDiscovery.recommendations[0]?.window?.timezone ?? 'UTC';
  const decisionHorizonHours = mode === 'my-spots' ? 72 : horizonHours ?? 24;
  gatedDiscovery.sessionDecision = buildCanonicalDecisionFromSurfDiscovery({
    anchorTime: anchor.toISOString(),
    scope: {
      kind: 'plan_next_session',
      windowStart: anchor.toISOString(),
      windowEnd: new Date(
        anchor.getTime() + decisionHorizonHours * 60 * 60 * 1000,
      ).toISOString(),
      timezone: decisionTimezone,
    },
    profileExperience,
    // A missing availability is an absent hold, not a hold. Discovery always
    // reports one, and a genuine major-event hold arrives as a real value.
    recommendationAvailability: gatedDiscovery.recommendationAvailability ?? {
      state: 'available',
      holdEpoch: 'no-hold',
    },
    recommendations: gatedDiscovery.recommendations,
  });

  // `rankingScore` is an internal ordering value. Ranking has already happened
  // by this point, so strip it here rather than shipping a second, larger
  // number next to `score` that a client could mistake for the real one.
  const response = createSuccessResponse(stripInternalRankingScore(
    scope ? { ...gatedDiscovery, scope } : gatedDiscovery,
  ));
  response.headers.set(
    'Server-Timing',
    discoveryServerTiming(timings, stageTimer.snapshot(), anchor.getTime()),
  );
  return response;
}

/** Geographic absence is not a missed window, saved-beach forecast or lookup failure. */
function localScopeState(discovery: SurfDiscoveryResponse): 'empty' | 'present' | 'unknown' {
  if (hasExplicitMajorEventHold(discovery)) return 'unknown';
  const localCount = discovery.metadata.localCandidatesConsidered;
  if (localCount === null) return 'unknown';
  if (localCount !== undefined) return localCount === 0 ? 'empty' : 'present';

  // Older orchestrator responses did not separate local and included beaches.
  return discovery.metadata.outcome === 'no_candidates'
    && discovery.metadata.totalBeachesConsidered === 0
    && hasNoDiscoveryCandidates(discovery)
    ? 'empty' : 'present';
}

/**
 * Removes the internal ranking value from every recommendation on the way out.
 * `score` (condition-only) is the public contract; `rankingScore` exists solely
 * so personalization can order spots without saturating that public number.
 */
export function stripInternalRankingScore(
  discovery: SurfDiscoveryResponse
): SurfDiscoveryResponse {
  const strip = (
    recs: SurfDiscoveryResponse['recommendations'] | undefined
  ): SurfDiscoveryResponse['recommendations'] | undefined =>
    recs?.map(({ rankingScore: _rankingScore, ...rest }) => rest);

  return {
    ...discovery,
    recommendations: strip(discovery.recommendations) ?? discovery.recommendations,
    includedRecommendations: strip(discovery.includedRecommendations),
  };
}

// Compose: auth first (inner), then rate limit (outer)
const protectedGET = withRateLimit(
  withAuth(surfDiscoveryHandler, { errorMessage: 'Error discovering surf spots' }),
  'surf-discovery'
);

const handleGet = async (
  ...args: Parameters<typeof protectedGET>
): Promise<NextResponse> => {
  const response = await protectedGET(...args);
  response.headers.delete('ETag');
  response.headers.set(
    'Cache-Control',
    'private, no-store, no-cache, must-revalidate',
  );
  return response;
};

export const GET = withErrorNoStore(handleGet, "/api/surf/discover");
