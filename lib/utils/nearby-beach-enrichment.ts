import { cache } from "react";
import { readBeachPageHeadline } from "@/lib/services/beach-page-headline-service";
import { pickPhotoThumbUrl } from "@/lib/utils/image-utils";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { withApprovedPhotos } from "@/lib/supabase/query-builders";
import type { ScoreLabel } from "@/lib/utils/score-color-utils";
import type { Beach } from "@/types/database";

export interface EnrichedNearbyBeach extends Beach {
  distance?: number;
  /** The linked beach page's general call word; null when the page shows none. */
  callLabel: ScoreLabel | null;
  /** The linked beach page's headline height, e.g. "3-4 ft". */
  waveHeight: string | null;
  /** True when the linked page shows tomorrow's call. */
  isTomorrow: boolean;
  /** The linked page's general call score; the click event reports it, no card shows it. */
  pageScore: number | null;
  photoUrl: string | null;
}

/**
 * Cached photo fetcher to deduplicate queries within a single SSR render.
 */
const getCachedBeachPhotos = cache(
  async (beachIds: string[]): Promise<Map<string, string>> => {
    const supabase = createSupabaseServiceRoleClient();
    const baseQuery = supabase
      .from("beach_photos")
      .select("beach_id, image_url, thumb_url, source")
      .in("beach_id", beachIds)
      .order("fetched_at", { ascending: false });
    const { data: photos } = await withApprovedPhotos(baseQuery);

    // Prefer scenic/licensed sources over user uploads for nearby cards so we
    // don't surface random portraits when a representative beach image exists.
    const photoMap = new Map<string, string>();
    const userFallbackMap = new Map<string, string>();
    if (photos) {
      for (const photo of photos) {
        const bestUrl = pickPhotoThumbUrl(photo.thumb_url, photo.image_url);
        if (!bestUrl) continue;

        if (photo.source !== "user") {
          if (!photoMap.has(photo.beach_id)) {
            photoMap.set(photo.beach_id, bestUrl);
          }
          continue;
        }

        if (!userFallbackMap.has(photo.beach_id)) {
          userFallbackMap.set(photo.beach_id, bestUrl);
        }
      }
    }

    for (const [beachId, url] of userFallbackMap.entries()) {
      if (!photoMap.has(beachId)) {
        photoMap.set(beachId, url);
      }
    }
    return photoMap;
  }
);

/**
 * Enrich nearby beaches with each linked beach page's headline and a photo.
 *
 * The call word, height and "tomorrow" come from the page's own headline
 * (`selectBeachPageHeadline`), so a card never contradicts the page it links
 * to. A beach whose page read fails or has no headline shows neither.
 */
export async function enrichBeachesWithConditions(
  beaches: Beach[]
): Promise<EnrichedNearbyBeach[]> {
  if (beaches.length === 0) return [];

  const beachIds = beaches.map((b) => b.id);

  // Batch fetch photos using cached fetcher to deduplicate within the same SSR render
  const [headlines, photoMap] = await Promise.all([
    Promise.all(beachIds.map((beachId) => readBeachPageHeadline(beachId))),
    getCachedBeachPhotos(beachIds),
  ]);

  return beaches.map((beach, index) => {
    const headline = headlines[index];
    return {
      ...beach,
      callLabel: headline?.callLabel ?? null,
      waveHeight: headline?.waveHeight ?? null,
      isTomorrow: headline?.isTomorrow ?? false,
      pageScore: headline?.pageScore ?? null,
      photoUrl: photoMap.get(beach.id) || null,
    };
  });
}
