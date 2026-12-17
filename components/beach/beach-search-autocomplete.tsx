"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Command,
  CommandInput,
  CommandList,
  CommandGroup,
  CommandItem,
  CommandSeparator,
} from "@/components/ui/command";
import { Badge } from "@/components/ui/badge";
import { Loader2, ChevronRight, MapPin, Map as MapIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useBeachAutocomplete } from "@/hooks/use-beach-autocomplete";
import { useTrackEvent } from "@/hooks/use-track-event";
import type { Beach } from "@/types/database";
import type { BeachSearchResultClickMetadata } from "@/types/implicit-preferences";
import { useBeachSearchOutcome } from "@/hooks/use-beach-search-outcome";
import {
  BeachSearchAreaRow,
  BeachSearchCorrectionLine,
  BeachSearchStatePanel,
  placePickerHeader,
} from "@/components/beach-search/beach-search-states";
import { getBeachLocation } from "@/lib/utils/beach-card-utils";
import { beachNavigation } from "@/lib/navigation-utils";

interface BeachSearchAutocompleteProps {
  onSelect?: (beach: Beach) => void;
  placeholder?: string;
  className?: string;
  inputWrapperClassName?: string;
  inputClassName?: string;
  showCurrentConditions?: boolean;
  maxResults?: number;
  /**
   * Initial value for the search input.
   * Used by lazy-loading wrapper to preserve user input across component load.
   */
  initialValue?: string;
  /**
   * Optional callback invoked when the user presses Enter but no beach
   * selection is made or no suggestions are available. This is primarily
   * used by the landing hero to fall back to the map search with the
   * free-typed query.
   */
  onFallback?: (query: string) => void;
  /**
   * @deprecated This prop no longer affects Enter key behavior.
   * The component now always navigates to the highlighted suggestion on Enter.
   * Kept for backwards compatibility but has no effect.
   */
  requireExplicitSelection?: boolean;
  /**
   * Controls whether a single matching result should automatically be
   * selected on Enter. Defaults to true for backwards compatibility.
   */
  autoNavigateSingleResult?: boolean;
  /**
   * Optional listener for query changes so parents (like the landing hero)
   * can mirror the current search string for secondary actions.
   */
  onQueryChange?: (query: string) => void;
  /**
   * Analytics surface identifier for beach_search / beach_search_result_click
   * events (e.g., "home", "landing_hero", "tool_dawn_patrol"). Best-effort —
   * used to distinguish where a search originated.
   */
  source?: string;
}

/**
 * Beach Search Autocomplete Component
 *
 * Provides AllTrails-style autocomplete search with:
 * - Debounced search (300ms)
 * - Beach preview cards with conditions
 * - Keyboard navigation (arrow keys, enter, escape)
 * - Click to navigate to beach detail page
 */
export function BeachSearchAutocomplete({
  onSelect,
  placeholder = "Search surf spots...",
  className,
  inputWrapperClassName,
  inputClassName,
  showCurrentConditions = false,
  maxResults = 5,
  initialValue = "",
  onFallback,
  requireExplicitSelection = false,
  autoNavigateSingleResult = true,
  onQueryChange,
  source = "unknown",
}: BeachSearchAutocompleteProps) {
  const router = useRouter();
  const { track } = useTrackEvent();
  const {
    query,
    debouncedQuery,
    suggestions,
    place,
    spellingSuggestion,
    loading,
    error,
    retry,
    isOpen,
    selectedIndex,
    setQuery,
    handleKeyDown,
    handleSelect,
  } = useBeachAutocomplete({ maxResults, initialQuery: initialValue });

  const searchOutcome = useBeachSearchOutcome({
    source,
    query: debouncedQuery,
    isLoading: loading || debouncedQuery !== query,
    isError: Boolean(error),
    resultCount: suggestions.length,
    suggestion: spellingSuggestion,
    setQuery,
  });
  const { clearCorrection, markPicked, viewState } = searchOutcome;

  const handleQueryChange = useCallback(
    (value: string) => {
      setQuery(value);
      clearCorrection();
      onQueryChange?.(value);
    },
    [clearCorrection, onQueryChange, setQuery],
  );

  const handleBeachSelect = useCallback(
    (beach: Beach, position: number) => {
      // Emit result click BEFORE navigation so the event isn't cancelled by
      // page unload. beach_view fires separately when the user lands on the
      // target beach page — these are distinct events.
      const metadata: BeachSearchResultClickMetadata = {
        beach_id: beach.id,
        position,
        result_count: suggestions.length,
        query_length: debouncedQuery.length,
        source,
      };
      void track("beach_search_result_click", {
        beachId: beach.id,
        metadata,
      });

      markPicked();
      handleSelect(beach);

      if (onSelect) {
        onSelect(beach);
      } else {
        // Default behavior: navigate to beach detail page using hierarchical URLs
        beachNavigation.navigateToBeach(router, beach);
      }
    },
    [
      debouncedQuery.length,
      handleSelect,
      markPicked,
      onSelect,
      router,
      source,
      suggestions.length,
      track,
    ],
  );

  const handleEnterKey = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== "Enter") return;

      const trimmedQuery = query.trim();

      // If there are no suggestions (or dropdown is closed), allow parents
      // to handle the query via fallback (e.g., map search) while still
      // preserving free-typed behavior.
      if (!isOpen || suggestions.length === 0) {
        if (onFallback && trimmedQuery) {
          e.preventDefault();
          onFallback(trimmedQuery);
        }
        return;
      }

      // Exactly one result: optionally auto-navigate for smooth flows.
      if (suggestions.length === 1 && autoNavigateSingleResult) {
        e.preventDefault();
        handleBeachSelect(suggestions[0], 0);
        return;
      }

      // Multiple results: navigate to the highlighted/first result
      // When requireExplicitSelection is true (landing page), still allow
      // Enter key navigation to provide better UX
      e.preventDefault();
      handleBeachSelect(suggestions[selectedIndex], selectedIndex);
    },
    [
      autoNavigateSingleResult,
      handleBeachSelect,
      isOpen,
      onFallback,
      query,
      selectedIndex,
      suggestions,
    ],
  );

  const showDropdown = isOpen && query.length >= 2;
  const openPlace = useCallback((): void => {
    if (!place) return;
    markPicked();
    // The typed text, not the label: the matcher does not resolve "Leucadia, Encinitas, CA".
    router.push(`/map?search=${encodeURIComponent(debouncedQuery.trim())}`);
  }, [debouncedQuery, markPicked, place, router]);

  return (
    <Command
      shouldFilter={false}
      className={cn("relative overflow-visible bg-transparent", className)}
      onKeyDown={(e) => {
        handleKeyDown(e);
        handleEnterKey(e);
      }}
    >
      <div
        className={cn(
          "relative rounded-lg border bg-background shadow-sm",
          inputWrapperClassName,
        )}
      >
        <CommandInput
          placeholder={placeholder}
          value={query}
          onValueChange={handleQueryChange}
          className={cn("border-none focus:ring-0", inputClassName)}
        />
        {loading && (
          <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-muted-foreground" />
        )}
      </div>

      {showDropdown && (
        <CommandList
          className={cn(
            "absolute top-full inset-x-0 z-50 mt-1",
            "max-h-[min(60vh,480px)] overflow-y-auto",
            "rounded-lg border bg-background shadow-lg",
          )}
        >
          <BeachSearchCorrectionLine tone="stage" outcome={searchOutcome} shownText={query} />
          {/* One state set for every web beach search (#889). An error never reads
              as no match. */}
          <BeachSearchStatePanel
            tone="stage"
            outcome={searchOutcome}
            query={debouncedQuery}
            onRetry={() => void retry()}
            testIdPrefix="beach-autocomplete"
          />
          {viewState === "error" && (
            <div className="px-4 pb-4 text-center">
              <Link
                href="/beaches/usa"
                prefetch={false}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm font-medium text-foreground hover:bg-muted focus:outline-none focus:ring-2 focus:ring-ring transition-colors"
              >
                <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
                Browse all beaches by state
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          )}

          {place && !onSelect && suggestions.length > 0 && viewState === "results" && (
            <CommandGroup heading="Places">
              <div className="p-1">
                <BeachSearchAreaRow place={place} onSelect={openPlace} />
              </div>
            </CommandGroup>
          )}

          {suggestions.length > 0 && viewState === "results" && (
            <CommandGroup heading={place && onSelect ? placePickerHeader(place) : "Surf Spots"}>
              {suggestions.map((beach, index) => (
                <CommandItem
                  key={beach.id}
                  onSelect={() => handleBeachSelect(beach, index)}
                  className={cn(
                    "cursor-pointer",
                    index === selectedIndex && "bg-accent",
                  )}
                >
                  <BeachSuggestionCard
                    beach={beach}
                    showCurrentConditions={showCurrentConditions}
                  />
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {/* Always-visible footer escape hatch — keeps "browse by state"
              reachable even when results are showing. Plain Link rather
              than a CommandItem so cmdk's keyboard navigation doesn't
              treat it as a result and so the user gets a real anchor
              focus ring. Hidden when the empty-state or error-state branch
              already renders its own browse link to avoid duplication. */}
          {viewState !== "error" && viewState !== "loading" && (
            <>
              <CommandSeparator />
              <div className="p-2">
                <Link
                  href="/beaches/usa"
                  prefetch={false}
                  className="flex items-center justify-between gap-2 rounded-sm px-2 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
                    Don&apos;t see your spot? Browse by state
                  </span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </>
          )}
        </CommandList>
      )}
    </Command>
  );
}

/**
 * Beach Suggestion Card - Internal component for preview display
 */
function BeachSuggestionCard({
  beach,
  showCurrentConditions = false,
}: {
  beach: Beach;
  showCurrentConditions?: boolean;
}) {
  // Calculate condition indicator based on average rating
  const getConditionBadge = () => {
    if (!showCurrentConditions || !beach.average_rating) return null;

    const rating = beach.average_rating;
    let variant: "default" | "secondary" | "destructive" = "default";
    let label = "";

    if (rating >= 4.0) {
      variant = "default"; // Green
      label = "GOOD";
    } else if (rating >= 3.0) {
      variant = "secondary"; // Yellow
      label = "FAIR";
    } else {
      variant = "destructive"; // Red
      label = "POOR";
    }

    return (
      <Badge variant={variant} className="ml-2 text-xs">
        {label}
      </Badge>
    );
  };

  return (
    <div className="flex items-center justify-between w-full gap-2">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1 mb-1">
          <MapPin className="h-3 w-3 text-muted-foreground shrink-0" />
          <p className="font-medium truncate">{beach.name}</p>
          {getConditionBadge()}
        </div>
        <p className="text-sm text-muted-foreground truncate">
          {getBeachLocation(beach)} ·
          {beach.break_type && `${beach.break_type} · `}⭐{" "}
          {beach.average_rating?.toFixed(1) || "N/A"}
        </p>
      </div>
      <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
    </div>
  );
}
