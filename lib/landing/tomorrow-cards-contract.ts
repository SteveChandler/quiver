/*
 * Shape and constants of GET /api/landing/tomorrow. No imports, so the client
 * cards can read it without pulling server code into the bundle.
 */

/** Same keys as `ConditionTier`; written out so this file stays import-free. */
export type LandingTomorrowTier = "epic" | "good" | "fair" | "rideable" | "meh";

/** One card in the guest home page row "Popular breaks near {region}". */
export interface LandingTomorrowCard {
  beachId: string;
  name: string;
  city: string | null;
  href: string | null;
  photoUrl: string | null;
  /*
   * The four value fields below are always null since 2026-12-04: the landing
   * page shows no live forecast values. They stay in the shape so an older
   * client still parses the response.
   */
  waveHeightLabel: string | null;
  tier: LandingTomorrowTier | null;
  tierLabel: string | null;
  bestWindowLabel: string | null;
}

export interface LandingTomorrowPayload {
  /** The region the cards come from; it can be the default region when the requested one has no beaches. */
  region: { slug: string; name: string };
  cards: LandingTomorrowCard[];
}

export const LANDING_TOMORROW_CARD_LIMIT = 4;

/** The /forecast hub's default region, used when the visitor's is not known. */
export const LANDING_TOMORROW_DEFAULT_REGION = "southern-california";

// Keyed on the region slug only (never coordinates), so the CDN keeps one copy
// per region.
export const LANDING_TOMORROW_CACHE_CONTROL =
  "public, max-age=300, s-maxage=900, stale-while-revalidate=900";
