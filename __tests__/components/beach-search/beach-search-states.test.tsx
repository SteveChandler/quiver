import { render, screen } from "@testing-library/react";
import { BeachSearchAreaRow, placePickerHeader } from "@/components/beach-search/beach-search-states";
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
