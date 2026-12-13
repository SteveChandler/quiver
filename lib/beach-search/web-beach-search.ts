import {
  BEACH_ALIASES,
  NORTH_COAST_ALIASES,
  normalizeSearchText as normalizeAliasKey,
} from "@/lib/utils/text-normalization";
import {
  matchBeaches,
  normalizeSearchText,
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
  const matches = [...aliasMatches, ...typedMatches];
  if (matches.length > 0) return matches;
  return matchNameWithOwnPlace(searchText, catalog);
}

/**
 * Web only, and only when nothing else matched: a break name followed by its own town or
 * state ("Blacks Beach San Diego", "Blacks Beach San Diego, CA", "Blacks Beach CA").
 * Native fetches by name, so it never sees these rows; the shared matcher stays unchanged.
 */
function matchNameWithOwnPlace<T extends BeachSearchCandidate>(
  searchText: string,
  catalog: readonly T[],
): T[] {
  const text = normalizeSearchText(searchText);
  if (!text.includes(" ")) return [];
  return catalog.filter((beach) => {
    const city = normalizeSearchText(beach.city);
    const state = normalizeSearchText(beach.state);
    const places = [city, state, city && state ? `${city} ${state}` : ""].filter(Boolean);
    const names = new Set([
      normalizeSearchText(beach.name),
      normalizeSearchText(beach.name.replace(/\s*\([^)]*\)\s*$/, "")),
    ]);
    return [...names].some((name) => name && places.some((place) => text === `${name} ${place}`));
  });
}
