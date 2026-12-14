import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { getBeaches, getMapRegionSetBeaches, getNearbyBeaches } from "@/lib/map-beach-client";
import { useDataFetcher } from "@/hooks/use-data-fetcher";
import type { Beach } from "@/types/database";
import { matchWebBeaches } from "@/lib/beach-search/web-beach-search";
import {
  describeBeachSearchPlace,
  suggestBeachSpelling,
  type BeachSearchPlace,
  type BeachSpellingSuggestion,
} from "@/lib/beach-search/beach-search-match";

const MAX_DISTANCE_MILES = 30;

interface BeachSearchState {
  filteredBeaches: Beach[];
  resultsQuery: string;
  // True when `filteredBeaches` came from the whole catalogue. A pass that ran before
  // the catalogue loaded writes the same `resultsQuery` with no rows.
  resultsFromCatalog: boolean;
  searchQuery: string;
  selectedBeach: Beach | null;
  activeRegion: string | "ALL";
  filters: {
    beginnerFriendly: boolean;
    breakTypes: Set<string>;
  };
}

export function useBeachSearch() {
  const [state, setState] = useState<BeachSearchState>({
    filteredBeaches: [],
    resultsQuery: "",
    resultsFromCatalog: false,
    searchQuery: "",
    selectedBeach: null,
    activeRegion: "ALL",
    filters: {
      beginnerFriendly: false,
      breakTypes: new Set<string>(),
    },
  });

  // Separate state for beaches data to handle both loadBeaches and loadNearbyBeaches
  const [beachesState, setBeachesState] = useState<{
    beaches: Beach[];
    loading: boolean;
    error: string | null;
  }>({
    beaches: [],
    loading: false,
    error: null,
  });
  const [hasLoadedAllBeaches, setHasLoadedAllBeaches] = useState(false);
  // Only a failed catalogue load is a search error; a failed nearby load is not.
  const [catalogFailed, setCatalogFailed] = useState(false);
  // The last nearby result, kept apart from the catalogue a search loads into `beaches`.
  // An empty query browses this set, so no path back from a search (backspace, Clear all,
  // a late catalogue response) renders hundreds of markers and their forecast batches.
  // null until a nearby set has loaded.
  const [nearbyBeaches, setNearbyBeaches] = useState<Beach[] | null>(null);

  // State for beaches near the selected beach (not user location)
  const [selectedBeachNearby, setSelectedBeachNearby] = useState<Beach[]>([]);

  // Nearby lookups can overlap when the user chooses a region while the initial
  // location request is still resolving. Only the latest intent may update state.
  const nearbyRequestIdRef = useRef(0);
  const nearbyAbortControllerRef = useRef<AbortController | null>(null);
  const selectedNearbyAbortControllerRef = useRef<AbortController | null>(null);
  const nearbyPresentationSnapshotRef = useRef<{
    beaches: Beach[];
    resultsQuery: string;
    resultsFromCatalog: boolean;
    generation: number;
  } | null>(null);
  const filteredBeachesRef = useRef<Beach[]>([]);
  const resultsQueryRef = useRef("");
  const resultsFromCatalogRef = useRef(false);
  const presentationGenerationRef = useRef(0);
  const allBeachesLoadingRef = useRef(false);

  // Memoize fetch function to prevent infinite loops - only create once
  const fetchBeaches = useCallback(async () => {
    const result = await getBeaches();
    if (result.success && result.data) {
      return result.data;
    }
    throw new Error(result.error || "Failed to fetch beaches");
  }, []);

  const { data: beachesData } = useDataFetcher(fetchBeaches, {
    immediate: false,
  });

  // Sync useDataFetcher state with our local beaches state
  useEffect(() => {
    if (!beachesData) return;
    setBeachesState((prev) => ({
      ...prev,
      beaches: beachesData,
    }));
    if (beachesData.length > 0) {
      setHasLoadedAllBeaches(true);
    }
  }, [beachesData]);

  const { beaches, loading, error } = beachesState;

  useEffect(() => {
    filteredBeachesRef.current = state.filteredBeaches;
    resultsQueryRef.current = state.resultsQuery;
    resultsFromCatalogRef.current = state.resultsFromCatalog;
  }, [state.filteredBeaches, state.resultsQuery, state.resultsFromCatalog]);

  // Compute distinct regions from loaded beaches
  const regions = useMemo(() => {
    const unique = new Set<string>();
    for (const b of beaches || []) {
      const region = b?.region || b?.state;
      if (region) unique.add(region);
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [beaches]);

  // Memoize the filter + search pipeline
  const applyFiltersAndSearch = useCallback(
    (query: string, beachList: Beach[], activeRegion: string | "ALL", filters: BeachSearchState["filters"]) => {
      let working = beachList;

      // Region filter
      if (activeRegion !== "ALL") {
        working = working.filter(
          (b) => (b.region || b.state || "") === activeRegion,
        );
      }

      // Beginner-friendly filter
      if (filters.beginnerFriendly) {
        working = working.filter((b) => (b.skill_level || "").toLowerCase().includes("beginner"));
      }

      // Break type filter - use substring matching to handle descriptive break_type values
      // (e.g., "beach/reef break" matches both "beach" and "reef" filters).
      // "longboard" and "bodyboard" are board-type heuristics, not break_type values:
      //   longboard → mellow waves: beach or point breaks at beginner/intermediate skill
      //   bodyboard → shore break: beach breaks at any skill level
      if (filters.breakTypes && filters.breakTypes.size > 0) {
        working = working.filter((b) => {
          if (!b.break_type) return false;
          const breakTypeLower = b.break_type.toLowerCase();
          const skillLower = (b.skill_level || "").toLowerCase();

          return Array.from(filters.breakTypes).some((filterType) => {
            if (filterType === "longboard") {
              const mellowBreak = breakTypeLower.includes("beach") || breakTypeLower.includes("point");
              const mellowSkill = skillLower.includes("beginner") || (skillLower.includes("intermediate") && !skillLower.includes("advanced"));
              return mellowBreak && mellowSkill;
            }
            if (filterType === "bodyboard") {
              return breakTypeLower.includes("beach");
            }
            return breakTypeLower.includes(filterType);
          });
        });
      }

      if (!query.trim()) return working;
      // The shared matcher (same rows and order as native and the search API).
      return matchWebBeaches(query, working);
    },
    []
  );

  // Update filtered beaches when inputs change
  useEffect(() => {
    const hasSearchQuery = state.searchQuery.trim().length > 0;
    // Clearing a search while a nearby reload is pending keeps the search results up
    // until the new set lands, rather than flashing the previous area's beaches.
    // The reload resets `hasLoadedAllBeaches` when it lands, which re-runs this
    // effect against the nearby set.
    if (
      !hasSearchQuery &&
      hasLoadedAllBeaches &&
      nearbyPresentationSnapshotRef.current !== null
    ) {
      return;
    }

    const filtered = applyFiltersAndSearch(
      state.searchQuery,
      hasSearchQuery || nearbyBeaches === null ? beaches || [] : nearbyBeaches,
      state.activeRegion,
      state.filters
    );

    presentationGenerationRef.current += 1;
    filteredBeachesRef.current = filtered;
    const resultsQuery = state.searchQuery.trim();
    resultsQueryRef.current = resultsQuery;
    const resultsFromCatalog = hasSearchQuery && hasLoadedAllBeaches;
    resultsFromCatalogRef.current = resultsFromCatalog;

    setState((prev) => {
      const prevSelection = prev.selectedBeach;
      const selectionStillValid = prevSelection
        ? filtered.some((beach) => beach.id === prevSelection.id)
        : false;

      let nextSelection: Beach | null = null;

      if (hasSearchQuery) {
        nextSelection = filtered.length > 0 ? filtered[0] : null;
      } else if (selectionStillValid) {
        nextSelection = prevSelection;
      } else {
        nextSelection = filtered.length > 0 ? filtered[0] : null;
      }

      return {
        ...prev,
        filteredBeaches: filtered,
        resultsQuery,
        resultsFromCatalog,
        selectedBeach: nextSelection,
      };
    });
  }, [beaches, nearbyBeaches, hasLoadedAllBeaches, state.searchQuery, state.activeRegion, state.filters, applyFiltersAndSearch]);

  // Load all beaches function - defined before useEffect to avoid hoisting issues
  const loadBeaches = useCallback(async () => {
    if (allBeachesLoadingRef.current) {
      return;
    }

    allBeachesLoadingRef.current = true;
    setCatalogFailed(false);
    setBeachesState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const result = await fetchBeaches();
      setBeachesState({
        beaches: result,
        loading: false,
        error: null,
      });
      setHasLoadedAllBeaches(true);
    } catch (err) {
      console.error("Error loading beaches:", err);
      setCatalogFailed(true);
      setBeachesState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : "Failed to load beaches",
      }));
      setHasLoadedAllBeaches(false);
    } finally {
      allBeachesLoadingRef.current = false;
    }
  }, [fetchBeaches]);

  // Debounced search effect - separate from the main update logic
  useEffect(() => {
    if (!state.searchQuery.trim()) {
      return;
    }

    if (!hasLoadedAllBeaches && !allBeachesLoadingRef.current) {
      const timeoutId = setTimeout(() => {
        loadBeaches();
      }, 300);
      return () => clearTimeout(timeoutId);
    }
  }, [state.searchQuery, hasLoadedAllBeaches, loadBeaches]);

  const loadNearbyBeaches = useCallback(
    async (
      latitude: number,
      longitude: number,
      options?: { background?: boolean; regionSetId?: string },
    ) => {
      const requestId = nearbyRequestIdRef.current + 1;
      nearbyRequestIdRef.current = requestId;
      nearbyAbortControllerRef.current?.abort();
      const abortController = new AbortController();
      nearbyAbortControllerRef.current = abortController;

      setBeachesState((prev) => ({
        ...prev,
        loading: true,
        error: null,
      }));
      // Do not keep rendering the previous region while the latest explicit
      // location loads. The map will otherwise rebuild its camera leash from
      // stale beaches and clamp the new command back to the old coast.
      if (nearbyPresentationSnapshotRef.current === null) {
        nearbyPresentationSnapshotRef.current = {
          beaches: filteredBeachesRef.current,
          resultsQuery: resultsQueryRef.current,
          resultsFromCatalog: resultsFromCatalogRef.current,
          generation: presentationGenerationRef.current,
        };
      }
      if (!options?.background) {
        filteredBeachesRef.current = [];
        setState((prev) => ({
          ...prev,
          filteredBeaches: [],
          resultsQuery: "",
          resultsFromCatalog: false,
        }));
      }
 
      try {
        // A region dive loads that region's beaches, not a radius around its centre.
        const result = options?.regionSetId
          ? await getMapRegionSetBeaches(options.regionSetId, abortController.signal)
          : await getNearbyBeaches(
              latitude,
              longitude,
              MAX_DISTANCE_MILES,
              abortController.signal,
            );

        if (requestId !== nearbyRequestIdRef.current) return;
        if (!result.success) {
          throw new Error(result.error || "Failed to load nearby beaches");
        }

        if (result.data && result.data.length > 0) {
          if ((result as any).fallbackUsed) {
            // Surface spatial fallback in the browser so E2E tests can catch DB regressions
            console.warn(
              "Spatial function failed, falling back to client-side filtering"
            );
          }

          const sortedBeaches = [...result.data];

          // Update both main beaches state and filtered beaches
          setBeachesState({
            beaches: sortedBeaches,
            loading: false,
            error: null,
          });
          setNearbyBeaches(sortedBeaches);
          setHasLoadedAllBeaches(false);

          filteredBeachesRef.current = sortedBeaches;
          setState((prev) => ({
            ...prev,
            filteredBeaches: sortedBeaches,
            resultsQuery: "",
            resultsFromCatalog: false,
            selectedBeach: prev.selectedBeach,
          }));
          nearbyPresentationSnapshotRef.current = null;
        } else {
          // Handle empty result
          setBeachesState({
            beaches: [],
            loading: false,
            error: null,
          });
          setNearbyBeaches([]);
          setHasLoadedAllBeaches(false);

          filteredBeachesRef.current = [];
          setState((prev) => ({
            ...prev,
            filteredBeaches: [],
            resultsQuery: "",
            resultsFromCatalog: false,
            selectedBeach: null,
          }));
          nearbyPresentationSnapshotRef.current = null;
        }
      } catch (error) {
        if (requestId !== nearbyRequestIdRef.current) return;
        if (abortController.signal.aborted) return;
        console.error("Error loading nearby beaches:", error);
        setBeachesState((prev) => ({
          ...prev,
          loading: false,
          error:
            error instanceof Error
              ? error.message
              : "Failed to load nearby beaches",
        }));
        const previousPresentation = nearbyPresentationSnapshotRef.current;
        nearbyPresentationSnapshotRef.current = null;
        if (
          previousPresentation &&
          previousPresentation.generation === presentationGenerationRef.current
        ) {
          filteredBeachesRef.current = previousPresentation.beaches;
          setState((prev) => ({
            ...prev,
            filteredBeaches: previousPresentation.beaches,
            resultsQuery: previousPresentation.resultsQuery,
            resultsFromCatalog: previousPresentation.resultsFromCatalog,
          }));
        }
      } finally {
        if (nearbyAbortControllerRef.current === abortController) {
          nearbyAbortControllerRef.current = null;
        }
      }
    },
    [] // No dependencies to prevent recreation and infinite loops
  );

  // Load beaches near a selected beach (not user location)
  const loadNearbyBeachesForSelected = useCallback(
    async (beach: Beach) => {
      if (typeof beach.lat !== "number" || typeof beach.lon !== "number") {
        console.warn("[useBeachSearch] Selected beach has no coordinates");
        return;
      }

      selectedNearbyAbortControllerRef.current?.abort();
      const abortController = new AbortController();
      selectedNearbyAbortControllerRef.current = abortController;
      try {
        const result = await getNearbyBeaches(
          beach.lat,
          beach.lon,
          MAX_DISTANCE_MILES,
          abortController.signal,
        );

        if (!result.success) {
          throw new Error(result.error || "Failed to load nearby beaches");
        }

        if (result.data) {
          // Filter out the selected beach itself
          const nearby = result.data.filter((b) => b.id !== beach.id);
          setSelectedBeachNearby(nearby);
        }
      } catch (error) {
        if (abortController.signal.aborted) return;
        console.error("[useBeachSearch] Error loading nearby beaches for selected:", error);
      } finally {
        if (selectedNearbyAbortControllerRef.current === abortController) {
          selectedNearbyAbortControllerRef.current = null;
        }
      }
    },
    []
  );

  // Clear the selected beach nearby list
  const clearSelectedBeachNearby = useCallback(() => {
    selectedNearbyAbortControllerRef.current?.abort();
    selectedNearbyAbortControllerRef.current = null;
    setSelectedBeachNearby([]);
  }, []);

  useEffect(() => () => {
    nearbyAbortControllerRef.current?.abort();
    selectedNearbyAbortControllerRef.current?.abort();
  }, []);

  const setSearchQuery = useCallback((query: string) => {
    setState((prev) => ({ ...prev, searchQuery: query }));
  }, []);

  const clearSearch = useCallback(() => {
    setState((prev) => ({ ...prev, searchQuery: "" }));
  }, []);

  const setSelectedBeach = useCallback((beach: Beach | null) => {
    setState((prev) => ({ ...prev, selectedBeach: beach }));
  }, []);

  // Get beaches to show in the horizontal scroll (excluding selected beach)
  const nearbyBeachesForScroll = useMemo(() => {
    // When a beach is selected, prefer beaches near THAT beach (not user location)
    if (state.selectedBeach && selectedBeachNearby.length > 0) {
      return selectedBeachNearby.slice(0, 4);
    }

    // Fallback to filtered beaches (user location based)
    if (!state.filteredBeaches?.length) return [];

    if (state.selectedBeach) {
      return state.filteredBeaches
        .filter((beach) => beach.id !== state.selectedBeach!.id)
        .slice(0, 4);
    }

    return state.filteredBeaches.slice(0, 5);
  }, [state.filteredBeaches, state.selectedBeach, selectedBeachNearby]);

  // The search states (#889): the place a query names, "Did you mean" when nothing
  // matched, and loading or error until the whole catalogue has answered.
  const trimmedSearch = state.searchQuery.trim();
  const searchSettled =
    trimmedSearch.length > 0
    && hasLoadedAllBeaches
    && state.resultsFromCatalog
    && state.resultsQuery === trimmedSearch;
  const searchPlace = useMemo<BeachSearchPlace | null>(
    () => (searchSettled ? describeBeachSearchPlace(trimmedSearch, state.filteredBeaches) : null),
    [searchSettled, state.filteredBeaches, trimmedSearch],
  );
  const filtersActive =
    state.filters.beginnerFriendly || state.filters.breakTypes.size > 0 || state.activeRegion !== "ALL";
  // The catalogue has the break, but a filter hides it: not a typo and not a missing place.
  const searchHiddenByFilters = useMemo<boolean>(
    () => searchSettled
      && state.filteredBeaches.length === 0
      && filtersActive
      && matchWebBeaches(trimmedSearch, beaches).length > 0,
    [beaches, filtersActive, searchSettled, state.filteredBeaches.length, trimmedSearch],
  );
  const searchSuggestion = useMemo<BeachSpellingSuggestion | null>(
    () => (searchSettled && state.filteredBeaches.length === 0 && !searchHiddenByFilters
      ? suggestBeachSpelling(trimmedSearch, beaches)
      : null),
    [beaches, searchHiddenByFilters, searchSettled, state.filteredBeaches.length, trimmedSearch],
  );
  const searchError = trimmedSearch.length > 0 && catalogFailed && !hasLoadedAllBeaches;
  const searchPending = trimmedSearch.length > 0 && !searchSettled && !searchError;

  return {
    ...state,
    searchPlace,
    searchSuggestion,
    searchHiddenByFilters,
    searchPending,
    searchError,
    retrySearch: loadBeaches,
    beaches,
    loading,
    error,
    regions,
    loadBeaches,
    loadNearbyBeaches,
    loadNearbyBeachesForSelected,
    clearSelectedBeachNearby,
    setSearchQuery,
    clearSearch,
    setSelectedBeach,
    nearbyBeachesForScroll,
    // Filters API
    setActiveRegion: useCallback((region: string | "ALL") => {
      setState((prev) => ({ ...prev, activeRegion: region }));
    }, []),
    toggleBeginnerFriendly: useCallback(() => {
      setState((prev) => ({
        ...prev,
        filters: { ...prev.filters, beginnerFriendly: !prev.filters.beginnerFriendly },
      }));
    }, []),
    toggleBreakType: useCallback((type: string) => {
      setState((prev) => {
        const next = new Set(prev.filters.breakTypes);
        const key = type.toLowerCase();
        if (next.has(key)) next.delete(key); else next.add(key);
        return { ...prev, filters: { ...prev.filters, breakTypes: next } };
      });
    }, []),
    clearAllFilters: useCallback(() => {
      setState((prev) => ({
        ...prev,
        searchQuery: "",
        filters: {
          beginnerFriendly: false,
          breakTypes: new Set<string>(),
        },
      }));
    }, []),
  };
}
