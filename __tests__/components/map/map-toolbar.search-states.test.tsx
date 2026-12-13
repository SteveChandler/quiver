import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MapToolbar } from "@/components/map/map-toolbar";
import { useBeachSearchOutcome } from "@/hooks/use-beach-search-outcome";
import type { BeachSearchPlace, BeachSpellingSuggestion } from "@/lib/beach-search/beach-search-match";
import type { Beach } from "@/types/database";

const trackMock = jest.fn();
jest.mock("@/hooks/use-track-event", () => ({
  useTrackEvent: () => ({ track: trackMock }),
}));

const crystal = { id: "crystal", name: "Crystal Pier", city: "San Diego", state: "CA", lat: 32.79, lon: -117.25 } as Beach;

interface HarnessProps {
  initialQuery: string;
  results: Beach[];
  pending?: boolean;
  failed?: boolean;
  suggestion?: BeachSpellingSuggestion | null;
  place?: BeachSearchPlace | null;
  onSearchChange?: (query: string) => void;
  onSuggestionSelect?: (beach: Beach) => void;
  onPlaceSelect?: () => void;
  onRetrySearch?: () => void;
  hiddenByFilters?: boolean;
}

function Harness({
  initialQuery,
  results,
  pending = false,
  failed = false,
  suggestion = null,
  place = null,
  onSearchChange = jest.fn(),
  onSuggestionSelect = jest.fn(),
  onPlaceSelect = jest.fn(),
  onRetrySearch = jest.fn(),
  hiddenByFilters = false,
}: HarnessProps): React.JSX.Element {
  const [query, setQuery] = useState(initialQuery);
  const change = (next: string): void => {
    setQuery(next);
    onSearchChange(next);
  };
  const outcome = useBeachSearchOutcome({
    source: "map_search",
    query,
    isLoading: pending,
    isError: failed,
    resultCount: pending || failed ? 0 : results.length,
    suggestion,
    setQuery: change,
  });
  return (
    <MapToolbar
      searchQuery={query}
      onSearchChange={change}
      onClearSearch={jest.fn()}
      suggestions={results}
      onSuggestionSelect={onSuggestionSelect}
      onUseMyLocation={jest.fn()}
      filters={{ beginnerFriendly: false, breakTypes: new Set<string>() }}
      onToggleBeginner={jest.fn()}
      onToggleBreakType={jest.fn()}
      onClearAll={jest.fn()}
      hasActiveFilters={false}
      showSwellField={false}
      onToggleSwellField={jest.fn()}
      searchOutcome={outcome}
      searchPlace={place}
      onPlaceSelect={onPlaceSelect}
      onRetrySearch={onRetrySearch}
      searchHiddenByFilters={hiddenByFilters}
    />
  );
}

describe("MapToolbar search states (#889)", () => {
  beforeEach(() => jest.clearAllMocks());

  it("shows a failed search as an error with Try again, never as no match", async () => {
    const onRetrySearch = jest.fn();
    const user = userEvent.setup();
    render(<Harness initialQuery="San Diego" results={[]} failed onRetrySearch={onRetrySearch} />);

    expect(screen.getByTestId("map-search-error")).toHaveTextContent("Couldn't search right now.");
    expect(screen.queryByText(/No breaks/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try the search again" }));
    expect(onRetrySearch).toHaveBeenCalledTimes(1);
  });

  it("shows loading rows while the search is pending", () => {
    render(<Harness initialQuery="San Di" results={[]} pending />);
    expect(screen.getByTestId("map-search-loading")).toBeInTheDocument();
  });

  it("keeps the typed text until Did you mean is clicked", async () => {
    const onSearchChange = jest.fn();
    const user = userEvent.setup();
    render(
      <Harness
        initialQuery="Stensin beach"
        results={[]}
        suggestion={{ text: "Stinson Beach", kind: "beach" }}
        onSearchChange={onSearchChange}
      />,
    );

    const input = screen.getByRole("combobox", { name: "Search beaches, spots, or cities" });
    expect(input).toHaveValue("Stensin beach");
    expect(screen.getByText('No breaks match "Stensin beach".')).toBeInTheDocument();
    // The map dropdown is paper (#F5EEDC): ink text.
    expect(screen.getByTestId("map-search-empty")).toHaveAttribute("data-tone", "paper");
    expect(screen.getByText('No breaks match "Stensin beach".')).toHaveClass("text-ink");
    await user.click(screen.getByTestId("map-search-suggestion"));
    expect(onSearchChange).toHaveBeenCalledWith("Stinson Beach");
  });

  it("opens the area from a Places row and records one picked search", async () => {
    const onPlaceSelect = jest.fn();
    const onSearchChange = jest.fn();
    const user = userEvent.setup();
    render(
      <Harness
        initialQuery="San Diego"
        results={[crystal]}
        place={{ label: "San Diego, CA", kind: "town", count: 22 }}
        onPlaceSelect={onPlaceSelect}
        onSearchChange={onSearchChange}
      />,
    );

    expect(screen.getByText("Places")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Explore San Diego, CA, Town · 22 breaks" }));
    expect(onPlaceSelect).toHaveBeenCalledTimes(1);
    expect(onSearchChange).not.toHaveBeenCalled();
    expect(trackMock).toHaveBeenCalledTimes(1);
    expect(trackMock).toHaveBeenCalledWith("beach_search", expect.objectContaining({
      metadata: expect.objectContaining({ source: "map_search", picked: true, result_state: "results" }),
    }));
  });

  it("picks a break without changing the search text", async () => {
    const onSuggestionSelect = jest.fn();
    const onSearchChange = jest.fn();
    const user = userEvent.setup();
    render(
      <Harness
        initialQuery="Crystal"
        results={[crystal]}
        onSuggestionSelect={onSuggestionSelect}
        onSearchChange={onSearchChange}
      />,
    );

    await user.click(screen.getByRole("option", { name: /Crystal Pier/ }));
    expect(onSuggestionSelect).toHaveBeenCalledWith(crystal);
    expect(onSearchChange).not.toHaveBeenCalled();
    expect(trackMock).toHaveBeenCalledWith("beach_search", expect.objectContaining({
      metadata: expect.objectContaining({ source: "map_search", picked: true }),
    }));
  });

  it("says the filters hide the match, in place of no match and Did you mean", () => {
    render(
      <Harness
        initialQuery="Blacks"
        results={[]}
        suggestion={{ text: "Blocks Beach", kind: "beach" }}
        hiddenByFilters
      />,
    );
    const panel = screen.getByTestId("map-search-empty");
    expect(panel).toHaveAttribute("data-tone", "paper");
    expect(screen.getByText('No breaks match "Blacks" with these filters.')).toHaveClass("text-ink");
    expect(screen.queryByText(/Did you mean/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("map-search-suggestion")).not.toBeInTheDocument();
    expect(screen.queryByText(/Check the spelling/)).not.toBeInTheDocument();
  });
});
