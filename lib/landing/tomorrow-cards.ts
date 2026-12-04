import { formatInTimeZone } from "date-fns-tz";

import { formatWaveHeightRange } from "@/lib/formatters/surf-data";
import { getBeachHrefSafe } from "@/lib/utils/beach-url-utils";
import {
  resolveRegionTimezone,
  type RegionalForecastSummary,
} from "@/lib/utils/regional-forecast-utils";
import { scoreLabel } from "@/lib/utils/score-color-utils";
import type { Beach } from "@/types/database";

/** One card in the guest home page row "Tomorrow near {region}". */
export interface LandingTomorrowCard {
  beachId: string;
  name: string;
  city: string | null;
  href: string | null;
  photoUrl: string | null;
  /** scoreLabel() of the beach's day score; null when there is no rated day. */
  ratingLabel: string | null;
  /** Same formatter as the /forecast outlook; null when there is no height. */
  waveHeightLabel: string | null;
  /** The hub's best-window label, only when that window starts tomorrow. */
  windowLabel: string | null;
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

type BeachIdentity = Pick<
  Beach,
  "id" | "name" | "slug" | "city" | "state" | "country"
>;

/** The calendar day after `now` in `timeZone`, as YYYY-MM-DD. */
export function tomorrowDateString(now: Date, timeZone: string): string {
  const today = formatInTimeZone(now, timeZone, "yyyy-MM-dd");
  const [year, month, day] = today.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

function hrefFor(beach: BeachIdentity | undefined): string | null {
  if (!beach) return null;
  return getBeachHrefSafe({
    id: beach.id,
    slug: beach.slug,
    city: beach.city,
    state: beach.state,
    country: beach.country,
  });
}

/**
 * Tomorrow's ranked beaches for one region, from the cached /forecast summary.
 * Label, height and window use the hub's own formatters. With no rated day,
 * or with positive calls held, the numbers are left out, never filled in.
 */
export function buildTomorrowCards({
  summary,
  beaches,
  photoByBeachId,
  now,
}: {
  summary: RegionalForecastSummary;
  beaches: BeachIdentity[];
  photoByBeachId: ReadonlyMap<string, string>;
  now: Date;
}): LandingTomorrowCard[] {
  if (beaches.length === 0) return [];
  const tomorrow = tomorrowDateString(now, resolveRegionTimezone(beaches as Beach[]));
  const day = summary.days.find((candidate) => candidate.dateString === tomorrow);
  if (!day || day.topBeaches.length === 0) return [];

  const beachById = new Map(beaches.map((beach) => [beach.id, beach]));
  const callsAvailable = summary.recommendationAvailability?.state === "available";

  return day.topBeaches.slice(0, LANDING_TOMORROW_CARD_LIMIT).map((ranked) => {
    const beach = beachById.get(ranked.id);
    const window = callsAvailable
      ? summary.bestSurfWindows?.find(
          (candidate) =>
            candidate.beach.id === ranked.id &&
            formatInTimeZone(new Date(candidate.startIso), candidate.timezone, "yyyy-MM-dd") ===
              tomorrow,
        )
      : undefined;
    return {
      beachId: ranked.id,
      name: ranked.name,
      city: beach?.city ?? null,
      href: hrefFor(beach),
      photoUrl: photoByBeachId.get(ranked.id) ?? null,
      ratingLabel: callsAvailable ? scoreLabel(ranked.score) : null,
      waveHeightLabel: ranked.waveHeight > 0 ? formatWaveHeightRange(ranked.waveHeight) : null,
      windowLabel: window?.localTimeLabel ?? null,
    };
  });
}

/** Names and photos only: the state when the forecast did not load. */
export function buildNameOnlyCards(
  beaches: Array<BeachIdentity & { photo_url?: string | null }>,
): LandingTomorrowCard[] {
  return beaches.slice(0, LANDING_TOMORROW_CARD_LIMIT).map((beach) => ({
    beachId: beach.id,
    name: beach.name,
    city: beach.city ?? null,
    href: hrefFor(beach),
    photoUrl: beach.photo_url ?? null,
    ratingLabel: null,
    waveHeightLabel: null,
    windowLabel: null,
  }));
}
