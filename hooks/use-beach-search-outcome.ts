import { useCallback, useEffect, useRef, useState } from "react";
import { useTrackEvent } from "@/hooks/use-track-event";
import {
  beachSearchViewState,
  type BeachSearchViewState,
  type BeachSpellingSuggestion,
} from "@/lib/beach-search/beach-search-match";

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
}

export interface BeachSearchOutcome {
  viewState: BeachSearchViewState;
  suggestion: BeachSpellingSuggestion | null;
  /** The text typed before "Did you mean" was used; null when no suggestion is in use. */
  correctedFrom: string | null;
  applySuggestion: () => void;
  restoreTyped: () => void;
  /** Call from the surface's text handler: a new edit drops the correction. */
  clearCorrection: () => void;
  /** Call when the surfer picks a result, before the search text is cleared. */
  markPicked: () => void;
}

interface SettledSearch {
  result_state: string;
  result_count: number;
  query_length: number;
  used_suggestion: boolean;
}

/**
 * The web twin of native `useBeachSearchOutcome`: which search state to show (loading,
 * error, Did you mean, no match) and one settled `beach_search` event per search.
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
}: UseBeachSearchOutcomeInput): BeachSearchOutcome {
  const { track } = useTrackEvent();
  const trimmed = query.trim();
  const [correctedFrom, setCorrectedFrom] = useState<string | null>(null);
  const shownSuggestion = correctedFrom === null && resultCount === 0 ? suggestion : null;

  const viewState = beachSearchViewState({
    query: trimmed,
    isLoading,
    isError,
    resultCount,
    suggestion: shownSuggestion,
    // Web has no place lookup yet, so a coverage gap reads as no match.
    coveragePlaceName: null,
  });

  const settledRef = useRef<SettledSearch | null>(null);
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
        zero_results: settled.result_count === 0,
      },
    });
  }, [source, track]);

  useEffect(() => {
    if (viewState === "loading") return;
    if (viewState === "idle") {
      emitSettled(false);
      return;
    }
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
    setCorrectedFrom(trimmed);
    setQuery(shownSuggestion.text);
  }, [setQuery, shownSuggestion, trimmed]);

  const restoreTyped = useCallback((): void => {
    if (correctedFrom === null) return;
    setQuery(correctedFrom);
    setCorrectedFrom(null);
  }, [correctedFrom, setQuery]);

  const clearCorrection = useCallback((): void => setCorrectedFrom(null), []);
  const markPicked = useCallback((): void => emitSettled(true), [emitSettled]);

  return {
    viewState,
    suggestion: shownSuggestion,
    correctedFrom,
    applySuggestion,
    restoreTyped,
    clearCorrection,
    markPicked,
  };
}
