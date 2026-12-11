import { NextResponse, type NextRequest } from "next/server";

import { FORECAST_REGIONS } from "@/lib/data/forecast-regions";
import {
  buildBreakCards,
  LANDING_BREAK_PHOTO_CHUNK,
  LANDING_TOMORROW_CACHE_CONTROL,
  LANDING_TOMORROW_DEFAULT_REGION,
  orderPopularBreaks,
  type LandingTomorrowPayload,
} from "@/lib/landing/tomorrow-cards";
import { methodNotAllowed, withRateLimit } from "@/lib/middleware/api-wrappers";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";
import { getBeachesFromDb } from "@/lib/services/beach-query-service";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { withApprovedPhotos } from "@/lib/supabase/query-builders";
import { chunk } from "@/lib/utils/chunk";
import { getBeachesForRegion } from "@/lib/utils/regional-forecast-utils";
import type { Beach } from "@/types/database";

async function loadApprovedPhotos(beachIds: string[]): Promise<Map<string, string>> {
  const photoByBeachId = new Map<string, string>();
  if (beachIds.length === 0) return photoByBeachId;
  try {
    const supabase = createSupabaseServiceRoleClient();
    const results = await Promise.all(
      chunk(beachIds, LANDING_BREAK_PHOTO_CHUNK).map((ids) =>
        withApprovedPhotos(
          supabase
            .from("beach_photos")
            .select("beach_id, image_url")
            .in("beach_id", ids)
            .order("fetched_at", { ascending: false }),
        ),
      ),
    );
    for (const { data: photos } of results) {
      for (const photo of photos ?? []) {
        if (!photoByBeachId.has(photo.beach_id)) {
          photoByBeachId.set(photo.beach_id, photo.image_url);
        }
      }
    }
  } catch (error) {
    console.warn("[landing tomorrow] photos unavailable:", error);
  }
  return photoByBeachId;
}

async function loadRegionCards(regionSlug: string, beaches: Beach[]): Promise<LandingTomorrowPayload> {
  const region = FORECAST_REGIONS[regionSlug];
  const candidates = orderPopularBreaks(getBeachesForRegion(region, beaches));
  const photoByBeachId = await loadApprovedPhotos(candidates.map((beach) => beach.id));
  return {
    region: { slug: region.slug, name: region.name },
    cards: buildBreakCards(candidates, photoByBeachId),
  };
}

async function landingTomorrowHandler(request: NextRequest): Promise<NextResponse> {
  const requested = new URL(request.url).searchParams.get("region");
  const regionSlug =
    requested && Object.prototype.hasOwnProperty.call(FORECAST_REGIONS, requested)
      ? requested
      : LANDING_TOMORROW_DEFAULT_REGION;

  const beachesResult = await getBeachesFromDb();
  if (!beachesResult.success || !beachesResult.data) {
    throw new Error(`[landing tomorrow] beaches unavailable: ${beachesResult.error ?? "no data"}`);
  }

  let payload = await loadRegionCards(regionSlug, beachesResult.data);
  // `payload.region` is the region the cards come from, so the heading can never name one region over another's breaks.
  if (payload.cards.length === 0 && regionSlug !== LANDING_TOMORROW_DEFAULT_REGION) {
    payload = await loadRegionCards(LANDING_TOMORROW_DEFAULT_REGION, beachesResult.data);
  }

  return NextResponse.json(payload, {
    headers: { "Cache-Control": LANDING_TOMORROW_CACHE_CONTROL },
  });
}

const handleGet = withRateLimit(landingTomorrowHandler, "public-showcase");

const notAllowed = () => methodNotAllowed(["GET"]);
export const POST = notAllowed;
export const PUT = notAllowed;
export const DELETE = notAllowed;

export const GET = withErrorNoStore(handleGet, "/api/landing/tomorrow");
