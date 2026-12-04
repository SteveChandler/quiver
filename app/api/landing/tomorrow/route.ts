import { NextResponse, type NextRequest } from "next/server";

import { FORECAST_REGIONS } from "@/lib/data/forecast-regions";
import { getFeaturedBeaches } from "@/lib/data/server/featured-beaches";
import {
  buildNameOnlyCards,
  buildTomorrowCards,
  LANDING_TOMORROW_CACHE_CONTROL,
  LANDING_TOMORROW_DEFAULT_REGION,
  rankTomorrowBeaches,
  type LandingTomorrowPayload,
} from "@/lib/landing/tomorrow-cards";
import { getCachedTomorrowStripLabels } from "@/lib/landing/tomorrow-strip-labels";
import { methodNotAllowed, withRateLimit } from "@/lib/middleware/api-wrappers";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { withApprovedPhotos } from "@/lib/supabase/query-builders";
import { getCachedRegionalForecastPageData } from "@/lib/utils/forecast-hub-utils";

async function loadApprovedPhotos(beachIds: string[]): Promise<Map<string, string>> {
  const photoByBeachId = new Map<string, string>();
  if (beachIds.length === 0) return photoByBeachId;
  try {
    const supabase = createSupabaseServiceRoleClient();
    const baseQuery = supabase
      .from("beach_photos")
      .select("beach_id, image_url")
      .in("beach_id", beachIds)
      .order("fetched_at", { ascending: false });
    const { data: photos } = await withApprovedPhotos(baseQuery);
    for (const photo of photos ?? []) {
      if (!photoByBeachId.has(photo.beach_id)) {
        photoByBeachId.set(photo.beach_id, photo.image_url);
      }
    }
  } catch (error) {
    console.warn("[landing tomorrow] photos unavailable:", error);
  }
  return photoByBeachId;
}

async function loadRegionCards(regionSlug: string): Promise<LandingTomorrowPayload["cards"]> {
  const region = FORECAST_REGIONS[regionSlug];
  let pageData: Awaited<ReturnType<typeof getCachedRegionalForecastPageData>> | null = null;
  try {
    pageData = await getCachedRegionalForecastPageData(region);
  } catch (error) {
    // Same fallback as the /forecast hub: an empty summary, never a failed page.
    console.warn(
      `[landing tomorrow] regional summary unavailable for ${regionSlug}:`,
      error instanceof Error ? error.message : error,
    );
  }

  if (pageData) {
    const inputs = { summary: pageData.summary, beaches: pageData.beaches, now: new Date() };
    const ranking = rankTomorrowBeaches(inputs);
    if (ranking) {
      const [photoByBeachId, heightLabelByBeachId] = await Promise.all([
        loadApprovedPhotos(ranking.beachIds),
        getCachedTomorrowStripLabels(ranking.beachIds, ranking.tomorrow),
      ]);
      return buildTomorrowCards({ ...inputs, photoByBeachId, heightLabelByBeachId });
    }
  }

  const { beaches } = await getFeaturedBeaches();
  return buildNameOnlyCards(beaches);
}

async function landingTomorrowHandler(request: NextRequest): Promise<NextResponse> {
  const requested = new URL(request.url).searchParams.get("region");
  const regionSlug =
    requested && Object.prototype.hasOwnProperty.call(FORECAST_REGIONS, requested)
      ? requested
      : LANDING_TOMORROW_DEFAULT_REGION;
  const region = FORECAST_REGIONS[regionSlug];

  const payload: LandingTomorrowPayload = {
    region: { slug: region.slug, name: region.name },
    cards: await loadRegionCards(regionSlug),
  };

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
