/*
 * Shape and constants of GET /api/landing/tomorrow. No imports, so the client
 * cards can read it without pulling forecast code into the bundle.
 */

/** Same keys as `ConditionTier`; written out so this file stays import-free. */
export type LandingTomorrowTier = "epic" | "good" | "fair" | "rideable" | "meh";

/** One card in the guest home page row "Tomorrow near {region}". */
export interface LandingTomorrowCard {
  beachId: string;
  name: string;
  city: string | null;
  href: string | null;
  photoUrl: string | null;
  /** Tomorrow's height as the beach page's day strip shows it; null when there is none. */
  waveHeightLabel: string | null;
  /** The strip's tier for tomorrow, the key of its colour; null when there is none. */
  tier: LandingTomorrowTier | null;
  /** The strip's tier word in sentence case ("Fair"); null with `tier`. */
  tierLabel: string | null;
  /** The beach page's best time slot for tomorrow ("Morning"); null when there is none. */
  bestWindowLabel: string | null;
}

export interface LandingTomorrowPayload {
  region: { slug: string; name: string };
  cards: LandingTomorrowCard[];
}

export const LANDING_TOMORROW_CARD_LIMIT = 4;

/** The /forecast hub's default region, used when the visitor's is not known. */
export const LANDING_TOMORROW_DEFAULT_REGION = "southern-california";

// Keyed on the region slug only (never coordinates), so the CDN keeps one copy
// per region. 900 s matches the regional forecast cache.
export const LANDING_TOMORROW_CACHE_CONTROL =
  "public, max-age=300, s-maxage=900, stale-while-revalidate=900";
