"use client";

import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import type { BeachSearchOutcome } from "@/hooks/use-beach-search-outcome";
import type { BeachSearchPlace } from "@/lib/beach-search/beach-search-match";

// Same words as native (`beach-search-states.tsx`). Web matches the full catalogue in
// memory, so `place.count` is the true total and shows exactly (no "20+" cap).
function formatPlaceBreakCount(count: number): string {
  return count === 1 ? "1 break" : `${count} breaks`;
}

/** "Pick a break in San Diego, CA · 23": the header over a picker's place results. */
export function placePickerHeader(place: BeachSearchPlace): string {
  return `Pick a break in ${place.label} · ${place.count}`;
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

/**
 * The surface a state sits on. Each host passes its own, so the text reads on it:
 * - `paper`: cream paper (`--paper` and its variants) with ink text.
 * - `stage`: the twilight stage and its navy cards (`bg-background`, and `bg-white` /
 *   `bg-gray-50`, which `.theme-retro-dark` paints navy) with the white-on-dark tiers.
 */
export type BeachSearchTone = "paper" | "stage";

interface ToneClasses {
  /** Body text: the empty line, "Did you mean". */
  body: string;
  /** Secondary text: "Showing …". */
  quiet: string;
  /** The suggested name and the "Search <typed>" link: bold and underlined, not colour alone. */
  emphasis: string;
  suggestionBorder: string;
  skeleton: string;
  button: string;
  focus: string;
}

const TONE_CLASSES: Record<BeachSearchTone, ToneClasses> = {
  // Ink 16:1 and ink at 70% 6.6:1 on paper; orange ink #AA4918 4.8:1 (style guide links).
  paper: {
    body: "text-ink",
    quiet: "text-ink/70",
    emphasis: "font-bold text-[#AA4918] underline underline-offset-2",
    suggestionBorder: "border-[#AA4918]",
    skeleton: "bg-[#E5D4B3]/60",
    button: "border-ink text-ink hover:bg-[#E5D4B3]",
    focus: "focus:ring-ink",
  },
  // White-on-dark tiers: text-high 7.4:1 and text-medium 5.4:1 on the lightest host (#354090).
  stage: {
    body: "text-high",
    quiet: "text-medium",
    emphasis: "font-bold text-white underline underline-offset-2",
    suggestionBorder: "border-[#F78E42]",
    skeleton: "bg-muted",
    button: "border-white/60 text-white hover:bg-muted",
    focus: "focus:ring-[#F78E42]",
  },
};

interface BeachSearchCorrectionLineProps {
  outcome: BeachSearchOutcome;
  shownText: string;
  tone: BeachSearchTone;
}

/** "Showing Stinson Beach. Search Stensin beach": one click back to what was typed. */
export function BeachSearchCorrectionLine({
  outcome,
  shownText,
  tone,
}: BeachSearchCorrectionLineProps): React.JSX.Element | null {
  const typed = outcome.correctedFrom;
  if (typed === null) return null;
  const classes = TONE_CLASSES[tone];
  return (
    <p className={`px-2 py-1 text-xs ${classes.quiet}`} data-testid="beach-search-correction" data-tone={tone}>
      {`Showing ${shownText.trim()}. `}
      <button
        type="button"
        onClick={outcome.restoreTyped}
        onMouseDown={(event) => event.preventDefault()}
        className={`${classes.emphasis} focus:outline-none focus:ring-2 ${classes.focus}`}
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
  /** The host surface, so the text takes the host's colours. */
  tone: BeachSearchTone;
  /** Links under the empty line, such as Browse by state. */
  emptyActions?: ReactNode;
  /** The query matches a break that the host's filters hide: say so, with no suggestion. */
  hiddenByFilters?: boolean;
  testIdPrefix: string;
}

/**
 * Loading, error, Did you mean, no coverage and no match: one copy set for every web beach search,
 * the same words as native. Renders nothing while idle or when there are results.
 */
export function BeachSearchStatePanel({
  outcome,
  query,
  onRetry,
  tone,
  emptyActions,
  hiddenByFilters = false,
  testIdPrefix,
}: BeachSearchStatePanelProps): React.JSX.Element | null {
  const { viewState, suggestion, coveragePlaceName } = outcome;
  const trimmed = query.trim();
  const classes = TONE_CLASSES[tone];

  if (viewState === "idle" || viewState === "results") return null;

  if (viewState === "loading") {
    return (
      <div data-testid={`${testIdPrefix}-loading`} data-tone={tone} aria-label="Searching beaches" className="space-y-1 p-1">
        <div className={`h-9 rounded ${classes.skeleton}`} />
        <div className={`h-9 rounded ${classes.skeleton}`} />
        <div className={`h-9 rounded ${classes.skeleton}`} />
      </div>
    );
  }

  if (viewState === "error") {
    return (
      <div role="alert" className="flex flex-col items-center px-4 py-4 text-center" data-testid={`${testIdPrefix}-error`} data-tone={tone}>
        <p className={`text-sm ${classes.body}`}>Couldn&apos;t search right now.</p>
        <button
          type="button"
          onClick={onRetry}
          onMouseDown={(event) => event.preventDefault()}
          aria-label="Try the search again"
          className={`mt-2 inline-flex min-h-11 items-center justify-center rounded-md border px-3 py-2 text-sm font-bold focus:outline-none focus:ring-2 ${classes.button} ${classes.focus}`}
        >
          Try again
        </button>
      </div>
    );
  }

  if (hiddenByFilters) {
    return (
      <div className="flex flex-col items-center px-3 py-3 text-center" data-testid={`${testIdPrefix}-empty`} data-tone={tone}>
        <p className={`py-2 text-sm ${classes.body}`}>{`No breaks match "${trimmed}" with these filters.`}</p>
        {emptyActions}
      </div>
    );
  }

  const emptyLine = viewState === "no_coverage" && coveragePlaceName
    ? `No Quiver breaks in ${coveragePlaceName} yet.`
    : suggestion
      ? `No breaks match "${trimmed}".`
      : `No breaks or towns match "${trimmed}". Check the spelling or try a town.`;

  return (
    <div className="flex flex-col items-center px-3 py-3 text-center" data-testid={`${testIdPrefix}-empty`} data-tone={tone}>
      {suggestion ? (
        <button
          type="button"
          onClick={outcome.applySuggestion}
          onMouseDown={(event) => event.preventDefault()}
          data-testid={`${testIdPrefix}-suggestion`}
          className={`w-full rounded-md border-[1.5px] border-dashed px-3 py-2 text-left text-sm focus:outline-none focus:ring-2 ${classes.suggestionBorder} ${classes.body} ${classes.focus}`}
        >
          Did you mean <b className={classes.emphasis}>{suggestion.text}</b>?
        </button>
      ) : null}
      <p className={`py-2 text-sm ${classes.body}`}>{emptyLine}</p>
      {emptyActions}
    </div>
  );
}
