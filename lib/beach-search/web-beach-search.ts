import {
  BEACH_ALIASES,
  NORTH_COAST_ALIASES,
  normalizeSearchText as normalizeAliasKey,
} from "@/lib/utils/text-normalization";
import {
  matchBeaches,
  type BeachSearchCandidate,
} from "@/lib/beach-search/beach-search-match";

/**
 * The shared matcher plus the web nicknames (pb, blacks, jacks, hook): a nickname's break
 * leads, then whatever the typed text matches itself, one row per beach. Used by the
 * search API and the map so every web search gives the same order.
 */
export function matchWebBeaches<T extends BeachSearchCandidate>(
  searchText: string,
  catalog: readonly T[],
): T[] {
  const aliasKey = normalizeAliasKey(searchText);
  const aliasTarget = Object.hasOwn(BEACH_ALIASES, aliasKey) ? BEACH_ALIASES[aliasKey] : null;
  // As on origin/main: a North Coast alias names one break, matched by its exact name only.
  if (aliasTarget && Object.hasOwn(NORTH_COAST_ALIASES, aliasKey)) {
    return catalog.filter((beach) => normalizeAliasKey(beach.name) === aliasTarget);
  }
  const aliasMatches = aliasTarget ? matchBeaches(aliasTarget, catalog) : [];
  const seen = new Set(aliasMatches.map((beach) => beach.id));
  const typedMatches = matchBeaches(searchText, catalog).filter((beach) => !seen.has(beach.id));
  return [...aliasMatches, ...typedMatches];
}
