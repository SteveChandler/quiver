import { render, screen } from "@testing-library/react";
import {
  BeachSearchAreaRow,
  BeachSearchCorrectionLine,
  BeachSearchStatePanel,
  placePickerHeader,
} from "@/components/beach-search/beach-search-states";
import type { BeachSearchOutcome } from "@/hooks/use-beach-search-outcome";
import type { BeachSearchPlace } from "@/lib/beach-search/beach-search-match";

describe("place counts in the shared search states (#889)", () => {
  // Web matches the full catalogue, so a town of 23 breaks reads 23, never "20+".
  const sanDiego: BeachSearchPlace = { label: "San Diego, CA", kind: "town", count: 23 };

  it("shows the exact count in the picker header", () => {
    expect(placePickerHeader(sanDiego)).toBe("Pick a break in San Diego, CA · 23");
  });

  it("shows the exact count on the area row", () => {
    render(<BeachSearchAreaRow place={sanDiego} onSelect={jest.fn()} />);
    expect(screen.getByRole("button", { name: "Explore San Diego, CA, Town · 23 breaks" })).toBeInTheDocument();
    expect(screen.getByText("Town · 23 breaks")).toBeInTheDocument();
  });

  it("keeps the singular for one break", () => {
    render(<BeachSearchAreaRow place={{ ...sanDiego, count: 1 }} onSelect={jest.fn()} />);
    expect(screen.getByText("Town · 1 break")).toBeInTheDocument();
  });
});

describe("state colours follow the host surface (tone)", () => {
  const outcome = (overrides: Partial<BeachSearchOutcome>): BeachSearchOutcome => ({
    viewState: "no_match",
    suggestion: null,
    coveragePlaceName: null,
    correctedFrom: null,
    applySuggestion: jest.fn(),
    restoreTyped: jest.fn(),
    clearCorrection: jest.fn(),
    markPicked: jest.fn(),
    ...overrides,
  });
  const suggestion = { text: "Stinson Beach", kind: "beach" } as const;

  it.each([
    ["paper", "text-ink", "text-[#AA4918]", "border-ink"],
    ["stage", "text-high", "text-white", "border-white/60"],
  ] as const)("%s tone: body, emphasis and Try again classes", (tone, body, emphasis, buttonBorder) => {
    const { rerender } = render(
      <BeachSearchStatePanel
        outcome={outcome({ viewState: "suggestion", suggestion })}
        query="Stensin beach"
        onRetry={jest.fn()}
        tone={tone}
        testIdPrefix="t"
      />,
    );
    expect(screen.getByTestId("t-empty")).toHaveAttribute("data-tone", tone);
    expect(screen.getByText('No breaks match "Stensin beach".')).toHaveClass(body);
    expect(screen.getByTestId("t-suggestion")).toHaveClass(body);
    // The suggested name stands out by weight and underline, not colour alone.
    expect(screen.getByText("Stinson Beach")).toHaveClass(emphasis, "font-bold", "underline");
    expect(screen.getByText('No breaks match "Stensin beach".')).not.toHaveClass(
      tone === "paper" ? "text-high" : "text-ink",
    );

    rerender(
      <BeachSearchStatePanel
        outcome={outcome({ viewState: "error" })}
        query="Stensin beach"
        onRetry={jest.fn()}
        tone={tone}
        testIdPrefix="t"
      />,
    );
    expect(screen.getByText("Couldn't search right now.")).toHaveClass(body);
    expect(screen.getByRole("button", { name: "Try the search again" })).toHaveClass(buttonBorder, "border", "font-bold");
  });

  it.each([
    ["paper", "text-ink/70", "text-[#AA4918]"],
    ["stage", "text-medium", "text-white"],
  ] as const)("%s tone: the correction line", (tone, quiet, emphasis) => {
    render(
      <BeachSearchCorrectionLine
        outcome={outcome({ viewState: "results", correctedFrom: "Stensin beach" })}
        shownText="Stinson Beach"
        tone={tone}
      />,
    );
    expect(screen.getByTestId("beach-search-correction")).toHaveClass(quiet);
    expect(screen.getByRole("button", { name: "Search Stensin beach" })).toHaveClass(emphasis, "font-bold", "underline");
  });

  it.each([
    ["paper", "text-ink"],
    ["stage", "text-high"],
  ] as const)("%s tone: the no-coverage line names the place, same words as native", (tone, body) => {
    render(
      <BeachSearchStatePanel
        outcome={outcome({ viewState: "no_coverage", coveragePlaceName: "Anaheim" })}
        query="Anaheim"
        onRetry={jest.fn()}
        tone={tone}
        emptyActions={<button type="button">Browse by state</button>}
        testIdPrefix="t"
      />,
    );
    expect(screen.getByTestId("t-empty")).toHaveAttribute("data-tone", tone);
    expect(screen.getByText("No Quiver breaks in Anaheim yet.")).toHaveClass(body);
    expect(screen.queryByTestId("t-suggestion")).toBeNull();
    expect(screen.getByRole("button", { name: "Browse by state" })).toBeInTheDocument();
  });
});
