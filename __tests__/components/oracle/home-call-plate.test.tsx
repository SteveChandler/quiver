/**
 * @jest-environment jsdom
 */

import React from "react";
import { render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { HomeCallPlate } from "@/components/oracle/zine/home-call-plate";

jest.mock("@/components/oracle/zine/home-hero-media", () => ({
  HomeHeroMedia: ({ children }: React.PropsWithChildren) => children,
}));

function renderPlate(verdict: "no" | null = null): void {
  render(
    <HomeCallPlate
      beachName="Swami's"
      lat={33.03}
      lon={-117.29}
      photoUrl={null}
      verdict={verdict}
      reason={verdict === "no" ? "Tide too low." : null}
      score={null}
      waveHeight="3-4ft"
      swellDirection="WNW"
      swellPeriod={13}
      swellPartition={null}
      windSpeed={6}
      windDirection="E"
      tideHeight={2.4}
      tideDirection="rising"
      waterTemp={60}
      bestWindowTime="7:00 AM"
    />,
  );
}

describe("HomeCallPlate condition strip", () => {
  it("keeps the real skip reason without blaming the swell", () => {
    renderPlate("no");

    expect(screen.getByText("Skip this one")).toBeInTheDocument();
    expect(screen.getByText("Tide too low.")).toBeInTheDocument();
    expect(screen.queryByText(/wait for swell/i)).not.toBeInTheDocument();
  });

  it("labels the height at the beach SURF, never SWELL", () => {
    renderPlate();

    const strip = screen.getByRole("group", { name: "Current conditions" });
    expect(within(strip).getByText("SURF")).toBeInTheDocument();
    expect(within(strip).queryByText("SWELL")).not.toBeInTheDocument();
  });

  it("keeps the height and the swell direction and period under the SURF label", () => {
    renderPlate();

    const cell = screen.getByText("SURF").closest("div")!.parentElement as HTMLElement;
    expect(within(cell).getByTestId("hero-wave-height")).toHaveTextContent("3-4ft");
    expect(cell).toHaveTextContent("WNW @ 13s");
  });
});
