/**
 * Intent Content Templates
 *
 * Generates page content (title, heading, intro, meta description) for intent pages
 * using smart templates that inject real data from the database.
 */

import type { CityMetadata } from "@/types/location";
import type { WaterTempSource } from "@/types/forecast";
import type { SurfIntentSlug } from "@/lib/data/surf-spots";
import { getClimateZone } from "@/lib/seo/regional-surf-data";
import { MAX_TITLE_LENGTH_BEFORE_SUFFIX, truncateTitleForSEO } from "@/lib/seo/meta";
import { truncateMetaDescription } from "@/lib/utils/seo-utils";
import { WATER_TEMP_SOURCE_OVERVIEW } from "@/lib/seo/water-temp-source-copy";
import { describeWaterFeel } from "@/lib/utils/wetsuit-utils";
import { getCitySeoName } from "@/lib/seo/city-slug-utils";

export interface IntentPageContent {
  title: string;
  heading: string;
  intro: string;
  metaDescription: string;
}

interface ContentTemplateArgs {
  cityName: string;
  stateName: string;
  stateSlug: string;
  totalBeaches: number;
  beginnerCount: number;
  intermediateCount: number;
  advancedCount: number;
  topSpotNames: string;
  allSpotNames: string[];
  tideData?: { nextTideType?: string | null; nextTideTime?: string | null; nextTideHeight?: string | null } | null;
  waterTempData?: { currentTemp?: number | null; source?: WaterTempSource | null } | null;
  /** Names of the beginner beaches the page body lists; title and description count these when present. */
  beginnerSpotNames?: string[] | null;
  /** Names of the longboard beaches the page body lists; an empty array means the page shows its empty state. */
  longboardSpotNames?: string[] | null;
}

/**
 * Build the page content for an intent page using smart templates.
 *
 * @param intent - The intent type (beginner, least-crowded, etc.)
 * @param metadata - City metadata from the database
 * @param dynamicData - Optional dynamic data (e.g., tide data)
 * @returns Content object with title, heading, intro, and metaDescription
 */
export function buildIntentPageContent(
  intent: SurfIntentSlug,
  metadata: CityMetadata,
  dynamicData?: {
    tideData?: { nextTideType?: string | null; nextTideTime?: string | null; nextTideHeight?: string | null } | null;
    waterTempData?: ContentTemplateArgs["waterTempData"];
    beginnerSpotNames?: string[] | null;
    longboardSpotNames?: string[] | null;
  }
): IntentPageContent {
  const args: ContentTemplateArgs = {
    cityName: metadata.cityName,
    stateName: metadata.stateName,
    stateSlug: metadata.state.toLowerCase(),
    totalBeaches: metadata.totalBeaches,
    beginnerCount: metadata.beginnerCount,
    intermediateCount: metadata.intermediateCount,
    advancedCount: metadata.advancedCount,
    topSpotNames: metadata.beaches
      .slice(0, 3)
      .map((b) => b.name)
      .join(", "),
    allSpotNames: metadata.beaches.map((b) => b.name),
    tideData: dynamicData?.tideData ?? null,
    waterTempData: dynamicData?.waterTempData ?? null,
    beginnerSpotNames: dynamicData?.beginnerSpotNames ?? null,
    longboardSpotNames: dynamicData?.longboardSpotNames ?? null,
  };

  const templates = getIntentTemplates(args);
  const content = templates[intent];
  const seoCityName = getCitySeoName(metadata.cityName, metadata.state);
  if (seoCityName === metadata.cityName) return content;

  return {
    ...content,
    title: truncateTitleForSEO(content.title.replace(metadata.cityName, seoCityName)),
    metaDescription: truncateMetaDescription(
      content.metaDescription.replace(metadata.cityName, seoCityName)
        .replace(`${seoCityName}, ${metadata.stateName}`, seoCityName)
    ),
  };
}

/**
 * Get content templates for all intents using the provided args.
 */
function getIntentTemplates(
  args: ContentTemplateArgs
): Record<SurfIntentSlug, IntentPageContent> {
  const { cityName, stateName, stateSlug, totalBeaches, beginnerCount, topSpotNames, tideData, waterTempData, beginnerSpotNames, longboardSpotNames } = args;
  // Note: advancedCount, intermediateCount, and allSpotNames are available for future template enhancements

  // Conditional intro text for cities with no beginner spots
  const beginnerIntro =
    beginnerCount > 0
      ? `${cityName} has ${totalBeaches} breaks along the ${stateName} coast. ${beginnerCount} of those have gentle enough sandbars and small enough crowds for learning. Start at ${topSpotNames} and work your way up as you get comfortable reading the lineup.`
      : `${cityName} is known for more challenging waves suited to experienced surfers. While dedicated beginner spots are limited, the area offers ${totalBeaches} breaks including ${topSpotNames}. Consider visiting during smaller swells or checking nearby cities for more forgiving conditions.`;

  const leastCrowdedIntro = `When ${cityName} lineups stack up, knowing a backup changes everything. These ${totalBeaches} breaks range from tucked-away reef passes to underrated sandbars that stay empty even on weekend south pulses.`;

  const tideIntro = `A foot of tide swing can shut down one break and light up another in ${cityName}. These ${totalBeaches} spots all respond differently - some need the low to expose the bar, others clean up on a rising mid.`;

  const waterTempIntro = (() => {
    const zone = getClimateZone(stateSlug);
    switch (zone) {
      case "tropical":
        if (stateSlug === "pr") {
          return `${cityName} sits in the Caribbean sweet spot — water temps hold in the upper 70s to low 80s year-round. NW groundswells charge the west coast from November through March, while trade wind swell keeps the east coast alive the rest of the year. A rash guard is all you need; use this guide to track swell windows and pick your side of the island.`;
        }
        return `${cityName} stays warm year-round with water temps rarely dipping below the mid-70s. A rashguard handles most sessions, and reef booties are more important than neoprene here. Use this guide to plan around trade wind shifts and seasonal swell patterns.`;
      case "warm-atlantic":
        return `${cityName} water stays swimmable most of the year, but winter cold fronts can drop temps fast. Hurricane season brings the warmest water alongside the best waves. This guide helps you pick the right rubber for each season.`;
      case "cold-pacific":
        return `${cityName} water runs cold year-round - you'll want a thick wetsuit even in summer. The upside: powerful swells, uncrowded lineups, and dramatic coastline. Use this guide to stay warm and surf longer.`;
      case "temperate-pacific":
        return `Pack the right rubber and you'll extend your sessions in ${cityName} by an hour. Temps swing from upwelling lows to summer peaks, and the difference between a 3/2 and a 4/3 day can come overnight.`;
      case "cold-atlantic":
        return `${cityName} water temps swing dramatically with the seasons - from frigid winter surf requiring full hooded suits to warm summer sessions in trunks or a spring suit. This guide helps you gear up right for every month.`;
    }
  })();

  const longboardCount = longboardSpotNames?.length ?? totalBeaches;
  const longboardSpotNamesText = longboardSpotNames ? longboardSpotNames.slice(0, 3).join(", ") : topSpotNames;
  const longboardIntro = `${cityName} delivers the kind of mellow walls that make nine-footers purr. ${longboardCount === 1 ? "This break offers" : `These ${longboardCount} breaks offer`} long shoulders, patient sections, and enough face to cross-step without rushing.`;

  const dawnPatrolIntro = `First light in ${cityName} means glass, empty peaks, and the best conditions of the day before thermal onshores build. These ${totalBeaches} spots are worth the 5am alarm.`;

  const sunsetIntro = `After-work glass-offs in ${cityName} can rival dawn patrol on good days. Afternoon thermals die, the crowd thins, and these ${totalBeaches} west-facing breaks catch the last clean sets of the day.`;

  const currentYear = new Date().getFullYear();
  const listedBeginnerSpots = beginnerSpotNames && beginnerSpotNames.length > 0 ? beginnerSpotNames : null;
  const spotCount = listedBeginnerSpots
    ? listedBeginnerSpots.length
    : beginnerCount > 0 ? beginnerCount : totalBeaches;
  const beginnerSpotNamesText = listedBeginnerSpots ? listedBeginnerSpots.slice(0, 3).join(", ") : topSpotNames;
  const DATA_FRESHNESS_SUFFIX = "Updated hourly with live buoy data.";
  const waterTempSource = waterTempData?.source;
  const waterTempSourceDescription =
    waterTempSource === "ndbc" ? "From a nearby NOAA buoy."
      : waterTempSource === "coops" ? "From a nearby NOAA station."
      : waterTempSource === "ioos" ? "From a nearby water sensor."
      : waterTempSource === "latitude" ? "Seasonal estimate."
      : "Source not on record.";
  const spotNoun = (n: number) => n === 1 ? "spot" : "spots";
  const breakNoun = (n: number) => n === 1 ? "break" : "breaks";
  const roundedWaterTemp =
    waterTempData?.currentTemp != null
      ? Math.round(waterTempData.currentTemp)
      : null;
  // Google keeps a title for days, so tide titles and descriptions name no tide
  // time or height; the page body shows the live ones.
  const hasTideTimes = Boolean(tideData?.nextTideType && tideData?.nextTideTime);
  const tideTitleTail = " Tide Chart Today: High & Low Tide Times";
  // Measure the name the title shows: buildIntentPageContent adds the state to shared city names.
  const tideTitle =
    `${getCitySeoName(cityName, stateSlug)}${tideTitleTail}`.length <= MAX_TITLE_LENGTH_BEFORE_SUFFIX
      ? `${cityName}${tideTitleTail}`
      : `${cityName} Tide Chart Today`;

  return {
    beginner: {
      title: truncateTitleForSEO(
        listedBeginnerSpots?.length === 1
          ? `Beginner Surf in ${cityName}: ${listedBeginnerSpots[0]} (${currentYear})`
          : `${spotCount} Best Beginner Surf Spots in ${cityName} (${currentYear})`
      ),
      heading: `Beginner-friendly waves in ${cityName}`,
      intro: beginnerIntro,
      metaDescription: truncateMetaDescription(
        `${spotCount} beginner-friendly surf ${spotNoun(spotCount)} in ${cityName}, ${stateName}. Skill ratings, wave size & crowd levels at ${beginnerSpotNamesText}. ${DATA_FRESHNESS_SUFFIX}`
      ),
    },
    "least-crowded": {
      title: truncateTitleForSEO(
        `${totalBeaches} Least Crowded Surf Spots in ${cityName} (${currentYear})`
      ),
      heading: `Least crowded surf spots in ${cityName}`,
      intro: leastCrowdedIntro,
      metaDescription: truncateMetaDescription(
        `${totalBeaches} uncrowded surf ${spotNoun(totalBeaches)} in ${cityName}, ${stateName} ranked by real crowd data. Best times to paddle out at ${topSpotNames}. ${DATA_FRESHNESS_SUFFIX}`
      ),
    },
    tide: {
      title: truncateTitleForSEO(
        hasTideTimes
          ? tideTitle
          : `${cityName} Tide Charts Today | ${totalBeaches} Surf Spots`
      ),
      heading: `Tide conditions for ${cityName} surf spots`,
      intro: tideIntro,
      // The page shows predicted tides ("Not live water levels"), so the
      // "live buoy data" suffix stays off both descriptions. With no tide
      // series the page shows no times, so that description names none.
      metaDescription: truncateMetaDescription(
        hasTideTimes
          ? `${cityName}, ${stateName} tide chart with high and low tide times for the next 7 days. Covers ${totalBeaches} ${breakNoun(totalBeaches)} including ${topSpotNames}.`
          : `${cityName}, ${stateName} tide charts for ${totalBeaches} surf ${spotNoun(totalBeaches)} including ${topSpotNames}. Pick a break for its tide and surf forecast.`
      ),
    },
    "water-temp": {
      title: truncateTitleForSEO(
        roundedWaterTemp != null
          ? `${cityName} Water Temperature Today: ${roundedWaterTemp}°F`
          : `${cityName} Water Temperature Today | Wetsuit Guide`
      ),
      heading: `${cityName} water temperature today`,
      intro: waterTempIntro,
      metaDescription: truncateMetaDescription(
        roundedWaterTemp != null
          ? `${cityName} water temperature today is ${roundedWaterTemp}°F, so it's ${describeWaterFeel(roundedWaterTemp)}. ${waterTempSourceDescription} Wetsuit guide, per-beach temps & surf report links.`
          : `${cityName} water temperature and wetsuit guide. ${WATER_TEMP_SOURCE_OVERVIEW}`
      ),
    },
    longboard: {
      title: truncateTitleForSEO(
        longboardCount === 0
          ? `Longboard Surf in ${cityName}`
          : longboardSpotNames?.length === 1
            ? `Longboard Surf in ${cityName}: ${longboardSpotNames[0]}`
            : `${longboardCount} Longboard Waves in ${cityName} | Mellow Points & Beach Breaks`
      ),
      heading: `Longboard-friendly waves in ${cityName}`,
      intro: longboardIntro,
      metaDescription: truncateMetaDescription(
        longboardCount === 0
          ? `No longboard-friendly spots listed in ${cityName}, ${stateName} yet. Explore other surf spots in ${cityName} on the map.`
          : `${longboardCount} longboard-friendly ${spotNoun(longboardCount)} in ${cityName}, ${stateName} with mellow waves and long shoulders at ${longboardSpotNamesText}. ${DATA_FRESHNESS_SUFFIX}`
      ),
    },
    "dawn-patrol": {
      title: truncateTitleForSEO(
        `Best Time to Surf ${cityName}: ${totalBeaches} Dawn Patrol Spots`
      ),
      heading: `Dawn patrol surfing in ${cityName}`,
      intro: dawnPatrolIntro,
      metaDescription: truncateMetaDescription(
        `Best time to surf ${cityName}, ${stateName} today — dawn patrol conditions and wind forecasts at ${totalBeaches} ${breakNoun(totalBeaches)} including ${topSpotNames}. ${DATA_FRESHNESS_SUFFIX}`
      ),
    },
    sunset: {
      title: truncateTitleForSEO(
        `Sunset Surf ${cityName}: Golden Hour at ${totalBeaches} Spots`
      ),
      heading: `Sunset sessions in ${cityName}`,
      intro: sunsetIntro,
      metaDescription: truncateMetaDescription(
        `Sunset surf sessions in ${cityName}, ${stateName}: golden hour conditions at ${totalBeaches} ${spotNoun(totalBeaches)} including ${topSpotNames} as winds die. ${DATA_FRESHNESS_SUFFIX}`
      ),
    },
  };
}
