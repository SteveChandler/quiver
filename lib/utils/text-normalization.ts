/**
 * Text Normalization Utilities for Search
 * 
 * Provides punctuation-insensitive, case-insensitive text normalization
 * for beach search functionality.
 */

/**
 * Normalize text for search matching (punctuation-insensitive, case-insensitive)
 * 
 * Examples:
 *   "Black's Beach" → "blacks beach"
 *   "Ocean  Beach" → "ocean beach"
 *   "La Jolla" → "la jolla"
 *   "Swami's" → "swamis"
 *   "38th Avenue (Santa Cruz)" → "38th avenue santa cruz"
 * 
 * @param text - Text to normalize
 * @returns Normalized text (lowercase, no punctuation, single spaces)
 */
export function normalizeSearchText(text: string): string {
  return text
    .toLowerCase()
    .trim()
    // Remove punctuation (apostrophes, hyphens, periods, parentheses, etc)
    .replace(/['‘’`().-]/g, '')
    // Collapse multiple spaces into single space
    .replace(/\s+/g, ' ');
}

/**
 * Common beach name aliases (after normalizeSearchText is applied)
 * Maps abbreviated or common searches to their full forms
 */
const SAMOA_DUNES = "north jetty samoa dunes surf area";
const POWER_POLES = "samoa beach – power poles";

export const NORTH_COAST_ALIASES: Record<string, string> = {
  "humboldt bay north jetty": SAMOA_DUNES,
  "north jetty eureka": SAMOA_DUNES,
  "north jetty samoa": SAMOA_DUNES,
  "caspar headlands state beach": "caspar beach",
  "caspar creek": "caspar beach",
  "caspar cove": "caspar beach",
  "ward ave": "ward avenue beach",
  "mad river beach county park": "mad river beach",
  "power pole": POWER_POLES,
  "samoa beach power poles": POWER_POLES,
};

export const BEACH_ALIASES: Record<string, string> = {
  ...NORTH_COAST_ALIASES,
  'blacks': 'blacks beach',
  'pb': 'pacific beach',
  'ob': 'ocean beach',
  'ib': 'imperial beach',
  'swamis': 'swamis',
  'windansea': 'windansea beach',
  'hook': 'the hook',
  'the hook': 'the hook',
  'rockview': 'the hook',
  'rockview santa cruz': 'the hook',
  'jacks': '38th avenue santa cruz',
  'jacks santa cruz': '38th avenue santa cruz',
};

/**
 * Expand search query with common aliases
 * 
 * Examples:
 *   "blacks" → ["blacks", "blacks beach"]
 *   "pb" → ["pb", "pacific beach"]
 *   "ocean beach" → ["ocean beach"]
 * 
 * @param query - Search query to expand
 * @returns Array of search variants (original + alias if exists)
 */
export function expandSearchWithAliases(query: string): string[] {
  const normalized = normalizeSearchText(query);
  // A search area can include breaks in neighboring towns. Keep their real cities.
  const area = normalized.replace(/(?:,\s*|\s+)ca$/, "");
  if (area === "fort bragg") {
    return [normalized, "virgin creek beach", "pudding creek beach", "caspar beach", "ward avenue beach"];
  }
  if (area === "eureka") return [normalized, POWER_POLES, "mad river beach", SAMOA_DUNES];
  if (area === "north jetty") return [normalized, SAMOA_DUNES];
  const expansion = Object.hasOwn(BEACH_ALIASES, normalized) ? BEACH_ALIASES[normalized] : null;
  return expansion ? [normalized, expansion] : [normalized];
}
