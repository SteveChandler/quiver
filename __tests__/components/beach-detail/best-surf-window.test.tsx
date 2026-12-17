import { render, screen } from "@testing-library/react";
import { BestSurfWindow } from "@/components/beach-detail/best-surf-window";
import { data } from "@/lib/data/client";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";

jest.mock("@/lib/data/client", () => ({
  data: { intel: { getDaily: jest.fn() } },
}));
jest.mock("next/navigation", () => ({
  usePathname: jest.fn(() => "/beach/123"),
}));

describe("BestSurfWindow", () => {
  const defaultProps = {
    beachId: "test-beach-123",
    beachName: "Test Beach",
    beachTimezone: "America/Los_Angeles",
  };

  const surfCall: SurfCallResult = {
    verdict: "YES",
    bestWindowStart: "2024-01-15T15:00:00Z",
    bestWindowEnd: "2024-01-15T19:00:00Z",
    windowMinutes: 240,
    shortWindow: false,
    waveHeight: "3-4 ft",
    windDescription: "Light offshore",
    windSpeed: "5 mph",
    windCompass: "NE",
    windType: "offshore",
    tideDescription: "Rising",
    tidePhase: "rising",
    tideHeight: null,
    nextTideType: "high",
    nextTideAt: "2024-01-15T20:00:00Z",
    whySentence: "Clean offshore wind lines up a quality swell.",
    forecastConfidence: 70,
    lowForecastConfidence: false,
    score: 80,
    peakTime: "2024-01-15T17:00:00Z",
    trendTags: [],
    updatedAt: "2024-01-15T15:00:00Z",
    isCalibrated: true,
    rideableWavesPerHour: null,
    dominantBeatIntervalS: null,
  };

  it("shows the skeleton, not the empty state, while the surf decision loads", () => {
    render(<BestSurfWindow {...defaultProps} surfCallLoading />);

    const skeleton = screen.getByTestId("best-surf-window-skeleton");
    expect(skeleton.querySelectorAll(".animate-pulse")).toHaveLength(6);
    expect(screen.queryByText(/Surf intel not available yet/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Best Surf Window Today|Most Favorable Window/i)).not.toBeInTheDocument();
  });

  it("goes from skeleton straight to the final card with no interim card in between", () => {
    const { rerender } = render(
      <BestSurfWindow {...defaultProps} surfCall={null} surfCallLoading />
    );
    const skeleton = screen.getByTestId("best-surf-window-skeleton");
    expect(skeleton.querySelectorAll(".animate-pulse")).toHaveLength(6);
    expect(screen.queryByText(/Surf intel not available yet|Best Surf Window Today|Most Favorable Window/i)).not.toBeInTheDocument();

    rerender(<BestSurfWindow {...defaultProps} surfCall={surfCall} surfCallLoading={false} />);

    expect(screen.getByTestId("primary-wave-height")).toBeInTheDocument();
    expect(screen.queryByText(/Surf intel not available yet|Most Favorable Window/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("best-surf-window-skeleton")).not.toBeInTheDocument();
  });

  it("skips the daily-intel fetch once the surf decision is present", () => {
    render(<BestSurfWindow {...defaultProps} surfCall={surfCall} />);

    expect(data.intel.getDaily).not.toHaveBeenCalled();
  });
});
