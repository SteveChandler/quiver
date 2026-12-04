import { formatInTimeZone } from "date-fns-tz";

import { getBeachHrefSafe } from "@/lib/utils/beach-url-utils";
import type { ConditionTier } from "@/lib/utils/condition-tier-utils";
import { enrichDaySummaries } from "@/lib/utils/enriched-day-summary";
import {
  aggregateDayForecasts,
  formatWaveRange,
  getTierLabel,
} from "@/lib/utils/horizon-strip-utils";
import {
  resolveRegionTimezone,
  type RegionalForecastSummary,
} from "@/lib/utils/regional-forecast-utils";
import { capitalize } from "@/lib/utils/text-utils";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

import {
  LANDING_TOMORROW_CARD_LIMIT,
  type LandingTomorrowCard,
  type LandingTomorrowTier,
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

/** One strip day's values for a card, all from the same `DaySummary`. */
export interface StripDayValues {
  waveHeightLabel: string | null;
  tier: LandingTomorrowTier;
  tierLabel: string;
  bestWindowLabel: string | null;
  /** The strip's score, used only to order the cards. */
  score: number;
}

// getTierLabel gives "FAIR conditions"; the card writes "Fair".
function tierWord(tier: ConditionTier): string {
  const word = getTierLabel(tier).split(" ")[0];
  return word.charAt(0) + word.slice(1).toLowerCase();
}

/**
 * The values the beach page shows a signed-out visitor for `date`: the strip's
 * height and tier (`HorizonStrip`) and the "Best:" slot (`BestDayHero`), from
 * one `aggregateDayForecasts` call with the strip's options. Null when the
 * strip has no such day. A Flat height and a day with no best hour give null
 * for that field only. The beach page writes "Best: Morning" when a day has no
 * best hour; the card leaves the window out in place of that default.
 */
export function stripDayValues(
  rows: EnhancedForecastEntity[],
  beach: Beach,
  timezone: string | undefined,
  date: string,
): StripDayValues | null {
  const day = aggregateDayForecasts(rows, beach, { maxDays: 12, timezone, skillLevel: null })
    .find((candidate) => candidate.fullDate === date);
  if (!day) return null;
  const height = day.headlineLabel ?? formatWaveRange(day.minHeight, day.maxHeight);
  const [enriched] = enrichDaySummaries([day], rows, beach, timezone ?? beach.timezone);
  const slot = day.bestTime ? enriched.bestTimeSlot : null;
  return {
    waveHeightLabel: height === "Flat" ? null : spacedFeet(height),
    tier: day.tier,
    tierLabel: tierWord(day.tier),
    bestWindowLabel: slot ? capitalize(slot) : null,
    score: day.score,
  };
}

/**
 * Tomorrow's ranked beaches for one region, from the cached /forecast summary.
 *
 * The summary only picks the beaches. Its heights are a day average, which
 * disagreed with the beach page's strip on 7 of 32 cards (measured
 * 2026-12-03), so every value on a card comes in through `stripDayByBeachId`
 * from that beach's own rows, never from the summary. The cards are ordered by
 * the strip's score, so the chip colours follow the order; a beach with no
 * strip day shows name and photo only and goes last.
 */
export function buildTomorrowCards({
  summary,
  beaches,
  photoByBeachId,
  stripDayByBeachId,
  now,
}: TomorrowInputs & {
  photoByBeachId: ReadonlyMap<string, string>;
  stripDayByBeachId: ReadonlyMap<string, StripDayValues>;
}): LandingTomorrowCard[] {
  const ranked = tomorrowTopBeaches({ summary, beaches, now });
  if (!ranked) return [];

  const beachById = new Map(beaches.map((beach) => [beach.id, beach]));

  const cards = ranked.top.map((rankedBeach) => {
    const beach = beachById.get(rankedBeach.id);
    const day = stripDayByBeachId.get(rankedBeach.id);
    return {
      score: day?.score ?? null,
      card: {
        beachId: rankedBeach.id,
        name: rankedBeach.name,
        city: beach?.city ?? null,
        href: hrefFor(beach),
        photoUrl: photoByBeachId.get(rankedBeach.id) ?? null,
        waveHeightLabel: day?.waveHeightLabel ?? null,
        tier: day?.tier ?? null,
        tierLabel: day?.tierLabel ?? null,
        bestWindowLabel: day?.bestWindowLabel ?? null,
      },
    };
  });

  // Array.prototype.sort is stable.
  return cards
    .sort((a, b) => {
      if (a.score === null || b.score === null) {
        return (a.score === null ? 1 : 0) - (b.score === null ? 1 : 0);
      }
      return b.score - a.score;
    })
    .map(({ card }) => card);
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
    tier: null,
    tierLabel: null,
    bestWindowLabel: null,
  }));
}
