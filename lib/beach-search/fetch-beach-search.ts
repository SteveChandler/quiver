import type { Beach } from "@/types/database";
import type {
  BeachSearchPlace,
  BeachSpellingSuggestion,
} from "@/lib/beach-search/beach-search-match";

export interface BeachSearchResponse {
  beaches: Beach[];
  place: BeachSearchPlace | null;
  suggestion: BeachSpellingSuggestion | null;
}

/**
 * One web beach search request (`/api/beaches/search`). A failed request throws, so a
 * search error shows its own state and never reads as zero results.
 */
export async function fetchBeachSearch(query: string, limit?: number): Promise<BeachSearchResponse> {
  const limitParam = limit ? `&limit=${limit}` : "";
  const response = await fetch(`/api/beaches/search?query=${encodeURIComponent(query)}${limitParam}`);
  if (!response.ok) throw new Error(`Beach search failed (${response.status})`);
  const body = (await response.json()) as {
    data?: Beach[];
    place?: BeachSearchPlace | null;
    suggestion?: BeachSpellingSuggestion | null;
  };
  return {
    beaches: body.data ?? [],
    place: body.place ?? null,
    suggestion: body.suggestion ?? null,
  };
}
