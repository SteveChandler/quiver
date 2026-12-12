/**
 * Each live cam's surf as its beach page shows a signed-out surfer: the same
 * cached headline the /forecast top spots and nearby cards read.
 *
 * @module lib/services/cam-region-headlines
 */

import type { CamBeachWithRegion } from "@/actions/beach/cam-actions";
import { readBeachPageHeadline } from "@/lib/services/beach-page-headline-service";
import { orderCamsByCall, type CamRegionCam } from "@/lib/seo/cam-region-page";

/** Page reads per batch; a cold region must not open a report read per cam at once. */
const CAM_HEADLINE_READ_CONCURRENCY = 6;

/** The region's cams with their beach page headlines, best call first. */
export async function loadCamRegionCams(beaches: CamBeachWithRegion[]): Promise<CamRegionCam[]> {
  const cams: CamRegionCam[] = [];
  for (let start = 0; start < beaches.length; start += CAM_HEADLINE_READ_CONCURRENCY) {
    const batch = beaches.slice(start, start + CAM_HEADLINE_READ_CONCURRENCY);
    const headlines = await Promise.all(batch.map((beach) => readBeachPageHeadline(beach.id)));
    batch.forEach((beach, index) => cams.push({ beach, headline: headlines[index] }));
  }
  return orderCamsByCall(cams);
}
