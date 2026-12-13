"use client";

import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import type { BeachSearchOutcome } from "@/hooks/use-beach-search-outcome";
import type { BeachSearchPlace } from "@/lib/beach-search/beach-search-match";

// Same cap and words as native (`beach-search-states.tsx`): native shows at most 20 results.
const PLACE_COUNT_CAP = 20;

function formatPlaceBreakCount(count: number): string {
  if (count >= PLACE_COUNT_CAP) return `${PLACE_COUNT_CAP}+ breaks`;
  return count === 1 ? "1 break" : `${count} breaks`;
}

/** "Pick a break in San Diego, CA · 12": the header over a picker's place results. */
export function placePickerHeader(place: BeachSearchPlace): string {
  const count = place.count >= PLACE_COUNT_CAP ? `${PLACE_COUNT_CAP}+` : `${place.count}`;
  return `Pick a break in ${place.label} · ${count}`;
}

const PLACE_KIND_LABEL: Record<BeachSearchPlace["kind"], string> = {
  alias: "Area",
  town: "Town",
  region: "Region",
};

interface BeachSearchAreaRowProps {
  place: BeachSearchPlace;
  onSelect: () => void;
}

/** A town or region from the search. In discovery it opens the area; it never picks a beach. */
export function BeachSearchAreaRow({ place, onSelect }: BeachSearchAreaRowProps): React.JSX.Element {
  const detail = `${PLACE_KIND_LABEL[place.kind]} · ${formatPlaceBreakCount(place.count)}`;
  return (
    <button
      type="button"
      onClick={onSelect}
      onMouseDown={(event) => event.preventDefault()}
      aria-label={`Explore ${place.label}, ${detail}`}
      data-testid="beach-search-area-row"
      className="flex min-h-11 w-full items-center gap-2 rounded-md border border-[#06765F] bg-[#E6EAD4] px-3 py-2 text-left text-[#11100D] focus:outline-none focus:ring-2 focus:ring-[#11100D]"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{place.label}</span>
        <span className="block truncate text-xs text-[#4A463C]">{detail}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-[#4A463C]" aria-hidden="true" />
    </button>
  );
}

interface BeachSearchCorrectionLineProps {
  outcome: BeachSearchOutcome;
  shownText: string;
}

/** "Showing Stinson Beach. Search Stensin beach": one click back to what was typed. */
export function BeachSearchCorrectionLine({
  outcome,
  shownText,
}: BeachSearchCorrectionLineProps): React.JSX.Element | null {
  const typed = outcome.correctedFrom;
  if (typed === null) return null;
  return (
    <p className="px-2 py-1 text-xs text-[#4A463C]" data-testid="beach-search-correction">
      {`Showing ${shownText.trim()}. `}
      <button
        type="button"
        onClick={outcome.restoreTyped}
        onMouseDown={(event) => event.preventDefault()}
        className="font-bold text-[#AA4918] underline focus:outline-none focus:ring-2 focus:ring-[#11100D]"
      >
        {`Search ${typed}`}
      </button>
    </p>
  );
}

interface BeachSearchStatePanelProps {
  outcome: BeachSearchOutcome;
  query: string;
  onRetry: () => void;
  /** Links under the empty line, such as Browse by state. */
  emptyActions?: ReactNode;
  testIdPrefix: string;
}

const ghostButtonClass =
  "mt-2 inline-flex min-h-11 items-center justify-center rounded-md border border-[#11100D] px-3 py-2 text-sm font-medium text-[#11100D] hover:bg-[#E5D4B3] focus:outline-none focus:ring-2 focus:ring-[#11100D]";

/**
 * Loading, error, Did you mean and no match: one copy set for every web beach search,
 * the same words as native. Renders nothing while idle or when there are results.
 */
export function BeachSearchStatePanel({
  outcome,
  query,
  onRetry,
  emptyActions,
  testIdPrefix,
}: BeachSearchStatePanelProps): React.JSX.Element | null {
  const { viewState, suggestion } = outcome;
  const trimmed = query.trim();

  if (viewState === "idle" || viewState === "results") return null;

  if (viewState === "loading") {
    return (
      <div data-testid={`${testIdPrefix}-loading`} aria-label="Searching beaches" className="space-y-1 p-1">
        <div className="h-9 rounded bg-[#E5D4B3]/60" />
        <div className="h-9 rounded bg-[#E5D4B3]/60" />
        <div className="h-9 rounded bg-[#E5D4B3]/60" />
      </div>
    );
  }

  if (viewState === "error") {
    return (
      <div role="alert" className="flex flex-col items-center px-4 py-4 text-center" data-testid={`${testIdPrefix}-error`}>
        <p className="text-sm text-[#4A463C]">Couldn&apos;t search right now.</p>
        <button
          type="button"
          onClick={onRetry}
          onMouseDown={(event) => event.preventDefault()}
          aria-label="Try the search again"
          className={ghostButtonClass}
        >
          Try again
        </button>
      </div>
    );
  }

  const emptyLine = suggestion
    ? `No breaks match "${trimmed}".`
    : `No breaks or towns match "${trimmed}". Check the spelling or try a town.`;

  return (
    <div className="flex flex-col items-center px-3 py-3 text-center" data-testid={`${testIdPrefix}-empty`}>
      {suggestion ? (
        <button
          type="button"
          onClick={outcome.applySuggestion}
          onMouseDown={(event) => event.preventDefault()}
          data-testid={`${testIdPrefix}-suggestion`}
          className="w-full rounded-md border-[1.5px] border-dashed border-[#AA4918] px-3 py-2 text-left text-sm text-[#11100D] focus:outline-none focus:ring-2 focus:ring-[#11100D]"
        >
          Did you mean <b className="text-[#AA4918]">{suggestion.text}</b>?
        </button>
      ) : null}
      <p className="py-2 text-sm text-[#4A463C]">{emptyLine}</p>
      {emptyActions}
    </div>
  );
}
