import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { UnifiedSurfCard } from "@/components/beach-detail/unified-surf-card";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";

jest.mock("@/components/share/share-sheet", () => ({
  ShareSheet: ({ title }: { title: string }) => <div data-testid="share-title">{title}</div>,
}));
jest.mock("@/lib/share/build-share-card-url", () => ({
  buildSurfCallShareUrl: jest.fn(() => "https://share-url.test/surf-call"),
}));

const { buildSurfCallShareUrl } = jest.requireMock("@/lib/share/build-share-card-url") as {
  buildSurfCallShareUrl: jest.Mock;
};

// Raw selector window 8-11 AM PST; the display window is 8-10:30 AM.
const surfCall = {
  verdict: "YES",
  bestWindowStart: "2026-12-01T16:00:00Z",
  bestWindowEnd: "2026-12-01T19:00:00Z",
  windowMinutes: 180,
  shortWindow: false,
  waveHeight: "3-4 ft",
  windDescription: "Light offshore",
  tideDescription: "Rising",
  tidePhase: "rising",
  tideHeight: null,
  whySentence: "Clean offshore wind lines up a quality swell.",
  lowForecastConfidence: false,
  score: 80,
  peakTime: "2026-12-01T17:00:00Z",
  trendTags: [],
  updatedAt: "2026-12-01T15:00:00Z",
} as unknown as SurfCallResult;

function renderCard(displayWindow?: { start: string | null; end: string | null } | null): void {
  render(
    <UnifiedSurfCard
      surfCall={surfCall}
      beachName="Big Jetty"
      beachTimezone="America/Los_Angeles"
      displayWindow={displayWindow}
    />,
  );
}

describe("UnifiedSurfCard window bounds", () => {
  beforeEach(() => buildSurfCallShareUrl.mockClear());

  it("prints the display pair in the card, share title and share image", () => {
    renderCard({ start: "2026-12-01T16:00:00Z", end: "2026-12-01T18:30:00Z" });

    expect(screen.getByText("10:30 AM")).toBeInTheDocument();
    expect(screen.queryByText("11:00 AM")).not.toBeInTheDocument();
    expect(screen.getByTestId("share-title")).toHaveTextContent("Big Jetty: 8:00 AM - 10:30 AM");
    expect(buildSurfCallShareUrl).toHaveBeenCalledWith(expect.objectContaining({ window: "8:00 AM - 10:30 AM" }));
  });

  it.each([
    ["no display window", undefined],
    ["a half display window", { start: "2026-12-01T16:00:00Z", end: null }],
  ])("falls back to the raw pair with %s", (_label, displayWindow) => {
    renderCard(displayWindow);

    expect(screen.getByText("11:00 AM")).toBeInTheDocument();
    expect(screen.getByTestId("share-title")).toHaveTextContent("Big Jetty: 8:00 AM - 11:00 AM");
    expect(document.body).not.toHaveTextContent(/undefined|Invalid Date/);
  });
});
