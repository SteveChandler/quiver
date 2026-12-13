import { useCallback, useEffect, useRef, useState } from "react";
import { useTrackEvent } from "@/hooks/use-track-event";
import {
  beachSearchViewState,
  type BeachSearchViewState,
  type BeachSpellingSuggestion,
} from "@/lib/beach-search/beach-search-match";
import { canSearchPlaces, relevantPlaces, searchPlaces } from "@/lib/beach-search/place-search";

interface UseBeachSearchOutcomeInput {
  /** Where the search runs, e.g. "landing_hero", "beach_selector", "condition_alerts". */
  source: string;
  /** The settled query the results belong to (debounced). */
  query: string;
  isLoading: boolean;
  isError: boolean;
  resultCount: number;
  suggestion: BeachSpellingSuggestion | null;
  /** The raw search-text setter; applying a suggestion searches its text. */
  setQuery: (text: string) => void;
  /** Ask the map for the typed place when nothing matched, for the no-coverage line. */
  lookUpCoverage?: boolean;
  /** Wait this long after the last change before asking the map (a host that settles per key). */
  coverageDebounceMs?: number;
}

export interface BeachSearchOutcome {
  viewState: BeachSearchViewState;
  suggestion: BeachSpellingSuggestion | null;
  coveragePlaceName: string | null;
  /** The text typed before "Did you mean" was used; null when no suggestion is in use. */
  correctedFrom: string | null;
  applySuggestion: () => void;
  restoreTyped: () => void;
  /** Call from the surface's text handler: a new edit drops the correction. */
  clearCorrection: () => void;
  /** Call when the surfer picks a result, before the search text is cleared. */
  markPicked: () => void;
}

interface PlaceLookup {
  query: string;
  name: string | null;
}

interface SettledSearch {
  result_state: string;
  result_count: number;
  query_length: number;
  used_suggestion: boolean;
}

/**
 * The web twin of native `useBeachSearchOutcome`: which search state to show (loading,
 * error, Did you mean, no coverage, no match) and one settled `beach_search` event per search.
 * No query text is sent.
 */
export function useBeachSearchOutcome({
  source,
  query,
  isLoading,
  isError,
  resultCount,
  suggestion,
  setQuery,
  lookUpCoverage = true,
  coverageDebounceMs = 0,
}: UseBeachSearchOutcomeInput): BeachSearchOutcome {
  const { track } = useTrackEvent();
  const trimmed = query.trim();
  const [correctedFrom, setCorrectedFrom] = useState<string | null>(null);
  const candidateSuggestion = correctedFrom === null && resultCount === 0 ? suggestion : null;

  // Only a settled search of 3+ letters with no break asks the map, as on native.
  const noResults = trimmed.length >= 2 && !isLoading && !isError && resultCount === 0;
  const wantsPlace = lookUpCoverage && noResults && trimmed.length >= 3 && canSearchPlaces();
  const [placeLookup, setPlaceLookup] = useState<PlaceLookup | null>(null);

  useEffect(() => {
    if (!wantsPlace) return;
    const controller = new AbortController();
    const lookUp = (): void => {
      searchPlaces(trimmed, controller.signal)
        .then((places) => relevantPlaces(places, trimmed)[0]?.name ?? null)
        // A geocoder fault reads as "no place": never the error state, never a hidden suggestion.
        .catch((): null => null)
        .then((name) => {
          if (controller.signal.aborted) return;
          setPlaceLookup({ query: trimmed, name });
        });
    };
    if (coverageDebounceMs <= 0) {
      lookUp();
      return () => controller.abort();
    }
    const timer = setTimeout(lookUp, coverageDebounceMs);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [coverageDebounceMs, trimmed, wantsPlace]);

  const placeSettled = placeLookup !== null && placeLookup.query === trimmed;
  const placePending = wantsPlace && !placeSettled;
  const coveragePlaceName = wantsPlace && placeSettled ? placeLookup.name : null;

  const viewState = beachSearchViewState({
    query: trimmed,
    isLoading: isLoading || placePending,
    isError,
    resultCount,
    suggestion: candidateSuggestion,
    coveragePlaceName,
  });
  // A real place with no breaks wins over a spelling fix.
  const shownSuggestion = viewState === "no_coverage" ? null : candidateSuggestion;

  const settledRef = useRef<SettledSearch | null>(null);
  // After a pick the host fills the input with the beach name: that is not a new search.
  // Recording resumes when a real search starts (an edit, a suggestion, a restore, idle).
  const pickedRef = useRef(false);
  const emitSettled = useCallback((picked: boolean): void => {
    const settled = settledRef.current;
    if (!settled) return;
    settledRef.current = null;
    void track("beach_search", {
      debounceMs: 0,
      metadata: {
        ...settled,
        source,
        search_settled: true,
        picked,
        // A failed search is not a search with no results. Same rule as native.
        zero_results: settled.result_state !== "error" && settled.result_count === 0,
      },
    });
  }, [source, track]);

  useEffect(() => {
    if (viewState === "loading") return;
    if (viewState === "idle") {
      pickedRef.current = false;
      emitSettled(false);
      return;
    }
    if (pickedRef.current) return;
    settledRef.current = {
      result_state: viewState,
      result_count: resultCount,
      query_length: trimmed.length,
      used_suggestion: correctedFrom !== null,
    };
  }, [correctedFrom, emitSettled, resultCount, trimmed.length, viewState]);

  useEffect(() => () => emitSettled(false), [emitSettled]);

  const applySuggestion = useCallback((): void => {
    if (!shownSuggestion) return;
    pickedRef.current = false;
    setCorrectedFrom(trimmed);
    setQuery(shownSuggestion.text);
  }, [setQuery, shownSuggestion, trimmed]);

  const restoreTyped = useCallback((): void => {
    if (correctedFrom === null) return;
    pickedRef.current = false;
    setQuery(correctedFrom);
    setCorrectedFrom(null);
  }, [correctedFrom, setQuery]);

  const clearCorrection = useCallback((): void => {
    pickedRef.current = false;
    setCorrectedFrom(null);
  }, []);
  const markPicked = useCallback((): void => {
    emitSettled(true);
    pickedRef.current = true;
  }, [emitSettled]);

  return {
    viewState,
    suggestion: shownSuggestion,
    coveragePlaceName,
    correctedFrom,
    applySuggestion,
    restoreTyped,
    clearCorrection,
    markPicked,
  };
}
