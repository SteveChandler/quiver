import { EXCLUDED_BEACH_IDS, getPriorityIndex } from "@/lib/constants/featured-beaches-config";
import { getBeachHrefSafe } from "@/lib/utils/beach-url-utils";
import type { Beach } from "@/types/database";

import {
  LANDING_TOMORROW_CARD_LIMIT,
  type LandingTomorrowCard,
} from "@/lib/landing/tomorrow-cards-contract";

export * from "@/lib/landing/tomorrow-cards-contract";

/**
 * Beach ids per photo query. Each query stays a short URL and under the
 * 1,000-row response cap, as a beach can have several approved photos.
 */
export const LANDING_BREAK_PHOTO_CHUNK = 50;

type BreakBeach = Pick<
  Beach,
  "id" | "name" | "slug" | "city" | "state" | "country" | "review_count" | "average_rating"
>;

const EXCLUDED = new Set(EXCLUDED_BEACH_IDS);

function compareNullableDesc(a: number | null | undefined, b: number | null | undefined): number {
  return (b ?? -1) - (a ?? -1);
}

/**
 * A region's beaches in a fixed order with no forecast input, so the row is
 * the same on a flat day: the featured lists' priority beaches, then most
 * reviewed, then best rated, then name.
 */
export function orderPopularBreaks<T extends BreakBeach>(beaches: readonly T[]): T[] {
  return beaches
    .filter((beach) => !EXCLUDED.has(beach.id))
    .slice()
    .sort((a, b) => {
      const aPriority = getPriorityIndex(a.id);
      const bPriority = getPriorityIndex(b.id);
      if (aPriority !== bPriority) {
        if (aPriority === -1) return 1;
        if (bPriority === -1) return -1;
        return aPriority - bPriority;
      }
      return (
        compareNullableDesc(a.review_count, b.review_count) ||
        compareNullableDesc(a.average_rating, b.average_rating) ||
        a.name.localeCompare(b.name)
      );
    });
}

/** Four cards from beaches already in `orderPopularBreaks` order; a beach with a photo goes first. */
export function buildBreakCards(
  ordered: readonly BreakBeach[],
  photoByBeachId: ReadonlyMap<string, string>,
): LandingTomorrowCard[] {
  const withPhoto = ordered.filter((beach) => photoByBeachId.has(beach.id));
  const withoutPhoto = ordered.filter((beach) => !photoByBeachId.has(beach.id));
  return [...withPhoto, ...withoutPhoto].slice(0, LANDING_TOMORROW_CARD_LIMIT).map((beach) => ({
    beachId: beach.id,
    name: beach.name,
    city: beach.city ?? null,
    href: getBeachHrefSafe({
      id: beach.id,
      slug: beach.slug,
      city: beach.city,
      state: beach.state,
      country: beach.country,
    }),
    photoUrl: photoByBeachId.get(beach.id) ?? null,
    // The landing page is a marketing page: no live values on its cards.
    waveHeightLabel: null,
    tier: null,
    tierLabel: null,
    bestWindowLabel: null,
  }));
}
