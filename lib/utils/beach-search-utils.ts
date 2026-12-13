import { getBeachesFromDb } from "@/lib/services/beach-query-service";
import type { Beach } from "@/types/database";
import { matchWebBeaches } from "@/lib/beach-search/web-beach-search";
import {
  describeBeachSearchPlace,
  suggestBeachSpelling,
  type BeachSearchPlace,
  type BeachSpellingSuggestion,
} from "@/lib/beach-search/beach-search-match";

export interface BeachCatalogSearch {
  /** Every matching beach, best first (the shared matcher's order). */
  beaches: Beach[];
  /** The town, region or place the query names when no break name matches it. */
  place: BeachSearchPlace | null;
  /** "Did you mean" for a likely typo; only when nothing matched. */
  suggestion: BeachSpellingSuggestion | null;
}

/** A failed catalog read throws, so callers can show an error instead of "no match". */
async function loadBeachCatalog(): Promise<Beach[]> {
  const result = await getBeachesFromDb();
  if (!result.success || !result.data) {
    throw new Error(result.error || "Failed to load beaches");
  }
  return result.data;
}

/** Search the public beach catalog with the matcher native uses (quiver-native#889). */
export async function searchBeachCatalog(searchText: string): Promise<BeachCatalogSearch> {
  const catalog = await loadBeachCatalog();
  const beaches = matchWebBeaches(searchText, catalog);
  return {
    beaches,
    place: describeBeachSearchPlace(searchText, beaches),
    suggestion: beaches.length === 0 ? suggestBeachSpelling(searchText, catalog) : null,
  };
}
