import { useState, useCallback, useMemo, useEffect } from "react";
import { useDataFetcher } from "@/hooks/use-data-fetcher";
import { trackFallback } from "@/lib/monitoring/fallback-tracker";
import type { Beach } from "@/types/database";
import { debounce } from "@/lib/utils/debounce";
import { fetchBeachSearch, type BeachSearchResponse } from "@/lib/beach-search/fetch-beach-search";

const NO_SEARCH: BeachSearchResponse = { beaches: [], place: null, suggestion: null };

interface UseBeachAutocompleteOptions {
  debounceMs?: number;
  maxResults?: number;
  minQueryLength?: number;
  initialQuery?: string;
}

export function useBeachAutocomplete(options: UseBeachAutocompleteOptions = {}) {
  const {
    debounceMs = 300,
    maxResults = 5,
    minQueryLength = 2,
    initialQuery = "",
  } = options;

  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  // Memoize debounced query setter to prevent recreation
  const debouncedSetQuery = useMemo(
    () =>
      debounce((value: string) => {
        setDebouncedQuery(value);
      }, debounceMs),
    [debounceMs]
  );

  // Update debounced query when query changes
  useEffect(() => {
    debouncedSetQuery(query);
  }, [query, debouncedSetQuery]);

  // Memoized fetch function for beach search
  const fetchBeaches = useCallback(async (): Promise<BeachSearchResponse> => {
    if (debouncedQuery.length < minQueryLength) return NO_SEARCH;
    const result = await fetchBeachSearch(debouncedQuery);
    return { ...result, beaches: result.beaches.slice(0, maxResults) };
  }, [debouncedQuery, maxResults, minQueryLength]);

  const {
    data: searchResult,
    loading,
    error,
    refetch,
  } = useDataFetcher<BeachSearchResponse>(fetchBeaches, {
    immediate: false,
    // Picking a result fills the input and closes the menu. Only search typed text.
    skip: debouncedQuery.length >= minQueryLength && (!isOpen || query !== debouncedQuery),
    initialData: NO_SEARCH,
  });
  const suggestions: Beach[] | undefined = searchResult?.beaches;

  // Track autocomplete errors that are silently swallowed
  useEffect(() => {
    if (error) {
      trackFallback({ domain: 'search', field: 'autocomplete', fallbackValue: '[]' });
    }
  }, [error]);

  // Keyboard navigation handlers
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!isOpen || !suggestions || suggestions.length === 0) return;

      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          setSelectedIndex((prev) =>
            prev < suggestions.length - 1 ? prev + 1 : prev
          );
          break;
        case "ArrowUp":
          e.preventDefault();
          setSelectedIndex((prev) => (prev > 0 ? prev - 1 : 0));
          break;
        case "Escape":
          e.preventDefault();
          setIsOpen(false);
          setQuery("");
          setDebouncedQuery("");
          break;
      }
    },
    [isOpen, suggestions]
  );

  const handleSelect = useCallback((beach: Beach) => {
    setIsOpen(false);
    setQuery(beach.name);
    setDebouncedQuery(beach.name);
    setSelectedIndex(0);
    return beach;
  }, []);

  const clearSearch = useCallback(() => {
    setQuery("");
    setDebouncedQuery("");
    setIsOpen(false);
    setSelectedIndex(0);
  }, []);

  const handleQueryChange = useCallback((value: string) => {
    setQuery(value);
    setSelectedIndex(0);
    if (value.length < minQueryLength) {
      setIsOpen(false);
    } else {
      // Open dropdown immediately when query is valid length
      // API calls will still be debounced via debouncedQuery
      setIsOpen(true);
    }
  }, [minQueryLength]);

  return {
    query,
    debouncedQuery,
    suggestions: suggestions || [],
    /** The town or region the query names (full match count), for an area row or header. */
    place: searchResult?.place ?? null,
    /** "Did you mean" from the server, only when nothing matched. */
    spellingSuggestion: searchResult?.suggestion ?? null,
    loading,
    error,
    retry: refetch,
    isOpen,
    selectedIndex,
    setQuery: handleQueryChange,
    handleKeyDown,
    handleSelect,
    clearSearch,
    setIsOpen,
  };
}
