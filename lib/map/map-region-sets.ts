import { FORECAST_REGIONS } from "@/lib/data/forecast-regions";
import { getBeachesForRegion } from "@/lib/utils/regional-forecast-utils";
import { calculateDistanceInMiles } from "@/lib/utils/distance-utils";
import type { Beach } from "@/types/database";

/**
 * Map-only beach sets for the globe's region dots (map_globe_intro).
 *
 * Each public beach is in exactly one set:
 * 1. a leaf forecast region (FORECAST_REGIONS without its parent regions), by
 *    the same rule the forecast region pages use (getBeachesForRegion);
 * 2. else the leaf of its own state that has a member within
 *    ORPHAN_ADOPTION_MILES (city lists miss San Onofre, Cardiff, "Rincón");
 * 3. else the first map-only group whose bounds hold it.
 *
 * The forecast region pages do not read this file.
 */

export interface MapRegionSet {
  id: string;
  name: string;
  /** Dot position and dive centre: the middle of the member beaches. */
  center: { lat: number; lon: number };
  /** Dive zoom that shows most members; never below the beach-dot zoom (5). */
  zoom: number;
}

interface MapRegionGroup extends MapRegionSet {
  bounds: { south: number; north: number; west: number; east: number };
}

/** Parent regions hold the leaves; a dot per parent would count beaches twice. */
const PARENT_REGION_SLUGS = new Set(["southern-california", "northern-california"]);

/** Fixed order: the first leaf that matches a beach keeps it. */
const LEAF_ORDER = [
  "san-diego",
  "orange-county",
  "los-angeles",
  "ventura-santa-barbara",
  "santa-cruz",
  "puerto-rico",
  "hawaii",
  "oregon",
  "washington",
  "baja-california",
  "florida",
  "outer-banks",
  "new-york",
  "new-jersey",
] as const;

export const ORPHAN_ADOPTION_MILES = 40;

/** Measured from the member beaches on 2026-12-03 (575 public beaches). */
const LEAF_VIEW: Record<(typeof LEAF_ORDER)[number], Pick<MapRegionSet, "center" | "zoom">> = {
  "san-diego": { center: { lat: 32.878, lon: -117.261 }, zoom: 8.5 },
  "orange-county": { center: { lat: 33.535, lon: -117.809 }, zoom: 9.5 },
  "los-angeles": { center: { lat: 33.896, lon: -118.536 }, zoom: 9.5 },
  "ventura-santa-barbara": { center: { lat: 34.393, lon: -119.899 }, zoom: 9 },
  "santa-cruz": { center: { lat: 37.185, lon: -122.24 }, zoom: 7.5 },
  "puerto-rico": { center: { lat: 18.432, lon: -67.173 }, zoom: 10.5 },
  hawaii: { center: { lat: 20.902, lon: -157.738 }, zoom: 6.5 },
  oregon: { center: { lat: 44.023, lon: -124.211 }, zoom: 5.5 },
  washington: { center: { lat: 47.344, lon: -123.716 }, zoom: 6.5 },
  "baja-california": { center: { lat: 30.309, lon: -115.592 }, zoom: 6 },
  florida: { center: { lat: 28.08, lon: -83.588 }, zoom: 6 },
  "outer-banks": { center: { lat: 35.187, lon: -76.687 }, zoom: 6.5 },
  "new-york": { center: { lat: 40.826, lon: -72.838 }, zoom: 8 },
  "new-jersey": { center: { lat: 39.694, lon: -74.443 }, zoom: 7 },
};

export const MAP_REGION_GROUPS: readonly MapRegionGroup[] = [
  { id: "tofino", name: "Tofino", center: { lat: 49.094, lon: -125.826 }, zoom: 11.5, bounds: { south: 48.5, north: 50.5, west: -127, east: -123 } },
  { id: "baja-california-sur", name: "Baja California Sur", center: { lat: 25.377, lon: -112.298 }, zoom: 5.5, bounds: { south: 22.5, north: 28, west: -116, east: -109 } },
  { id: "central-california-coast", name: "Central California Coast", center: { lat: 35.693, lon: -121.246 }, zoom: 7.5, bounds: { south: 34.95, north: 36.5, west: -122, east: -120.3 } },
  { id: "sonoma-mendocino", name: "Sonoma & Mendocino", center: { lat: 38.609, lon: -123.343 }, zoom: 8.5, bounds: { south: 38, north: 39.5, west: -124, east: -122.7 } },
  { id: "humboldt", name: "Humboldt", center: { lat: 40.917, lon: -124.173 }, zoom: 9.5, bounds: { south: 40.5, north: 41.5, west: -124.5, east: -123.8 } },
  { id: "corpus-christi", name: "Corpus Christi & South Padre", center: { lat: 26.948, lon: -97.189 }, zoom: 7, bounds: { south: 25.8, north: 28.2, west: -97.6, east: -96.8 } },
  { id: "galveston", name: "Galveston", center: { lat: 29.023, lon: -95.307 }, zoom: 8, bounds: { south: 28.4, north: 29.7, west: -96.2, east: -94.4 } },
  { id: "virginia-beach", name: "Virginia Beach", center: { lat: 36.802, lon: -75.956 }, zoom: 10, bounds: { south: 36.5, north: 37.1, west: -76.2, east: -75.7 } },
  { id: "delmarva", name: "Delmarva", center: { lat: 38.304, lon: -75.206 }, zoom: 8, bounds: { south: 37.7, north: 38.9, west: -75.5, east: -74.9 } },
  { id: "charleston-georgia", name: "Charleston & Georgia", center: { lat: 31.975, lon: -80.546 }, zoom: 7, bounds: { south: 31, north: 33, west: -81.6, east: -79.5 } },
  { id: "myrtle-beach", name: "Myrtle Beach", center: { lat: 33.631, lon: -78.874 }, zoom: 9, bounds: { south: 33.3, north: 34, west: -79.3, east: -78.4 } },
  { id: "rhode-island", name: "Rhode Island", center: { lat: 41.399, lon: -71.496 }, zoom: 11.5, bounds: { south: 41.2, north: 41.6, west: -71.7, east: -71.3 } },
  { id: "cape-cod", name: "Cape Cod", center: { lat: 41.816, lon: -69.941 }, zoom: 12, bounds: { south: 41.6, north: 42.1, west: -70.1, east: -69.8 } },
  { id: "boston-maine", name: "Boston to Southern Maine", center: { lat: 42.944, lon: -70.602 }, zoom: 7.5, bounds: { south: 42.2, north: 43.8, west: -71.1, east: -70.1 } },
  { id: "east-puerto-rico", name: "San Juan & East Puerto Rico", center: { lat: 18.22, lon: -65.885 }, zoom: 9, bounds: { south: 17.8, north: 18.6, west: -66.2, east: -65.5 } },
];

export const MAP_REGION_LEAVES: readonly MapRegionSet[] = LEAF_ORDER.map((slug) => {
  const region = FORECAST_REGIONS[slug];
  return { id: slug, name: region.name, ...LEAF_VIEW[slug] };
});

export const MAP_REGION_SETS: readonly MapRegionSet[] = [
  ...MAP_REGION_LEAVES,
  ...MAP_REGION_GROUPS.map(({ id, name, center, zoom }) => ({ id, name, center, zoom })),
];

export function isLeafForecastRegion(slug: string): boolean {
  return slug in FORECAST_REGIONS && !PARENT_REGION_SLUGS.has(slug);
}

function hasCoordinates(beach: Beach): beach is Beach & { lat: number; lon: number } {
  return Number.isFinite(beach.lat) && Number.isFinite(beach.lon);
}

/** Beaches by set id, in MAP_REGION_SETS order. A beach that fits no set is left out. */
export function assignMapRegionSets(beaches: readonly Beach[]): Map<string, Beach[]> {
  const sets = new Map<string, Beach[]>(MAP_REGION_SETS.map((set) => [set.id, []]));
  const assigned = new Set<string>();

  for (const slug of LEAF_ORDER) {
    for (const beach of getBeachesForRegion(FORECAST_REGIONS[slug], [...beaches])) {
      if (assigned.has(beach.id)) continue;
      assigned.add(beach.id);
      sets.get(slug)!.push(beach);
    }
  }

  const leafMembers = new Map(LEAF_ORDER.map((slug) => [slug, sets.get(slug)!.filter(hasCoordinates)]));
  const orphans = beaches.filter((beach) => !assigned.has(beach.id));
  for (const beach of orphans) {
    if (!hasCoordinates(beach)) continue;
    let nearest: { slug: string; miles: number } | null = null;
    for (const slug of LEAF_ORDER) {
      const states = FORECAST_REGIONS[slug].states;
      if (!states.some((state) => state.toLowerCase() === beach.state?.toLowerCase())) continue;
      for (const member of leafMembers.get(slug)!) {
        const miles = calculateDistanceInMiles(beach, member);
        if (miles <= ORPHAN_ADOPTION_MILES && (!nearest || miles < nearest.miles)) {
          nearest = { slug, miles };
        }
      }
    }
    if (nearest) {
      assigned.add(beach.id);
      sets.get(nearest.slug)!.push(beach);
    }
  }

  for (const beach of orphans) {
    if (assigned.has(beach.id) || !hasCoordinates(beach)) continue;
    const group = MAP_REGION_GROUPS.find(({ bounds }) =>
      beach.lat >= bounds.south && beach.lat <= bounds.north &&
      beach.lon >= bounds.west && beach.lon <= bounds.east);
    if (!group) continue;
    assigned.add(beach.id);
    sets.get(group.id)!.push(beach);
  }

  return sets;
}
