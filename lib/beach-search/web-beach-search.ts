import {
  BEACH_ALIASES,
  NORTH_COAST_ALIASES,
  normalizeSearchText as normalizeAliasKey,
} from "@/lib/utils/text-normalization";
import {
  BEACH_MATCH_TIER,
  beachMatchTier,
  matchBeaches,
  normalizeSearchText,
  type BeachMatchTier,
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
  // As on origin/main: a North Coast alias names one break, matched by its whole name.
  // The catalogue may drop the "North Jetty (...)" prefix, so the name can also end the target.
  if (aliasTarget && Object.hasOwn(NORTH_COAST_ALIASES, aliasKey)) {
    return catalog.filter((beach) => {
      const name = normalizeAliasKey(beach.name);
      return name === aliasTarget || (name !== "" && aliasTarget.endsWith(` ${name}`));
    });
  }
  const aliasMatches = aliasTarget ? matchBeaches(aliasTarget, catalog) : [];
  const seen = new Set(aliasMatches.map((beach) => beach.id));
  const typedMatches = matchBeaches(searchText, catalog).filter((beach) => !seen.has(beach.id));
  const matches = [...aliasMatches, ...typedMatches];
  if (matches.length > 0) return matches;
  return matchNameWithOwnPlace(searchText, catalog);
}

/**
 * Web only, and only when nothing else matched: a break name or nickname followed by the
 * break's own town or state ("blacks san diego", "Blacks Beach San Diego, CA",
 * "Mission Beach CA"). The text before the place must match the break by a name tier, so
 * "mission san diego" finds the San Diego Mission Beach and not the Santa Cruz one.
 * Native fetches by name, so it never sees these rows; the shared matcher stays unchanged.
 */
function matchNameWithOwnPlace<T extends BeachSearchCandidate>(
  searchText: string,
  catalog: readonly T[],
): T[] {
  const text = normalizeSearchText(searchText);
  if (!text.includes(" ")) return [];
  const scored: { beach: T; tier: BeachMatchTier }[] = [];
  for (const beach of catalog) {
    const tier = bestNameTierBeforeOwnPlace(text, beach);
    if (tier !== null) scored.push({ beach, tier });
  }
  // Array.prototype.sort is stable: equal tiers keep catalogue order.
  return scored.sort((a, b) => a.tier - b.tier).map(({ beach }) => beach);
}

function bestNameTierBeforeOwnPlace(text: string, beach: BeachSearchCandidate): BeachMatchTier | null {
  const city = normalizeSearchText(beach.city);
  const state = normalizeSearchText(beach.state);
  const places = [city, state, city && state ? `${city} ${state}` : ""].filter(Boolean);
  let best: BeachMatchTier | null = null;
  for (const place of places) {
    if (!text.endsWith(` ${place}`)) continue;
    const rest = text.slice(0, -(place.length + 1)).trim();
    const tier = nameTier(rest, beach);
    if (tier !== null && (best === null || tier < best)) best = tier;
  }
  return best;
}

/** The name tier of `rest` for the beach, directly or through a nickname; null otherwise. */
function nameTier(rest: string, beach: BeachSearchCandidate): BeachMatchTier | null {
  if (!rest) return null;
  const direct = beachMatchTier(rest, beach);
  if (direct !== null && direct <= BEACH_MATCH_TIER.NameContains) return direct;
  const aliasKey = normalizeAliasKey(rest);
  if (!Object.hasOwn(BEACH_ALIASES, aliasKey)) return null;
  const viaAlias = beachMatchTier(BEACH_ALIASES[aliasKey], beach);
  return viaAlias !== null && viaAlias <= BEACH_MATCH_TIER.NameContains ? viaAlias : null;
}
