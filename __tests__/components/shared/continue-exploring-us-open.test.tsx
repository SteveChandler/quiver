import React from "react";
import { render, screen } from "@testing-library/react";
import { ContinueExploring } from "@/components/shared/continue-exploring";

const US_OPEN_LINK = { name: "US Open of Surfing forecast" };

describe("ContinueExploring US Open link", () => {
  it("links the US Open forecast from Huntington Beach pages", () => {
    render(
      <ContinueExploring
        currentIntent="water-temp"
        citySlug="huntington-beach"
        cityName="Huntington Beach"
        stateSlug="ca"
        stateName="California"
      />,
    );

    const link = screen.getByRole("link", US_OPEN_LINK);
    expect(link).toHaveAttribute("href", "/us-open-of-surfing-forecast");
    expect(link).not.toHaveAttribute("rel");
  });

  it("does not show the US Open link for another city", () => {
    render(
      <ContinueExploring
        currentIntent="water-temp"
        citySlug="newport-beach"
        cityName="Newport Beach"
        stateSlug="ca"
        stateName="California"
      />,
    );

    expect(screen.queryByRole("link", US_OPEN_LINK)).not.toBeInTheDocument();
    expect(
      document.querySelector('a[href="/us-open-of-surfing-forecast"]'),
    ).toBeNull();
  });

  it("does not show the US Open link for another city whose slug starts with h", () => {
    render(
      <ContinueExploring
        currentIntent="water-temp"
        citySlug="half-moon-bay"
        cityName="Half Moon Bay"
        stateSlug="ca"
        stateName="California"
      />,
    );

    expect(screen.queryByRole("link", US_OPEN_LINK)).not.toBeInTheDocument();
    expect(
      document.querySelector('a[href="/us-open-of-surfing-forecast"]'),
    ).toBeNull();
  });
});
