/**
 * A beach's page headline for surfaces that link to the page: the /forecast
 * top spots and the beach page's nearby cards. One cache, so a beach read for
 * one surface is warm for the other.
 *
 * @module lib/services/beach-page-headline-service
 */

import { unstable_cache } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { getBeachByIdFromDb } from "@/lib/services/beach-query-service";
import { getSpotSurfReportPublicForSharedCache } from "@/lib/services/spot-surf-report-service";
import { selectBeachPageHeadline, type BeachPageHeadline } from "@/lib/utils/beach-page-headline";

/** The regional forecast window; a headline is at most this old. */
const BEACH_PAGE_HEADLINE_REVALIDATE_SECONDS = 900;

/**
 * One beach's page headline, shared across requests. Reads the full beach
 * row, as the beach page does. A failed read throws, so the cache never keeps
 * it; a page with no selected row caches null.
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
    revalidate: BEACH_PAGE_HEADLINE_REVALIDATE_SECONDS,
    tags: ["regional-forecast-pages"],
  },
);

/** A failed beach read gives null for that beach only, and is logged. */
export async function readBeachPageHeadline(beachId: string): Promise<BeachPageHeadline | null> {
  try {
    return await loadBeachPageHeadline(beachId);
  } catch (error) {
    unstable_rethrow(error);
    console.error("[readBeachPageHeadline] Beach page read failed:", {
      beachId,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
