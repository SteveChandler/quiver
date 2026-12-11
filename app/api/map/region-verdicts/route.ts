import { NextRequest, NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { withRateLimit } from "@/lib/middleware/api-wrappers";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";
import { getPublicMapBeaches, withMapBeachWaterQuality } from "@/lib/services/nearby-beach-service";
import {
  computeMapRegionVerdicts,
  currentForecastHour,
  membersOfMapRegionSet,
  regionVerdictsCacheKey,
  type MapRegionVerdictsResult,
} from "@/lib/services/map-region-verdicts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CACHE_CONTROL = "public, s-maxage=900, stale-while-revalidate=1800";
// A pass with a failed region is served, but only briefly, and never stored.
const DEGRADED_CACHE_CONTROL = "public, s-maxage=60";
const CACHE_SECONDS = 900;
// unstable_cache stores no degraded pass, so keep the last one here; otherwise every
// request repeats the full pass, up to the deadline, until a region recovers.
const DEGRADED_MEMORY_MS = 60_000;
let lastDegraded: { hourIso: string; result: MapRegionVerdictsResult; expiresAt: number } | null = null;

class DegradedRegionVerdicts extends Error {
  constructor(readonly result: MapRegionVerdictsResult) {
    super(`region verdicts degraded: ${result.failedRegionIds.join(",")}`);
  }
}

const cachedPublicMapBeaches = unstable_cache(getPublicMapBeaches, ["map-region-public-beaches"], {
  revalidate: CACHE_SECONDS,
});

function cachedRegionVerdicts(hourIso: string): Promise<MapRegionVerdictsResult> {
  return unstable_cache(
    async (): Promise<MapRegionVerdictsResult> => {
      const beaches = await cachedPublicMapBeaches();
      // A held beach's dot shows the hold, so its verdict cannot lead the region.
      const withHolds = await withMapBeachWaterQuality(beaches, () => 0);
      const heldBeachIds = new Set(withHolds.filter((beach) => beach.waterQualityHold).map((beach) => beach.id));
      const result = await computeMapRegionVerdicts({ beaches, hour: new Date(hourIso), heldBeachIds });
      if (result.failedRegionIds.length > 0) throw new DegradedRegionVerdicts(result);
      return result;
    },
    regionVerdictsCacheKey(hourIso),
    { revalidate: CACHE_SECONDS },
  )();
}

// unstable_cache does not join concurrent misses: callers on a cold hour share one pass.
const passesInFlight = new Map<string, Promise<MapRegionVerdictsResult>>();

function sharedRegionVerdicts(hourIso: string): Promise<MapRegionVerdictsResult> {
  const inFlight = passesInFlight.get(hourIso);
  if (inFlight) return inFlight;
  const pass = cachedRegionVerdicts(hourIso).finally(() => passesInFlight.delete(hourIso));
  passesInFlight.set(hourIso, pass);
  return pass;
}

/**
 * GET /api/map/region-verdicts
 * Public, read-only. One entry per map region set: centre, dive zoom and the
 * best verdict now among its beaches (the label each beach dot shows). A dark
 * region gives its best over the next usable light: basis "next-light" and the hour.
 *
 * GET /api/map/region-verdicts?set=<id>
 * The set's beaches with the nearby list's fields, nearest the centre first.
 */
async function regionVerdictsHandler(request: NextRequest): Promise<NextResponse> {
  const setId = request.nextUrl.searchParams.get("set");
  if (setId !== null) {
    const members = membersOfMapRegionSet(await cachedPublicMapBeaches(), setId);
    if (!members) return NextResponse.json({ error: "unknown_set" }, { status: 404 });
    const beaches = await withMapBeachWaterQuality(members, () => 0);
    return NextResponse.json({ data: { set: setId, beaches } }, { headers: { "Cache-Control": CACHE_CONTROL } });
  }

  const hourIso = currentForecastHour(new Date()).toISOString();
  if (lastDegraded?.hourIso === hourIso && Date.now() < lastDegraded.expiresAt) {
    return NextResponse.json({ data: lastDegraded.result }, { headers: { "Cache-Control": DEGRADED_CACHE_CONTROL } });
  }
  try {
    const result = await sharedRegionVerdicts(hourIso);
    return NextResponse.json({ data: result }, { headers: { "Cache-Control": CACHE_CONTROL } });
  } catch (error) {
    if (!(error instanceof DegradedRegionVerdicts)) throw error;
    lastDegraded = { hourIso, result: error.result, expiresAt: Date.now() + DEGRADED_MEMORY_MS };
    console.warn("[api/map/region-verdicts] degraded pass", { failed: error.result.failedRegionIds });
    return NextResponse.json({ data: error.result }, { headers: { "Cache-Control": DEGRADED_CACHE_CONTROL } });
  }
}

export const GET = withErrorNoStore(
  withRateLimit(regionVerdictsHandler, "public-default"),
  "/api/map/region-verdicts",
);
