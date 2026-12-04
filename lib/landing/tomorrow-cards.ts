import { formatInTimeZone } from "date-fns-tz";

import { getBeachHrefSafe } from "@/lib/utils/beach-url-utils";
import { aggregateDayForecasts, formatWaveRange } from "@/lib/utils/horizon-strip-utils";
import {
  resolveRegionTimezone,
  type RegionalForecastSummary,
} from "@/lib/utils/regional-forecast-utils";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

import {
  LANDING_TOMORROW_CARD_LIMIT,
  type LandingTomorrowCard,
} from "@/lib/landing/tomorrow-cards-contract";

export * from "@/lib/landing/tomorrow-cards-contract";

interface BeachIdentity {
  id: string;
  name: string;
  slug?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
}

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

interface TomorrowInputs {
  summary: RegionalForecastSummary;
  beaches: Beach[];
  now: Date;
}

function tomorrowTopBeaches({ summary, beaches, now }: TomorrowInputs) {
  if (beaches.length === 0) return null;
  const tomorrow = tomorrowDateString(now, resolveRegionTimezone(beaches));
  const day = summary.days.find((candidate) => candidate.dateString === tomorrow);
  if (!day || day.topBeaches.length === 0) return null;
  return { tomorrow, top: day.topBeaches.slice(0, LANDING_TOMORROW_CARD_LIMIT) };
}

/** Tomorrow's date and the beaches that get a card, so the route reads rows for those only. */
export function rankTomorrowBeaches(
  inputs: TomorrowInputs,
): { tomorrow: string; beachIds: string[] } | null {
  const ranked = tomorrowTopBeaches(inputs);
  if (!ranked) return null;
  return { tomorrow: ranked.tomorrow, beachIds: ranked.top.map((beach) => beach.id) };
}

/**
 * The height the beach page's day strip shows for `date`: the same function,
 * options and label rule as `HorizonStrip` for a signed-out visitor. Null when
 * the strip has no such day or reads Flat.
 */
export function stripDayLabel(
  rows: EnhancedForecastEntity[],
  beach: Beach,
  timezone: string | undefined,
  date: string,
): string | null {
  const day = aggregateDayForecasts(rows, beach, { maxDays: 12, timezone, skillLevel: null })
    .find((candidate) => candidate.fullDate === date);
  if (!day) return null;
  const label = day.headlineLabel ?? formatWaveRange(day.minHeight, day.maxHeight);
  return label === "Flat" ? null : spacedFeet(label);
}

/**
 * Tomorrow's ranked beaches for one region, from the cached /forecast summary.
 *
 * The summary only picks and orders the beaches. Its heights are a day
 * average, which disagreed with the beach page's strip on 7 of 32 cards
 * (measured 2026-12-03), so each height comes in through
 * `heightLabelByBeachId` from that beach's own rows. No rating label and no
 * best window, for the same reason. A beach with no label shows none.
 */
export function buildTomorrowCards({
  summary,
  beaches,
  photoByBeachId,
  heightLabelByBeachId,
  now,
}: TomorrowInputs & {
  photoByBeachId: ReadonlyMap<string, string>;
  heightLabelByBeachId: ReadonlyMap<string, string>;
}): LandingTomorrowCard[] {
  const ranked = tomorrowTopBeaches({ summary, beaches, now });
  if (!ranked) return [];

  const beachById = new Map(beaches.map((beach) => [beach.id, beach]));

  return ranked.top.map((rankedBeach) => {
    const beach = beachById.get(rankedBeach.id);
    return {
      beachId: rankedBeach.id,
      name: rankedBeach.name,
      city: beach?.city ?? null,
      href: hrefFor(beach),
      photoUrl: photoByBeachId.get(rankedBeach.id) ?? null,
      waveHeightLabel: heightLabelByBeachId.get(rankedBeach.id) ?? null,
    };
  });
}

// The strip writes "4-5ft"; the card writes "4-5 ft".
function spacedFeet(label: string): string {
  return label.replace(/ft$/, " ft");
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
    waveHeightLabel: null,
  }));
}
