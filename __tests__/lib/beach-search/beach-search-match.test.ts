// The fixture must stay identical to quiver-native
// src/lib/__tests__/fixtures/beach-search-cases.json: both apps run the same cases.
import fixture from './fixtures/beach-search-cases.json';
import { matchWebBeaches } from '@/lib/beach-search/web-beach-search';
import {
  beachSearchViewState,
  describeBeachSearchPlace,
  editDistance,
  findBeachPlaceAlias,
  matchBeaches,
  normalizeSearchText,
  suggestBeachSpelling,
  type BeachSearchCandidate,
} from '@/lib/beach-search/beach-search-match';

interface SearchCase {
  query: string;
  names: string[];
  place: { label: string; kind: string; count: number } | null;
  suggestion: { text: string; kind: string } | null;
}

const catalog = fixture.catalog as BeachSearchCandidate[];
const cases = fixture.cases as SearchCase[];

describe('shared beach search matcher (fixture cases for native and web)', () => {
  it.each(cases.map((c) => [c.query, c] as const))('matches %j', (_query, c) => {
    const matched = matchBeaches(c.query, catalog);
    expect(matched.map((beach) => beach.name)).toEqual(c.names);
    expect(describeBeachSearchPlace(c.query, matched)).toEqual(c.place);
    const suggestion = matched.length === 0 ? suggestBeachSpelling(c.query, catalog) : null;
    expect(suggestion).toEqual(c.suggestion);
  });

  it('keeps every spelling of Swami\'s on one beach ID', () => {
    const ids = ['Swamis', "Swami's", 'Swami’s', '  SWAMIS '].map(
      (query) => matchBeaches(query, catalog)[0]?.id,
    );
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toBe(catalog.find((beach) => beach.name === "Swami's")?.id);
  });

  it.each(['Stone Steps', 'Stonesteps', 'Stonesteps Beach'])(
    'finds the same Encinitas break for %s',
    (query) => {
      const spot = { id: 'stone-steps', name: 'Stone Steps (Stonesteps Beach)', city: 'Encinitas', state: 'CA' };
      expect(matchBeaches(query, [...catalog, spot]).map((beach) => beach.id)).toContain(spot.id);
    },
  );

  it('ranks an exact name before a town of the same name', () => {
    const town = { id: 'town-row', name: 'Bolinas Point', city: 'Stinson Beach', state: 'CA' };
    expect(matchBeaches('Stinson Beach', [town, ...catalog]).map((beach) => beach.name))
      .toEqual(['Stinson Beach', 'Bolinas Point']);
  });

  it('breaks ties by distance to the device before name length', () => {
    const north = { id: 'n', name: 'Long Name Reef', city: 'Testville', state: 'CA', lat: 40, lon: -120 };
    const south = { id: 's', name: 'Reef', city: 'Testville', state: 'CA', lat: 30, lon: -120 };
    expect(matchBeaches('Testville', [south, north], { lat: 40.1, lon: -120 }).map((b) => b.id))
      .toEqual(['n', 's']);
    expect(matchBeaches('Testville', [north, south]).map((b) => b.id)).toEqual(['s', 'n']);
  });

  it('treats an apostrophe in a name as absent from the query (Lausens, Swamis)', () => {
    const rows = [
      { id: 'swamimalai', name: 'Surf near Swamimalai' },
      { id: 'reef', name: 'Swamis Reef Extension' },
      { id: 'swamis', name: "Swami's" },
      { id: 'lausens', name: "Lausen's" },
    ];
    const first = (query: string): string | undefined => matchBeaches(query, rows)[0]?.name;

    expect(first('Swamis')).toBe("Swami's");
    expect(first('swamis')).toBe("Swami's");
    expect(first("Swami's")).toBe("Swami's");
    expect(first('Lausens')).toBe("Lausen's");
  });

  it('reaches a place alias with its own state only', () => {
    expect(findBeachPlaceAlias('Leucadia, CA')?.label).toBe('Leucadia, Encinitas, CA');
    expect(findBeachPlaceAlias('leucadia')?.label).toBe('Leucadia, Encinitas, CA');
    expect(findBeachPlaceAlias('Leucadia, TX')).toBeNull();
  });

  it('names no place for the older name lookups (Fort Bragg, Eureka, North Jetty)', () => {
    const dunes = { id: 'dunes', name: 'Samoa Dunes Surf Area', city: 'Samoa', state: 'CA' };
    expect(findBeachPlaceAlias('Eureka')).toBeNull();
    expect(findBeachPlaceAlias('Fort Bragg')).toBeNull();
    expect(findBeachPlaceAlias('North Jetty')).toBeNull();
    expect(matchBeaches('Eureka', [dunes])).toEqual([dunes]);
    expect(describeBeachSearchPlace('Eureka', [dunes])).toBeNull();
  });

  it('does not match a town to a beach in another state', () => {
    expect(matchBeaches('San Diego, HI', catalog)).toEqual([]);
  });

  it('normalises case, accents, apostrophes and punctuation', () => {
    expect(normalizeSearchText('  Hó’okipa –  (Maui) ')).toBe('hookipa maui');
    expect(normalizeSearchText(null)).toBe('');
  });

  it('gives no suggestion for a tie, a short query, or a different first letter', () => {
    const twins = [
      { id: 'a', name: 'Rocky Point' },
      { id: 'b', name: 'Rocky Pount' },
    ];
    expect(suggestBeachSpelling('Rocky Pont', twins)).toBeNull();
    expect(suggestBeachSpelling('Swm', catalog)).toBeNull();
    expect(suggestBeachSpelling('Tinson Beach', catalog)).toBeNull();
  });

  it('counts a swap of two letters as one edit', () => {
    expect(editDistance('stinson', 'sitnson')).toBe(1);
    expect(editDistance('', 'abc')).toBe(3);
  });

  describe('view state', () => {
    const base = {
      query: 'San Diego',
      isLoading: false,
      isError: false,
      resultCount: 0,
      suggestion: null,
      coveragePlaceName: null,
    };

    it('keeps an error apart from zero results', () => {
      expect(beachSearchViewState({ ...base, isError: true })).toBe('error');
      expect(beachSearchViewState({ ...base, isError: true, isLoading: true })).toBe('error');
      expect(beachSearchViewState(base)).toBe('no_match');
    });

    it('orders loading, results, no coverage, suggestion and no match', () => {
      expect(beachSearchViewState({ ...base, query: 'S' })).toBe('idle');
      expect(beachSearchViewState({ ...base, isLoading: true })).toBe('loading');
      expect(beachSearchViewState({ ...base, resultCount: 3 })).toBe('results');
      // A real place the map knows is not a typo of another name (#889 review).
      expect(beachSearchViewState({
        ...base,
        suggestion: { text: 'Stinson Beach', kind: 'beach' },
        coveragePlaceName: 'Stinson',
      })).toBe('no_coverage');
      expect(beachSearchViewState({
        ...base,
        suggestion: { text: 'Stinson Beach', kind: 'beach' },
      })).toBe('suggestion');
      expect(beachSearchViewState({ ...base, coveragePlaceName: 'Tofino' })).toBe('no_coverage');
    });
  });
});

// Real rows (prod beaches, 2026-09-29) whose alphabetical order put Corona del Mar first.
const DEL_MAR_ROWS: BeachSearchCandidate[] = [
  { id: 'corona', name: 'Corona del Mar', city: 'Newport Beach', state: 'CA', lat: 33.593, lon: -117.873 },
  { id: 'del-mar', name: 'Del Mar', city: 'Del Mar', state: 'CA', lat: 32.959, lon: -117.268 },
  { id: 'rivermouth', name: 'Del Mar Rivermouth', city: 'Del Mar', state: 'CA', lat: 32.963, lon: -117.269 },
  {
    id: 'colonet',
    name: 'San Antonio Del Mar (Colonet Area)',
    city: 'Punta Colonet',
    state: 'Baja California',
    lat: 31.032,
    lon: -116.326,
  },
  {
    id: 'tijuana',
    name: 'San Antonio Del Mar North (Tijuana)',
    city: 'Tijuana',
    state: 'Baja California',
    lat: 32.462,
    lon: -117.116,
  },
];

const names = (rows: readonly { name: string }[]): string[] => rows.map((row) => row.name);

describe('matcher order cover kept from rankBeachSearchResults (#889 review)', () => {
  it('does not depend on the order the database returned', () => {
    expect(names(matchBeaches('del mar', [...DEL_MAR_ROWS].reverse())))
      .toEqual(names(matchBeaches('del mar', DEL_MAR_ROWS)));
  });

  it('sorts rows without coordinates after rows with them when a location is given', () => {
    const rows: BeachSearchCandidate[] = [
      { id: 'n', name: 'Reef North', lat: null, lon: null },
      { id: 's', name: 'Reef South', lat: 33, lon: -117 },
    ];
    expect(names(matchBeaches('reef', rows, { lat: 33, lon: -117 }))).toEqual(['Reef South', 'Reef North']);
  });

  // Native resolves the Jack's alias in beach-search-aliases.ts; web resolves it in
  // matchWebBeaches. Either way it runs before the matcher, which alone puts
  // "Jacks Beach Extension" first.
  it('counts an alias target as an exact name, qualifier included, on the hooks path', () => {
    const rows: BeachSearchCandidate[] = [
      { id: 'ext', name: 'Jacks Beach Extension' },
      { id: 'sc', name: '38th Avenue (Santa Cruz)' },
      { id: 'north', name: '38th Avenue North' },
    ];
    expect(names(matchWebBeaches("Jack's", rows))[0]).toBe('38th Avenue (Santa Cruz)');
  });

  it('puts "Point" in the town of Rincon below the name matches', () => {
    const rows: BeachSearchCandidate[] = [
      { id: 'cardiff', name: 'Cardiff Reef', city: 'Encinitas', state: 'CA' },
      { id: 'little', name: 'Little Rincon Point', city: 'Carpinteria', state: 'CA' },
      { id: 'point', name: 'Rincon Point', city: 'Carpinteria', state: 'CA' },
      { id: 'rincon', name: 'Rincon', city: 'Ventura', state: 'CA' },
      { id: 'sarincon', name: 'Sarincon Cove', city: 'Ventura', state: 'CA' },
      { id: 'ga', name: 'Point', city: 'Rincon', state: 'GA' },
    ];
    const ranked = names(matchBeaches('rincon', rows));
    expect(ranked.slice(0, 4)).toEqual(['Rincon', 'Rincon Point', 'Little Rincon Point', 'Sarincon Cove']);
    expect(ranked).toContain('Point');
    expect(ranked.indexOf('Point')).toBeGreaterThan(3);
  });

  it('lets the device location reorder equally good Del Mar matches without touching tiers', () => {
    const fromSanDiego = names(matchBeaches('Del Mar', DEL_MAR_ROWS, { lat: 32.72, lon: -117.16 }));
    expect(fromSanDiego.slice(0, 2)).toEqual(['Del Mar', 'Del Mar Rivermouth']);
    expect(fromSanDiego[2]).toBe('San Antonio Del Mar North (Tijuana)');
  });
});

describe('word-level spelling suggestions (#889 review)', () => {
  const rows: BeachSearchCandidate[] = [
    { id: 'pier', name: 'Huntington Beach Pier', city: 'Huntington Beach', state: 'CA' },
    { id: 'stinson', name: 'Stinson Beach', city: 'Stinson Beach', state: 'CA' },
    { id: 'rincon', name: 'Rincon Point', city: 'Carpinteria', state: 'CA' },
    { id: 'rincan', name: 'Rincan Reef', city: 'Nowhere', state: 'CA' },
  ];

  it('suggests the word for a typo in the first word of a longer name', () => {
    expect(suggestBeachSpelling('Huntingtn', rows)).toEqual({ text: 'Huntington', kind: 'beach' });
    expect(suggestBeachSpelling('Stensin', rows)).toEqual({ text: 'Stinson', kind: 'beach' });
  });

  it('gives no suggestion for a tie between two words, or under four letters', () => {
    expect(suggestBeachSpelling('Rincxn', rows)).toBeNull();
    expect(suggestBeachSpelling('Hnt', rows)).toBeNull();
  });
});
