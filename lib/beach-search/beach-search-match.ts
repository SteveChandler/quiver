/**
 * One beach search matcher for every search surface. Pure and dependency-free.
 *
 * Mirror of quiver-native `src/lib/beach-search-match.ts`: keep the two files identical
 * below this comment, and keep the fixtures identical too (web
 * `__tests__/lib/beach-search/fixtures/beach-search-cases.json`, native
 * `src/lib/__tests__/fixtures/beach-search-cases.json`), so both apps give the same
 * breaks in the same order, the same place and the same suggestion.
 *
 * Rules, in rank order: exact name, name prefix, word prefix, name contains, a place
 * alias that lists the beach (Leucadia), town ("San Diego", "San Diego, CA"), region
 * ("Maui"), then a partial town or state. Text compares after `normalizeSearchText`.
 */

export interface BeachSearchCandidate {
  id: string;
  name: string;
  city?: string | null;
  state?: string | null;
  region?: string | null;
  lat?: number | null;
  lon?: number | null;
}

export interface BeachSearchPoint {
  lat: number;
  lon: number;
}

export interface BeachPlaceAlias {
  /** Shown above the breaks: "Leucadia, Encinitas, CA". */
  label: string;
  /** Two-letter state; "Leucadia, CA" reaches the alias, "Leucadia, TX" does not. */
  state: string;
  /** Catalogue names of the breaks in the place. */
  beachNames: readonly string[];
}

/**
 * Neighbourhoods and towns the catalogue does not carry as a city. Each lists every break
 * in the place, so a picker offers all of them and the surfer picks one.
 */
export const BEACH_PLACE_ALIASES: Readonly<Record<string, BeachPlaceAlias>> = {
  leucadia: {
    label: 'Leucadia, Encinitas, CA',
    state: 'CA',
    beachNames: ['Beacons', 'Grandview Beach'],
  },
};

/**
 * Name lookups that predate the place list (origin/main): they fetch and match these breaks
 * but name no place, so no area row or "Pick a break in" header comes from them.
 */
const BEACH_NAME_EXPANSIONS: Readonly<Record<string, readonly string[]>> = {
  'fort bragg': ['Virgin Creek Beach', 'Pudding Creek Beach', 'Caspar Beach', 'Ward Avenue Beach'],
  eureka: ['Samoa Beach – Power Poles', 'Mad River Beach', 'Samoa Dunes Surf Area'],
  'north jetty': ['Samoa Dunes Surf Area'],
};

/** "Eureka" and "Eureka, CA" reach the expansion; "Eureka, MO" does not. */
function findBeachNameExpansion(query: string): readonly string[] | null {
  const key = normalizeSearchText(query).replace(/ ca$/, '');
  return Object.hasOwn(BEACH_NAME_EXPANSIONS, key) ? BEACH_NAME_EXPANSIONS[key] : null;
}

/** The extra break names a query stands for: a place's breaks, or an older name lookup. */
export function beachSearchExtraNames(query: string): readonly string[] {
  return findBeachPlaceAlias(query)?.beachNames ?? findBeachNameExpansion(query) ?? [];
}

export const BEACH_MATCH_TIER = {
  ExactName: 0,
  NamePrefix: 1,
  WordPrefix: 2,
  NameContains: 3,
  PlaceAlias: 4,
  Town: 5,
  Region: 6,
  LocationContains: 7,
} as const;
export type BeachMatchTier = (typeof BEACH_MATCH_TIER)[keyof typeof BEACH_MATCH_TIER];

/** Lower case, no accents, no apostrophes (okina too), any other punctuation is one space. */
export function normalizeSearchText(text: string | null | undefined): string {
  return (text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['‘’`ʻʼ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function withoutTrailingQualifier(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/, '');
}

/** The place alias a query names, with or without its state ("Leucadia" / "Leucadia, CA"). */
export function findBeachPlaceAlias(query: string): BeachPlaceAlias | null {
  const key = normalizeSearchText(query);
  if (Object.hasOwn(BEACH_PLACE_ALIASES, key)) return BEACH_PLACE_ALIASES[key];
  const withState = /^(.+) ([a-z]{2})$/.exec(key);
  if (!withState || !Object.hasOwn(BEACH_PLACE_ALIASES, withState[1])) return null;
  const alias = BEACH_PLACE_ALIASES[withState[1]];
  return alias.state.toLowerCase() === withState[2] ? alias : null;
}

interface ParsedQuery {
  text: string;
  /** "San Diego, CA" or "San Diego CA": the town and the state apart. */
  town: { city: string; state: string } | null;
  alias: BeachPlaceAlias | null;
  extraNames: readonly string[];
}

function parseQuery(query: string): ParsedQuery {
  const text = normalizeSearchText(query);
  const comma = /^(.+),\s*([a-z]{2})\s*$/i.exec(query.trim());
  const town = comma
    ? { city: normalizeSearchText(comma[1]), state: comma[2].toLowerCase() }
    : null;
  return { text, town, alias: findBeachPlaceAlias(query), extraNames: beachSearchExtraNames(query) };
}

/** How well one beach matches a query, or null when it does not match. */
export function beachMatchTier(query: string, beach: BeachSearchCandidate): BeachMatchTier | null {
  return tierFor(parseQuery(query), beach);
}

function tierFor(parsed: ParsedQuery, beach: BeachSearchCandidate): BeachMatchTier | null {
  const { text, town, extraNames } = parsed;
  if (!text) return null;
  const name = normalizeSearchText(beach.name);
  if (name === text || normalizeSearchText(withoutTrailingQualifier(beach.name)) === text) {
    return BEACH_MATCH_TIER.ExactName;
  }
  if (name.startsWith(text)) return BEACH_MATCH_TIER.NamePrefix;
  if (` ${name}`.includes(` ${text}`)) return BEACH_MATCH_TIER.WordPrefix;
  if (name.includes(text)) return BEACH_MATCH_TIER.NameContains;
  if (extraNames.some((extraName) => name.includes(normalizeSearchText(extraName)))) {
    return BEACH_MATCH_TIER.PlaceAlias;
  }

  const city = normalizeSearchText(beach.city);
  const state = normalizeSearchText(beach.state);
  if (city) {
    if (town ? city === town.city && state === town.state : city === text || `${city} ${state}` === text) {
      return BEACH_MATCH_TIER.Town;
    }
  }
  if (normalizeSearchText(beach.region) === text) return BEACH_MATCH_TIER.Region;
  if (!town && ((city && city.includes(text)) || (state && state.includes(text)))) {
    return BEACH_MATCH_TIER.LocationContains;
  }
  return null;
}

function distanceKm(beach: BeachSearchCandidate, point: BeachSearchPoint | null | undefined): number {
  if (!point || beach.lat == null || beach.lon == null) return Number.POSITIVE_INFINITY;
  const rad = Math.PI / 180;
  const dLat = (beach.lat - point.lat) * rad;
  const dLon = (beach.lon - point.lon) * rad;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(point.lat * rad) * Math.cos(beach.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

/**
 * The beaches that match, best first. Ties go to the beach nearest `proximity`, then the
 * shorter name, then the name. Beaches that do not match are left out.
 */
export function matchBeaches<T extends BeachSearchCandidate>(
  query: string,
  beaches: readonly T[],
  proximity?: BeachSearchPoint | null,
): T[] {
  const parsed = parseQuery(query);
  if (!parsed.text) return [];
  const scored: { beach: T; tier: BeachMatchTier; distance: number }[] = [];
  for (const beach of beaches) {
    const tier = tierFor(parsed, beach);
    if (tier !== null) scored.push({ beach, tier, distance: distanceKm(beach, proximity) });
  }
  return scored
    .sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.distance !== b.distance) return a.distance < b.distance ? -1 : 1;
      if (a.beach.name.length !== b.beach.name.length) return a.beach.name.length - b.beach.name.length;
      return a.beach.name.localeCompare(b.beach.name);
    })
    .map(({ beach }) => beach);
}

export interface BeachSearchPlace {
  /** "San Diego, CA", "Leucadia, Encinitas, CA", "Maui". */
  label: string;
  kind: 'alias' | 'town' | 'region';
  count: number;
}

/**
 * The place the query names when no break name matches it, so a picker can say
 * "Pick a break in San Diego, CA". Null when a name matches or nothing does.
 */
export function describeBeachSearchPlace(
  query: string,
  beaches: readonly BeachSearchCandidate[],
): BeachSearchPlace | null {
  const parsed = parseQuery(query);
  const tiers = beaches.map((beach) => ({ beach, tier: tierFor(parsed, beach) }));
  if (tiers.some(({ tier }) => tier !== null && tier <= BEACH_MATCH_TIER.NameContains)) return null;
  if (parsed.alias) {
    const count = tiers.filter(({ tier }) => tier === BEACH_MATCH_TIER.PlaceAlias).length;
    if (count > 0) return { label: parsed.alias.label, kind: 'alias', count };
  }
  const towns = tiers.filter(({ tier }) => tier === BEACH_MATCH_TIER.Town);
  if (towns.length > 0) {
    const first = towns[0].beach;
    const label = first.state ? `${first.city}, ${first.state}` : `${first.city}`;
    return { label, kind: 'town', count: towns.length };
  }
  const regions = tiers.filter(({ tier }) => tier === BEACH_MATCH_TIER.Region);
  if (regions.length > 0) {
    return { label: `${regions[0].beach.region}`, kind: 'region', count: regions.length };
  }
  return null;
}

const PLACE_TIER: Record<BeachSearchPlace['kind'], BeachMatchTier> = {
  alias: BEACH_MATCH_TIER.PlaceAlias,
  town: BEACH_MATCH_TIER.Town,
  region: BEACH_MATCH_TIER.Region,
};

/** The middle of the breaks in a place, so discovery can open the area. Null without coordinates. */
export function beachSearchPlaceCenter(
  query: string,
  place: BeachSearchPlace,
  beaches: readonly BeachSearchCandidate[],
): BeachSearchPoint | null {
  const parsed = parseQuery(query);
  const points = beaches.filter((beach) => (
    beach.lat != null && beach.lon != null && tierFor(parsed, beach) === PLACE_TIER[place.kind]
  ));
  if (points.length === 0) return null;
  const lat = points.reduce((sum, beach) => sum + (beach.lat as number), 0) / points.length;
  const lon = points.reduce((sum, beach) => sum + (beach.lon as number), 0) / points.length;
  return { lat, lon };
}

/** Edit distance with adjacent swaps counted as one edit (optimal string alignment). */
export function editDistance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, (_, i) =>
    Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

function maxEdits(length: number): number {
  if (length < 4) return 0;
  if (length <= 5) return 1;
  if (length <= 12) return 2;
  return 3;
}

export interface BeachSpellingSuggestion {
  /** The text to search when the surfer taps the suggestion: "Stinson Beach". */
  text: string;
  kind: 'beach' | 'town';
}

/**
 * "Did you mean …?" for a likely typo of one beach or town name. Strict: the first letter
 * must agree, the distance is small for the length, and a tie between two different
 * names gives no suggestion. Never call it when the query already matches a beach.
 */
export function suggestBeachSpelling(
  query: string,
  beaches: readonly BeachSearchCandidate[],
): BeachSpellingSuggestion | null {
  const text = normalizeSearchText(query);
  const limit = maxEdits(text.length);
  if (limit === 0) return null;

  const options = new Map<string, BeachSpellingSuggestion>();
  for (const beach of beaches) {
    options.set(normalizeSearchText(beach.name), { text: beach.name, kind: 'beach' });
    const city = normalizeSearchText(beach.city);
    if (city && !options.has(city)) options.set(city, { text: beach.city as string, kind: 'town' });
  }

  const whole = closestSpelling(text, limit, options);
  if (whole !== null) return whole === 'tie' ? null : whole;
  // A typo in one word of a longer name ("Huntingtn" for Huntington Beach) is too far from
  // the whole name: compare the same number of words, and suggest those words.
  const word = closestSpelling(text, limit, nameWordRuns(text.split(' ').length, beaches));
  return word === 'tie' ? null : word;
}

function closestSpelling(
  text: string,
  limit: number,
  options: ReadonlyMap<string, BeachSpellingSuggestion>,
): BeachSpellingSuggestion | 'tie' | null {
  let best: { distance: number; suggestion: BeachSpellingSuggestion; key: string } | null = null;
  let tied = false;
  for (const [key, suggestion] of options) {
    if (key === text || key[0] !== text[0] || Math.abs(key.length - text.length) > limit) continue;
    const distance = editDistance(text, key);
    if (distance > limit) continue;
    if (!best || distance < best.distance) {
      best = { distance, suggestion, key };
      tied = false;
    } else if (distance === best.distance && key !== best.key) {
      tied = true;
    }
  }
  if (!best) return null;
  return tied ? 'tie' : best.suggestion;
}

/** Each run of `size` words in a beach or town name, keyed by its normalised text. */
function nameWordRuns(
  size: number,
  beaches: readonly BeachSearchCandidate[],
): Map<string, BeachSpellingSuggestion> {
  const runs = new Map<string, BeachSpellingSuggestion>();
  const add = (raw: string | null | undefined, kind: BeachSpellingSuggestion['kind']): void => {
    if (!raw) return;
    const words = raw.split(/\s+/).filter((word) => normalizeSearchText(word) !== '');
    const keys = words.map(normalizeSearchText);
    // A word that normalises to two ("Swami's/Reef") would misalign the shown text: skip.
    if (keys.some((key) => key.includes(' ')) || words.length <= size) return;
    for (let start = 0; start + size <= words.length; start += 1) {
      const key = keys.slice(start, start + size).join(' ');
      if (!runs.has(key)) runs.set(key, { text: words.slice(start, start + size).join(' '), kind });
    }
  };
  for (const beach of beaches) {
    add(beach.name, 'beach');
    add(beach.city, 'town');
  }
  return runs;
}

export type BeachSearchViewState =
  | 'idle'
  | 'loading'
  | 'error'
  | 'results'
  | 'suggestion'
  | 'no_coverage'
  | 'no_match';

export interface BeachSearchViewInput {
  query: string;
  isLoading: boolean;
  isError: boolean;
  resultCount: number;
  suggestion: BeachSpellingSuggestion | null;
  /** A geocoded place for the query (Tofino) when no break matched. */
  coveragePlaceName: string | null;
}

/** Which of the mock's states a search shows. An error never reads as zero results. */
export function beachSearchViewState(input: BeachSearchViewInput): BeachSearchViewState {
  if (input.query.trim().length < 2) return 'idle';
  if (input.isError) return 'error';
  if (input.isLoading) return 'loading';
  if (input.resultCount > 0) return 'results';
  // A real place with no breaks is not a typo of another name.
  if (input.coveragePlaceName) return 'no_coverage';
  if (input.suggestion) return 'suggestion';
  return 'no_match';
}
