/**
 * Forecast Hub Utilities
 *
 * Shared data-fetching logic for regional forecast summaries.
 * Used by the /forecast hub page and the landing page conditions snapshot.
 *
 * @module lib/utils/forecast-hub-utils
 */

import {
  FORECAST_REGIONS,
  type ForecastRegion,
} from "@/lib/data/forecast-regions";
import {
  aggregateRegionalForecast,
  getBeachesForRegion,
  type RegionalForecastSummary,
} from "@/lib/utils/regional-forecast-utils";
import { buildSurfWindowRecommendations } from "@/lib/recommendations/surf-window-recommendations";
import {
  buildRegionalMajorEventHoldCandidates,
  sanitizeRegionalForecastForMajorEventHold,
} from "@/lib/recommendations/major-event-hold/adapters/regional";
import { evaluateMajorEventHoldCandidates } from "@/lib/recommendations/major-event-hold/service";
import { getBatchFreshForecastsFromCache } from "@/lib/utils/forecast-service-utils";
import { getBeachByIdFromDb, getBeachesFromDb } from "@/lib/services/beach-query-service";
import { getSpotSurfReportPublicForSharedCache } from "@/lib/services/spot-surf-report-service";
import {
  compareBeachPageCalls,
  selectBeachPageHeadline,
  type BeachPageHeadline,
} from "@/lib/utils/beach-page-headline";
import type { ScoreLabel } from "@/lib/utils/score-color-utils";
import { getBeachHrefSafe } from "@/lib/utils/beach-url-utils";
import { calculateDistanceInMiles } from "@/lib/utils/distance-utils";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { withApprovedPhotos } from "@/lib/supabase/query-builders";
import { rankBeaches } from "@/lib/recommendations/selection";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type { SurfWindowRecommendation } from "@/types/session-intelligence";
import { unstable_cache } from "next/cache";
import { unstable_rethrow } from "next/navigation";

const REGIONAL_FORECAST_REVALIDATE_SECONDS = 900;

interface RegionalForecastPageData {
  beaches: Beach[];
  summary: RegionalForecastSummary;
}

interface SerializedRegionalForecastPageData {
  beaches: Beach[];
  summary: Omit<
    RegionalForecastSummary,
    "generatedAt" | "days" | "bestDay" | "upcomingSwells"
  > & {
    generatedAt: string;
    days: Array<Omit<RegionalForecastSummary["days"][number], "date"> & { date: string }>;
    bestDay: Omit<RegionalForecastSummary["bestDay"], "date"> & { date: string };
    upcomingSwells: Array<
      Omit<
        RegionalForecastSummary["upcomingSwells"][number],
        "startDate" | "peakDate" | "endDate"
      > & {
        startDate: string;
        peakDate: string;
        endDate: string;
      }
    >;
  };
}

/**
 * Get regional forecast summaries for all regions.
 *
 * Fetches beaches for each region, retrieves cached forecasts in batches,
 * and aggregates into regional summaries.
 *
 * @param beaches - Optional pre-fetched beach array. If not provided, will fetch beaches internally.
 */
interface GetRegionalSummariesOptions {
  now?: Date;
  baseUrl?: string;
  includeBestSurfWindows?: boolean;
  includePhotos?: boolean;
  profileExperience?: unknown;
}

async function applyRegionalMajorEventHold(
  summary: RegionalForecastSummary,
  profileExperience: unknown,
): Promise<RegionalForecastSummary> {
  const candidates = buildRegionalMajorEventHoldCandidates(summary);
  const hasPositiveRecommendation =
    summary.days.some((day) => day.topBeaches.length > 0) ||
    (summary.bestSurfWindows?.length ?? 0) > 0 ||
    summary.beachConditions.length > 0;
  const decisions = await evaluateMajorEventHoldCandidates({
    candidates:
      candidates.length === 0 && hasPositiveRecommendation
        ? [null]
        : candidates,
    profileExperience,
    applyWaterQualityHolds: true,
  });
  return sanitizeRegionalForecastForMajorEventHold(
    summary,
    candidates,
    decisions,
  );
}

export async function getRegionalSummaries(
  beaches?: Beach[],
  options: GetRegionalSummariesOptions = {}
): Promise<Record<string, RegionalForecastSummary>> {
  const regions = Object.values(FORECAST_REGIONS);
  const summaries: Record<string, RegionalForecastSummary> = {};

  // Fetch all beaches once if not provided
  let allBeaches: Beach[];
  if (beaches) {
    allBeaches = beaches;
  } else {
    const beachesResult = await getBeachesFromDb();
    if (!beachesResult.success || !beachesResult.data) {
      console.error("Failed to fetch beaches for forecast hub");
      return summaries;
    }
    allBeaches = beachesResult.data;
  }

  const safeBeaches = await rankBeaches(allBeaches, {
    asOf: options.now,
    compare: () => 0,
  });

  // Collect all beach IDs across all regions for batch fetch
  const allBeachIds = new Set<string>();
  const regionBeachesMap = new Map<string, Beach[]>();

  for (const region of regions) {
    const regionBeaches = getBeachesForRegion(region, safeBeaches);
    regionBeachesMap.set(region.slug, regionBeaches);
    regionBeaches.forEach((beach) => allBeachIds.add(beach.id));
  }

  // Batch fetch all forecasts at once (2 queries total instead of N*2)
  const forecastMap = await getBatchFreshForecastsFromCache(
    Array.from(allBeachIds),
    168 // 7 days in hours
  );

  // Build summaries for each region
  for (const region of regions) {
    const regionBeaches = regionBeachesMap.get(region.slug) || [];

    // Filter forecast map to only this region's beaches
    const regionForecastMap = new Map<string, EnhancedForecastEntity[]>();
    for (const beach of regionBeaches) {
      const result = forecastMap.get(beach.id);
      if (result && result.forecasts.length > 0) {
        regionForecastMap.set(beach.id, result.forecasts);
      }
    }

    // Aggregate into regional summary
    const selectionNow = options.now ?? new Date();
    const summary = aggregateRegionalForecast(
      region,
      regionBeaches,
      regionForecastMap,
      { now: selectionNow }
    );
    summary.generatedAt = selectionNow;
    if (options.includeBestSurfWindows !== false) {
      summary.bestSurfWindows = buildBestSurfWindowsForRegion(
        regionBeaches,
        regionForecastMap,
        { ...options, now: selectionNow },
      );
    }
    summaries[region.slug] = await applyRegionalMajorEventHold(
      summary,
      options.profileExperience ?? null,
    );
  }

  // Attach one approved photo per region (from the region's highest-scored
  // beach). Single batched query across all regions keeps the cost flat.
  if (options.includePhotos !== false) {
    await attachRegionPhotos(summaries);
  }

  return summaries;
}

async function resolveBeaches(beaches?: Beach[]): Promise<Beach[] | null> {
  if (beaches) return beaches;

  const beachesResult = await getBeachesFromDb();
  if (!beachesResult.success || !beachesResult.data) {
    console.error("Failed to fetch beaches for forecast hub");
    return null;
  }

  return beachesResult.data;
}

function buildBestSurfWindowsForRegion(
  regionBeaches: Beach[],
  regionForecastMap: Map<string, EnhancedForecastEntity[]>,
  options: GetRegionalSummariesOptions
): SurfWindowRecommendation[] {
  const groups = regionBeaches
    .map((beach) => ({
      beach,
      forecasts: regionForecastMap.get(beach.id) ?? [],
    }))
    .filter((group) => group.forecasts.length > 0);
  return buildSurfWindowRecommendations(groups, {
    maxRecommendations: groups.length,
    maxWindowsPerBeach: 1,
    now: options.now,
    baseUrl: options.baseUrl,
  }).recommendations;
}

export function createEmptyRegionalSummary(
  region: ForecastRegion
): RegionalForecastSummary {
  const generatedAt = new Date();
  const bestDay = {
    date: generatedAt,
    dateString: "",
    dayOfWeek: "",
    score: 0,
    avgWaveHeight: 0,
    waveRange: [0, 0] as [number, number],
    dominantWindDirection: "",
    windConditions: "unknown" as const,
    bestTimeSlot: "morning" as const,
    topBeaches: [],
    beachesWithGoodConditions: 0,
  };

  return {
    region,
    generatedAt,
    sourceDataUpdatedAt: null,
    days: [],
    bestDay,
    upcomingSwells: [],
    beachConditions: [],
    bestSurfWindows: [],
    recommendationAvailability: {
      state: "none",
      reasonCode: "hold_state_unavailable",
      holdEpoch: "hold-state-unavailable",
    },
    photoUrl: null,
    photoBeachName: null,
    secondaryPhotoUrl: null,
    secondaryPhotoBeachName: null,
    stats: {
      totalBeaches: 0,
      beachesWithData: 0,
      avgRegionScore: 0,
    },
  };
}

/**
 * Get a full forecast summary for one region only.
 *
 * The /forecast hub uses this path after resolving the active region so a
 * single page request does not aggregate every Quiver forecast region.
 */
export async function getRegionalSummary(
  region: ForecastRegion,
  beaches?: Beach[],
  options: GetRegionalSummariesOptions = {}
): Promise<RegionalForecastSummary> {
  const allBeaches = await resolveBeaches(beaches);
  if (!allBeaches) {
    return createEmptyRegionalSummary(region);
  }

  const safeBeaches = await rankBeaches(allBeaches, {
    asOf: options.now,
    compare: () => 0,
  });
  const regionBeaches = getBeachesForRegion(region, safeBeaches);
  if (regionBeaches.length === 0) {
    return createEmptyRegionalSummary(region);
  }

  const beachIds = regionBeaches.map((beach) => beach.id);
  const forecastMap = await getBatchFreshForecastsFromCache(beachIds, 168);
  const regionForecastMap = new Map<string, EnhancedForecastEntity[]>();

  for (const beach of regionBeaches) {
    const result = forecastMap.get(beach.id);
    if (result && result.forecasts.length > 0) {
      regionForecastMap.set(beach.id, result.forecasts);
    }
  }

  const selectionNow = options.now ?? new Date();
  const summary = aggregateRegionalForecast(
    region,
    regionBeaches,
    regionForecastMap,
    { now: selectionNow }
  );
  summary.generatedAt = selectionNow;

  if (options.includeBestSurfWindows !== false) {
    summary.bestSurfWindows = buildBestSurfWindowsForRegion(
      regionBeaches,
      regionForecastMap,
      { ...options, now: selectionNow }
    );
  }

  const policyFilteredSummary = await applyRegionalMajorEventHold(
    summary,
    options.profileExperience ?? null,
  );

  if (options.includePhotos !== false) {
    await attachRegionPhotos({ [region.slug]: policyFilteredSummary });
  }

  return policyFilteredSummary;
}

const loadRegionalForecastPageData = unstable_cache(
  async (regionSlug: string): Promise<string> => {
    const region = FORECAST_REGIONS[regionSlug];
    if (!region) {
      throw new Error(`Unknown forecast region: ${regionSlug}`);
    }

    const beachesResult = await getBeachesFromDb();
    if (!beachesResult.success || !beachesResult.data) {
      throw new Error(`Unable to load beaches for forecast region: ${regionSlug}`);
    }

    const beaches = getBeachesForRegion(region, beachesResult.data);
    if (beaches.length === 0) {
      throw new Error(`No beaches found for forecast region: ${regionSlug}`);
    }

    const summary = await getRegionalSummary(region, beaches, {
      includeBestSurfWindows: true,
    });

    return JSON.stringify({ beaches, summary });
  },
  ["regional-forecast-page-data"],
  {
    revalidate: REGIONAL_FORECAST_REVALIDATE_SECONDS,
    tags: ["regional-forecast-pages"],
  },
);

/**
 * Cache the shared regional payload without caching viewer-specific auth state.
 * Dates are revived explicitly because the data cache persists JSON.
 */
export async function getCachedRegionalForecastPageData(
  region: ForecastRegion,
): Promise<RegionalForecastPageData> {
  const payload = await loadRegionalForecastPageData(region.slug);
  const parsed = JSON.parse(payload) as SerializedRegionalForecastPageData;

  return {
    beaches: parsed.beaches,
    summary: {
      ...parsed.summary,
      region,
      generatedAt: new Date(parsed.summary.generatedAt),
      days: parsed.summary.days.map((day) => ({
        ...day,
        date: new Date(day.date),
      })),
      bestDay: {
        ...parsed.summary.bestDay,
        date: new Date(parsed.summary.bestDay.date),
      },
      upcomingSwells: parsed.summary.upcomingSwells.map((event) => ({
        ...event,
        startDate: new Date(event.startDate),
        peakDate: new Date(event.peakDate),
        endDate: new Date(event.endDate),
      })),
    },
  };
}

/**
 * The /forecast hub's summary for its active region. The cached regional payload throws when beaches can't
 * load or a region has none; the hub renders an empty summary instead, as it did before it read the cache.
 * The catch stays outside unstable_cache so a transient failure isn't cached for the whole window.
 */
export async function getHubRegionalSummary(
  region: ForecastRegion,
): Promise<RegionalForecastSummary> {
  try {
    return (await getCachedRegionalForecastPageData(region)).summary;
  } catch (error) {
    console.warn(
      `[forecast hub] regional summary unavailable for ${region.slug}; rendering it empty:`,
      error instanceof Error ? error.message : error,
    );
    return createEmptyRegionalSummary(region);
  }
}

/**
 * Attach representative approved photos to each region summary (mutates in place).
 *
 * Picks the top TWO scoring beaches per region so the hero backdrop
 * (`photoUrl`) and the hero polaroid inset (`secondaryPhotoUrl`) render
 * different images. Batch-fetches approved photos for every candidate in a
 * single Supabase query. Beach-level failures never throw; regions without
 * any approved photo simply retain null fields.
 */
async function attachRegionPhotos(
  summaries: Record<string, RegionalForecastSummary>
): Promise<void> {
  // For each beach id, remember which region(s) want it and at which rank
  // (0 = primary, 1 = secondary). A single beach can legitimately be the
  // primary pick for region A and the secondary for region B.
  type Role = "primary" | "secondary";
  const beachAssignments = new Map<
    string,
    Array<{ slug: string; role: Role }>
  >();
  const beachIdToName = new Map<string, string>();

  for (const [slug, summary] of Object.entries(summaries)) {
    const top = summary.beachConditions[0];
    const second = summary.beachConditions[1];
    if (top) {
      const list = beachAssignments.get(top.beachId) ?? [];
      list.push({ slug, role: "primary" });
      beachAssignments.set(top.beachId, list);
      beachIdToName.set(top.beachId, top.beachName);
    }
    if (second && second.beachId !== top?.beachId) {
      const list = beachAssignments.get(second.beachId) ?? [];
      list.push({ slug, role: "secondary" });
      beachAssignments.set(second.beachId, list);
      beachIdToName.set(second.beachId, second.beachName);
    }
  }

  if (beachAssignments.size === 0) return;

  try {
    const supabase = createSupabaseServiceRoleClient();
    const baseQuery = supabase
      .from("beach_photos")
      .select("beach_id, image_url")
      .in("beach_id", Array.from(beachAssignments.keys()))
      .order("fetched_at", { ascending: false });
    const { data: photos } = await withApprovedPhotos(baseQuery);
    if (!Array.isArray(photos) || photos.length === 0) return;

    // Keep the first (most recent) approved photo per beach.
    const firstPhotoByBeach = new Map<string, string>();
    for (const p of photos) {
      if (!firstPhotoByBeach.has(p.beach_id)) {
        firstPhotoByBeach.set(p.beach_id, p.image_url);
      }
    }

    for (const [beachId, url] of firstPhotoByBeach.entries()) {
      const assignments = beachAssignments.get(beachId);
      if (!assignments) continue;
      const beachName = beachIdToName.get(beachId) ?? null;
      for (const { slug, role } of assignments) {
        const summary = summaries[slug];
        if (!summary) continue;
        if (role === "primary") {
          summary.photoUrl = url;
          summary.photoBeachName = beachName;
        } else {
          summary.secondaryPhotoUrl = url;
          summary.secondaryPhotoBeachName = beachName;
        }
      }
    }
  } catch (err) {
    console.error("Failed to attach region photos:", err);
  }
}

/**
 * Get the best region for today based on current conditions.
 */
export function getBestRegionToday(
  summaries: Record<string, RegionalForecastSummary>
): { region: ForecastRegion; summary: RegionalForecastSummary } | null {
  let bestRegion: ForecastRegion | null = null;
  let bestSummary: RegionalForecastSummary | null = null;
  let bestScore = 0;

  for (const [, summary] of Object.entries(summaries)) {
    // Use first day's score as "today" score
    const todayScore = summary.days[0]?.score || 0;

    if (todayScore > bestScore) {
      bestScore = todayScore;
      bestRegion = summary.region;
      bestSummary = summary;
    }
  }

  if (bestRegion && bestSummary) {
    return { region: bestRegion, summary: bestSummary };
  }

  return null;
}

/**
 * Find the closest region to the given coordinates.
 */
export function getClosestRegion(
  userCoords: { lat: number; lon: number }
): ForecastRegion | null {
  let closest: ForecastRegion | null = null;
  let minDistance = Infinity;

  for (const region of Object.values(FORECAST_REGIONS)) {
    const distance = calculateDistanceInMiles(userCoords, {
      lat: region.centerLat,
      lon: region.centerLon,
    });
    if (!isNaN(distance) && distance < minDistance) {
      minDistance = distance;
      closest = region;
    }
  }

  return closest;
}

/**
 * A single beach entry in the "Best Right Now" ranking.
 */
export interface TopBeachEntry {
  beachId: string;
  beachName: string;
  /** The beach page's general call word; null when the page shows none. */
  callLabel: ScoreLabel | null;
  /** The beach page's headline height, e.g. "2-3 ft". */
  waveHeight: string;
  /** When that height applies, as the beach page prints it. */
  timeLabel: string | null;
  regionName: string;
  href: string | null;
  slug: string | null;
  city: string | null;
  state: string | null;
  imageUrl: string | null;
  averageRating: number | null;
  skillLevel: string | null;
}

/** Page reads per batch; a cold region must not open a report read per beach at once. */
const BEACH_PAGE_READ_CONCURRENCY = 6;

/**
 * One beach's page headline, shared across requests for the regional window.
 * Reads the full beach row, as the beach page does. A failed read throws, so
 * the cache never keeps it; a page with no selected row caches null.
 */
const loadBeachPageHeadline = unstable_cache(
  async (beachId: string): Promise<BeachPageHeadline | null> => {
    const beachResult = await getBeachByIdFromDb(beachId);
    if (!beachResult.success || !beachResult.data) {
      throw new Error(`Beach ${beachId} read failed: ${beachResult.error ?? "no row"}`);
    }
    const beach = beachResult.data;
    return selectBeachPageHeadline(await getSpotSurfReportPublicForSharedCache(beach), beach);
  },
  ["forecast-hub-beach-page-headline"],
  {
    revalidate: REGIONAL_FORECAST_REVALIDATE_SECONDS,
    tags: ["regional-forecast-pages"],
  },
);

/** A failed beach read drops only that beach, and is logged. */
async function readBeachPageHeadline(beachId: string): Promise<BeachPageHeadline | null> {
  try {
    return await loadBeachPageHeadline(beachId);
  } catch (error) {
    unstable_rethrow(error);
    console.error("[getTopBeachesRightNow] Beach page read failed:", {
      beachId,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * Get the top beaches by their beach page's call.
 *
 * Candidates are the region's beaches that pass the viewer's holds. Each row
 * shows its beach page's call word, headline height and time, and the list
 * ranks by that call, so no row contradicts the page it links to.
 *
 * When userCoords are provided, filters to beaches from the closest region only.
 * Otherwise, returns top beaches across all regions.
 *
 * @param limit - Maximum number of beaches to return (default 5)
 * @param userCoords - Optional user coordinates to filter to closest region
 */
export async function getTopBeachesRightNow(
  limit: number = 5,
  userCoords?: { lat: number; lon: number } | null,
  profileExperience: unknown = null,
): Promise<TopBeachEntry[]> {
  // Fetch beaches once and pass to getRegionalSummaries to avoid double fetch
  const beachesResult = await getBeachesFromDb();
  if (!beachesResult.success || !beachesResult.data) {
    console.error("Failed to fetch beaches for top beaches");
    return [];
  }

  const allBeaches = beachesResult.data;

  // Build lookup from beach ID -> Beach for URL generation
  const beachMap = new Map<string, Beach>();
  for (const beach of allBeaches) {
    beachMap.set(beach.id, beach);
  }

  // Determine which summaries to pull beach conditions from
  let targetSummaries: RegionalForecastSummary[];

  if (userCoords) {
    const closestRegion = getClosestRegion(userCoords);
    if (closestRegion) {
      targetSummaries = [
        await getRegionalSummary(closestRegion, allBeaches, {
          includeBestSurfWindows: false,
          includePhotos: false,
          profileExperience,
        }),
      ];
    } else {
      const summaries = await getRegionalSummaries(allBeaches, {
        includeBestSurfWindows: false,
        includePhotos: false,
        profileExperience,
      });
      targetSummaries = Object.values(summaries);
    }
  } else {
    const summaries = await getRegionalSummaries(allBeaches, {
      includeBestSurfWindows: false,
      includePhotos: false,
      profileExperience,
    });
    targetSummaries = Object.values(summaries);
  }

  // Build lookup from beach ID -> region name
  const beachRegionMap = new Map<string, string>();
  for (const summary of targetSummaries) {
    for (const bc of summary.beachConditions) {
      beachRegionMap.set(bc.beachId, summary.region.name);
    }
  }

  // Flatten beach conditions from target summaries
  const beachConditions = targetSummaries.flatMap(
    (summary) => summary.beachConditions
  );

  if (beachConditions.length === 0) {
    return [];
  }

  // A parent region shares beaches with its sub-regions; read and list each beach once.
  const seenBeachIds = new Set<string>();
  const candidates = beachConditions.filter((bc) => {
    if (seenBeachIds.has(bc.beachId)) return false;
    seenBeachIds.add(bc.beachId);
    return true;
  });
  const resolved: Array<{ beachId: string; beachName: string; headline: BeachPageHeadline }> = [];
  for (let start = 0; start < candidates.length; start += BEACH_PAGE_READ_CONCURRENCY) {
    const batch = candidates.slice(start, start + BEACH_PAGE_READ_CONCURRENCY);
    const headlines = await Promise.all(batch.map((bc) => readBeachPageHeadline(bc.beachId)));
    batch.forEach((bc, index) => {
      const headline = headlines[index];
      if (headline) resolved.push({ beachId: bc.beachId, beachName: bc.beachName, headline });
    });
  }

  // Array sort is stable, so beaches with the same page call keep the region's order.
  const sorted = resolved
    .sort((a, b) => compareBeachPageCalls(a.headline, b.headline))
    .slice(0, limit);

  // Batch fetch approved photos for the top beaches
  const topBeachIds = sorted.map((bc) => bc.beachId);
  const photoMap = new Map<string, string>();
  try {
    const supabase = createSupabaseServiceRoleClient();
    const baseQuery = supabase
      .from("beach_photos")
      .select("beach_id, image_url")
      .in("beach_id", topBeachIds)
      .order("fetched_at", { ascending: false });
    const { data: photos } = await withApprovedPhotos(baseQuery);
    if (photos) {
      for (const photo of photos) {
        // Keep only the first (most recent) photo per beach
        if (!photoMap.has(photo.beach_id)) {
          photoMap.set(photo.beach_id, photo.image_url);
        }
      }
    }
  } catch (err) {
    console.error("Failed to fetch beach photos for top beaches:", err);
  }

  return sorted.map(({ headline, ...bc }) => {
    const beach = beachMap.get(bc.beachId);
    const href = beach
      ? getBeachHrefSafe({
          id: beach.id,
          slug: beach.slug,
          city: beach.city,
          state: beach.state,
          country: beach.country,
        })
      : null;

    return {
      beachId: bc.beachId,
      beachName: bc.beachName,
      callLabel: headline.callLabel,
      waveHeight: headline.waveHeight,
      timeLabel: headline.timeLabel,
      regionName: beachRegionMap.get(bc.beachId) || "Unknown",
      href,
      slug: beach?.slug || null,
      city: beach?.city || null,
      state: beach?.state || null,
      imageUrl: photoMap.get(bc.beachId) || null,
      averageRating: beach?.average_rating || null,
      skillLevel: beach?.skill_level || null,
    };
  });
}
