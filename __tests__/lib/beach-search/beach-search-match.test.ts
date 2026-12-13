// The fixture must stay identical to quiver-native
// src/lib/__tests__/fixtures/beach-search-cases.json: both apps run the same cases.
import fixture from './fixtures/beach-search-cases.json';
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

    it('orders loading, results, suggestion, no coverage and no match', () => {
      expect(beachSearchViewState({ ...base, query: 'S' })).toBe('idle');
      expect(beachSearchViewState({ ...base, isLoading: true })).toBe('loading');
      expect(beachSearchViewState({ ...base, resultCount: 3 })).toBe('results');
      expect(beachSearchViewState({
        ...base,
        suggestion: { text: 'Stinson Beach', kind: 'beach' },
        coveragePlaceName: 'Stinson',
      })).toBe('suggestion');
      expect(beachSearchViewState({ ...base, coveragePlaceName: 'Tofino' })).toBe('no_coverage');
    });
  });
});
