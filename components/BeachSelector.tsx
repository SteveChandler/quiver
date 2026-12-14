"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useBeachAutocomplete } from "@/hooks/use-beach-autocomplete";
import type { ClientBeach } from "@/lib/data/client";
import type { Beach } from "@/types/database";
import { useBeachSearchOutcome } from "@/hooks/use-beach-search-outcome";
import {
  BeachSearchCorrectionLine,
  BeachSearchStatePanel,
  placePickerHeader,
} from "@/components/beach-search/beach-search-states";

export function BeachSelector({
  onBeachSelected,
  initialValue,
  inputId,
}: {
  onBeachSelected: (beach: ClientBeach) => void;
  initialValue?: string;
  inputId?: string;
}) {
  const generatedId = useId();
  const previousInitialValue = useRef(initialValue);
  const [selectedName, setSelectedName] = useState(initialValue ?? "");
  const {
    query, debouncedQuery, suggestions, place, spellingSuggestion, loading, error, retry,
    isOpen, setIsOpen, setQuery, clearSearch,
  } = useBeachAutocomplete({ minQueryLength: 1, maxResults: 20 });
  const pending = loading || debouncedQuery !== query;
  const hasResults = !pending && !error && suggestions.length > 0;
  // The shared states start at 2 letters: below that, only results open the dropdown.
  const showDropdown = isOpen && Boolean(query) && (query.trim().length >= 2 || hasResults);
  const searchOutcome = useBeachSearchOutcome({
    source: "beach_selector",
    query: debouncedQuery,
    isLoading: pending,
    isError: Boolean(error),
    resultCount: suggestions.length,
    suggestion: spellingSuggestion,
    setQuery,
  });

  useEffect(() => {
    if (previousInitialValue.current === initialValue) return;
    previousInitialValue.current = initialValue;
    if (initialValue === undefined || initialValue === query || initialValue === selectedName) return;
    clearSearch();
    setSelectedName(initialValue);
  }, [initialValue, query, selectedName, clearSearch]);

  const selectBeach = (beach: Beach): void => {
    // A committed label must not trigger a second search.
    searchOutcome.markPicked();
    clearSearch();
    setSelectedName(beach.name);
    onBeachSelected({
      id: beach.id,
      name: beach.name,
      latitude: beach.lat,
      longitude: beach.lon,
    });
  };

  const typeName = (value: string): void => {
    searchOutcome.clearCorrection();
    if (value) setQuery(value);
    else clearSearch();
    setSelectedName("");
    onBeachSelected({ id: "", name: value, latitude: 0, longitude: 0 });
  };

  return (
    <div
      className="relative"
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget) || !isOpen) return;
        setIsOpen(false);
        if (pending || error || selectedName) return;
        // Never guess which regional jetty or nearby break the surfer meant.
        const exact = suggestions.find((b) => b.name.toLowerCase() === query.trim().toLowerCase());
        if (exact) selectBeach(exact);
      }}
    >
      <input
        id={inputId ?? `${generatedId}-beach-input`}
        aria-label="Search beaches"
        className="border rounded p-2 w-full"
        value={selectedName || query}
        placeholder="Type or select a beach"
        onChange={(event) => typeName(event.target.value)}
        onFocus={() => setIsOpen(!!query)}
        data-testid="beach-search-input"
      />
      {selectedName && (
        <button
          type="button"
          className="absolute top-1/2 right-2 -translate-y-1/2 transform p-1 text-gray-400 hover:text-gray-600 focus-ring"
          onClick={() => typeName("")}
          title="Clear selection"
          aria-label="Clear selected beach"
        >
          <span aria-hidden="true">×</span>
        </button>
      )}
      {showDropdown && (
        <div className="absolute top-full left-0 right-0 z-50 mt-1 border rounded bg-white shadow-lg max-h-60 overflow-auto">
          <BeachSearchCorrectionLine tone="stage" outcome={searchOutcome} shownText={query} />
          {hasResults ? (
            <ul aria-label={place ? placePickerHeader(place) : "Beaches"}>
              {place ? (
                <li className="px-2 pt-2 text-xs font-bold text-gray-600">{placePickerHeader(place)}</li>
              ) : null}
              {suggestions.map((beach) => (
                <li key={beach.id}>
                  <button
                    type="button"
                    className="w-full p-2 text-left hover:bg-gray-100 focus-ring"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectBeach(beach)}
                  >
                    {beach.name}
                    <span className="block text-sm text-gray-600">
                      {[beach.city, beach.state].filter(Boolean).join(", ")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <BeachSearchStatePanel
              tone="stage"
              outcome={searchOutcome}
              query={debouncedQuery}
              onRetry={() => void retry()}
              testIdPrefix="beach-selector"
            />
          )}
        </div>
      )}
    </div>
  );
}
