// Port of native `src/lib/place-search.ts`: same place types, limit and relevance rule,
// so web and native name the same place for the same search.

import { normalizeSearchText } from "@/lib/beach-search/beach-search-match";

/** A town, neighbourhood or postcode a surfer can scout around. */
export interface PlaceResult {
  id: string;
  name: string;
  /** "California, United States" */
  context: string | null;
  lat: number;
  lon: number;
}

const PLACE_TYPES = "place,locality,neighborhood,postcode";

interface GeocodeFeature {
  id?: unknown;
  geometry?: { coordinates?: unknown };
  properties?: { name?: unknown; place_formatted?: unknown; mapbox_id?: unknown };
}

function mapboxToken(): string | undefined {
  // Same resolution order as the map (`lib/map-utils.ts`).
  return process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN || process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
}

/** False without a Mapbox token: callers skip the lookup, so no loading frame shows. */
export function canSearchPlaces(): boolean {
  return Boolean(mapboxToken());
}

export function parsePlaceResults(payload: unknown): PlaceResult[] {
  const features = (payload as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return [];
  const places: PlaceResult[] = [];
  for (const feature of features as GeocodeFeature[]) {
    const coordinates = feature.geometry?.coordinates;
    const name = feature.properties?.name;
    if (!Array.isArray(coordinates) || typeof name !== "string" || !name.trim()) continue;
    const [lon, lat] = coordinates;
    if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const context = feature.properties?.place_formatted;
    const id = feature.properties?.mapbox_id ?? feature.id;
    places.push({
      id: typeof id === "string" ? id : `${lat},${lon}`,
      name: name.trim(),
      context: typeof context === "string" && context.trim() ? context.trim() : null,
      lat,
      lon,
    });
  }
  return places;
}

/**
 * Places worth offering for a typed query: the name holds the whole query, so
 * "Trestles" (a beach) does not surface Trestle Glen, Oakland. Text compares normalised,
 * and a trailing state or province code may drop ("Tofino, BC" keeps Tofino).
 */
export function relevantPlaces(places: readonly PlaceResult[], query: string): PlaceResult[] {
  const needle = normalizeSearchText(query);
  if (!needle) return [];
  const withoutRegion = /^(.+) [a-z]{2}$/.exec(needle)?.[1] ?? null;
  return places.filter((place) => {
    const name = normalizeSearchText(place.name);
    return name.includes(needle) || (withoutRegion !== null && name.includes(withoutRegion));
  });
}

/** Towns and neighbourhoods matching `query` (Mapbox forward geocoding). No token: no places. */
export async function searchPlaces(query: string, signal?: AbortSignal): Promise<PlaceResult[]> {
  const token = mapboxToken();
  if (!token) return [];
  const params = new URLSearchParams({
    q: query,
    types: PLACE_TYPES,
    limit: "3",
    language: "en",
    access_token: token,
  });
  const response = await fetch(`https://api.mapbox.com/search/geocode/v6/forward?${params.toString()}`, { signal });
  if (!response.ok) throw new Error(`Place search failed (${response.status})`);
  return parsePlaceResults(await response.json());
}
