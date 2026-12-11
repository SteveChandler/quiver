/**
 * Pure helpers for the /surf-cams/[region] page: cam order, the count line,
 * the eyebrow and the empty-state forecast link.
 *
 * @module lib/seo/cam-region-page
 */

import type { CamBeachWithRegion } from "@/actions/beach/cam-actions";
import { getForecastRegion } from "@/lib/data/forecast-regions";
import { getStateDisplayNameFromSlug } from "@/lib/geo/state-routing";
import type { BeachPageHeadline } from "@/lib/utils/beach-page-headline";
import { SCORE_THRESHOLDS, type ScoreLabel } from "@/lib/utils/score-color-utils";

/** A live cam and its beach page headline; a null headline is a beach with no reading. */
export interface CamRegionCam {
  beach: CamBeachWithRegion;
  headline: BeachPageHeadline | null;
}

export interface CamRegionLink {
  label: string;
  href: string;
}

function callRank(label: ScoreLabel | null | undefined): number {
  return label ? SCORE_THRESHOLDS[label] : -1;
}

/** Best call word first; equal words keep the given order; no reading goes last. */
export function orderCamsByCall(cams: CamRegionCam[]): CamRegionCam[] {
  return cams
    .map((cam, index) => ({ cam, index }))
    .sort(
      (a, b) =>
        callRank(b.cam.headline?.callLabel) - callRank(a.cam.headline?.callLabel) ||
        a.index - b.index,
    )
    .map(({ cam }) => cam);
}

// Region pages lead with their best-known breaks when calls tie.
const FEATURED_CAMERA_TERMS_BY_SLUG: Record<string, string[]> = {
  "san-diego": ["ocean beach", "tourmaline", "pacific beach", "crystal pier", "blacks", "scripps"],
  "orange-county": ["doheny", "san onofre", "san clemente", "salt creek", "huntington", "newport"],
  hawaii: ["waikiki", "honolulu", "pipeline", "waimea", "north shore", "hanalei"],
  florida: ["cocoa", "new smyrna", "ponce", "satellite", "jacksonville"],
};

/** The region's named breaks first, in the listed order; the rest keep their order. */
export function orderCamsByFeaturedTerms<T extends { name: string; city: string }>(
  regionSlug: string,
  beaches: T[],
): T[] {
  const terms = FEATURED_CAMERA_TERMS_BY_SLUG[regionSlug] ?? [];
  const priority = (beach: T): number => {
    const haystack = `${beach.name} ${beach.city}`.toLowerCase();
    const matchIndex = terms.findIndex((term) => haystack.includes(term));
    return matchIndex === -1 ? Number.MAX_SAFE_INTEGER : matchIndex;
  };
  return beaches
    .map((beach, index) => ({ beach, index, priority: priority(beach) }))
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .map(({ beach }) => beach);
}

export function formatLiveCamCountLine(count: number): string {
  if (count === 1) return "1 live cam. It shows today's surf and the best window beside it.";
  return `${count} live cams. Each one shows today's surf and the best window beside it.`;
}

/** "Surf cams · Orange County, CA"; the state is left out when it is the region name or not one state. */
export function buildCamRegionEyebrow(regionName: string, states: string[]): string {
  const uniqueStates = [...new Set(states.map((state) => state.trim().toUpperCase()).filter(Boolean))];
  if (uniqueStates.length !== 1) return `Surf cams · ${regionName}`;

  const [state] = uniqueStates;
  const stateName = getStateDisplayNameFromSlug(state.toLowerCase());
  if (stateName.toLowerCase() === regionName.toLowerCase()) return `Surf cams · ${regionName}`;
  return `Surf cams · ${regionName}, ${state}`;
}

/** The region's forecast hub when one exists, else the map searched for the region. */
export function getCamRegionForecastLink(regionSlug: string, regionName: string): CamRegionLink {
  const label = `${regionName} forecasts`;
  if (getForecastRegion(regionSlug)) return { label, href: `/forecast/${regionSlug}` };
  return { label, href: `/map?search=${encodeURIComponent(regionName)}` };
}
