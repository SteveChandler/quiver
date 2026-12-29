import { act, render, screen } from "@testing-library/react";

import { SurfDecisionCard } from "@/components/seo/funnel/SurfDecisionCard";
import type { SeoDecisionConfig } from "@/lib/seo/funnel-pages";
import { FAIR_ACTION_PHRASES } from "@/lib/utils/fair-action-phrase";

const mockGetBeachesBySlug = jest.fn();
const mockGetSpotSurfReportPublic = jest.fn();
const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

jest.mock("@/actions/beach/beach-query-actions", () => ({
  getBeachesBySlug: (...args: unknown[]) => mockGetBeachesBySlug(...args),
}));
jest.mock("@/lib/services/spot-surf-report-service", () => ({
  getSpotSurfReportPublic: (...args: unknown[]) => mockGetSpotSurfReportPublic(...args),
}));
jest.mock("@/lib/utils/timezone-utils.server", () => ({
  getTimezoneFromCoords: () => "America/Los_Angeles",
}));

const decision: SeoDecisionConfig = {
  primarySpotSlug: "scripps-pier",
  fallbackSpotName: "Scripps",
  nearbySpotSlugs: [],
  boardCall: "Start with a fish.",
  wetsuitCall: "Fullsuit most of the year.",
  tideRisk: "The beach shape can get touchy around steeper tide swings.",
  windRisk: "Morning glass is the best bet.",
  crowdParkingNote: "Parking fills early.",
};

function report(overrides: Record<string, unknown>) {
  return {
    report: {
      verdict: "YES",
      score: 62,
      waveHeight: "2-3 ft",
      bestWindowStart: null,
      bestWindowEnd: null,
      peakTime: null,
      windDescription: "Light offshore",
      tideDescription: "Rising mid tide",
      whySentence: "Clean and fun.",
      ...overrides,
    },
  };
}

async function renderCard(): Promise<void> {
  render(await SurfDecisionCard({ decision }));
}

describe("SurfDecisionCard live cells", () => {
  afterEach(() => jest.useRealTimers());
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date("2026-12-01T15:00:00Z"));
    mockGetSpotSurfReportPublic.mockReset();
    mockRefresh.mockClear();
    mockGetBeachesBySlug.mockResolvedValue({
      success: true,
      data: [{ id: "b1", slug: "scripps-pier", name: "Scripps Pier", lat: 32.86, lon: -117.25 }],
    });
  });

  // The raw selector window runs 8-11 AM; the beach page prints the display
  // window, 8-10:30 AM. The card prints the same pair.
  it("prints the display window when the report carries one", async () => {
    mockGetSpotSurfReportPublic.mockResolvedValue({
      ...report({ bestWindowStart: "2026-12-01T16:00:00Z", bestWindowEnd: "2026-12-01T19:00:00Z" }),
      forecastContext: { displayWindowStart: "2026-12-01T16:00:00Z", displayWindowEnd: "2026-12-01T18:30:00Z" },
    });
    await renderCard();

    expect(screen.getByTestId("surf-decision-call")).toHaveTextContent("GOODBEST 8:00 AM–10:30 AM");
    expect(screen.queryByText("Best window")).not.toBeInTheDocument();
    expect(screen.getByText("Clean and fun.")).toBeInTheDocument();
  });

  it("drops the countdown when the cached guide's source ages past its refresh threshold", async () => {
    const displayWindowStart = "2026-12-01T15:00:00Z";
    const displayWindowEnd = "2026-12-01T16:30:00Z";
    mockGetSpotSurfReportPublic.mockResolvedValue({
      ...report({ bestWindowStart: displayWindowStart, bestWindowEnd: displayWindowEnd, updatedAt: displayWindowStart }),
      forecastContext: {
        displayWindowStart, displayWindowEnd, displayEndReason: "wind",
        primaryDataSource: "CDIP", sourceDataUpdatedAt: "2026-12-01T11:00:00Z",
      },
    });
    await renderCard();
    const call = screen.getByTestId("surf-decision-call");
    expect(call).toHaveTextContent("Now until 8:30 AM · 1 h 30 min left · Wind hits the limit");
    act(() => { jest.advanceTimersByTime(60_000); });
    expect(call).toHaveTextContent("Now until about 8:30 AM · Wind hits the limit");
    expect(call).not.toHaveTextContent(/left/);
  });

  it("refreshes a cached guide at the start, hour and end, and removes the stale rating", async () => {
    const displayWindowStart = "2026-12-01T15:15:00Z";
    const displayWindowEnd = "2026-12-01T16:30:00Z";
    mockGetSpotSurfReportPublic.mockResolvedValue({
      ...report({ bestWindowStart: displayWindowStart, bestWindowEnd: displayWindowEnd, updatedAt: "2026-12-01T15:00:00Z" }),
      forecastContext: { displayWindowStart, displayWindowEnd, displayEndReason: "wind" },
    });
    await renderCard();
    const call = screen.getByTestId("surf-decision-call");
    act(() => { jest.advanceTimersByTime(15 * 60_000 + 5_000); });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(call).toHaveTextContent("Now until 8:30 AM · 1 h 15 min left · Wind hits the limit");
    act(() => { jest.advanceTimersByTime(45 * 60_000); });
    expect(mockRefresh).toHaveBeenCalledTimes(2);
    act(() => { jest.advanceTimersByTime(30 * 60_000); });
    expect(mockRefresh).toHaveBeenCalledTimes(3);
    expect(call).toHaveTextContent("Forecast wind over the limit at 8:30 AM");
    expect(call).not.toHaveTextContent(/GOOD|until|Wind hits/);
    expect(screen.queryByText("Clean and fun.")).not.toBeInTheDocument();
  });

  it("names no window, and no substitute text, when the report has no display window", async () => {
    mockGetSpotSurfReportPublic.mockResolvedValue({
      ...report({ bestWindowStart: "2026-12-01T16:00:00Z", bestWindowEnd: "2026-12-01T19:00:00Z" }),
      forecastContext: null,
    });
    await renderCard();

    expect(screen.getByTestId("surf-decision-call")).toHaveTextContent(/^GOODNow$/);
    expect(screen.queryByText(/11:00 AM|No clean window|Refresh in Quiver|Clean and fun/)).not.toBeInTheDocument();
  });

  it("uses a tide exit to expire an untimed rating without inventing an end", async () => {
    mockGetSpotSurfReportPublic.mockResolvedValue({
      ...report({
        updatedAt: "2026-12-01T15:00:00Z", currentConditionsEnd: "2026-12-01T15:01:03Z",
        bestWindowStart: "2026-12-01T15:00:00Z", bestWindowEnd: "2026-12-01T16:00:00Z",
      }),
      forecastContext: { currentConditionsEndStatus: "unknown" },
    });
    await renderCard();
    const call = screen.getByTestId("surf-decision-call");
    expect(call).toHaveTextContent(/^GOODNow$/);
    act(() => { jest.advanceTimersByTime(63_000); });
    expect(call).toHaveTextContent("Forecast tide out of range at 7:01 AM");
    act(() => { jest.advanceTimersByTime(5_000); });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("does not name a window that rates below the hour in progress", async () => {
    mockGetSpotSurfReportPublic.mockResolvedValue({
      ...report({ verdict: "MAYBE", score: 58, bestWindowStart: "2026-12-01T16:00:00Z", bestWindowEnd: "2026-12-01T18:30:00Z" }),
      forecastContext: null,
      presentCall: { verdict: "YES", score: 78 },
    });
    await renderCard();

    expect(screen.getByTestId("surf-decision-call")).toHaveTextContent(/^GOODNow$/);
  });

  it("shows the live wind and tide readings when present", async () => {
    mockGetSpotSurfReportPublic.mockResolvedValue(report({}));
    await renderCard();

    expect(screen.getByText("Light offshore")).toBeInTheDocument();
    expect(screen.getByText("Rising mid tide")).toBeInTheDocument();
  });

  it("hides the risk cell instead of showing editorial text as a live reading", async () => {
    mockGetSpotSurfReportPublic.mockResolvedValue(
      report({ windDescription: "Unknown", tideDescription: null }),
    );
    await renderCard();

    expect(screen.getByText("2-3 ft")).toBeInTheDocument();
    expect(screen.queryByText("Wind risk")).not.toBeInTheDocument();
    expect(screen.queryByText("Tide risk")).not.toBeInTheDocument();
    expect(screen.queryByText(decision.windRisk)).not.toBeInTheDocument();
    expect(screen.queryByText(decision.tideRisk)).not.toBeInTheDocument();
  });

  it("keeps the guide text when the card says live conditions are unavailable", async () => {
    mockGetSpotSurfReportPublic.mockResolvedValue(null);
    await renderCard();

    expect(screen.getByText(/Live Quiver conditions are temporarily unavailable/)).toBeInTheDocument();
    expect(screen.getByText(decision.windRisk)).toBeInTheDocument();
    expect(screen.getByText(decision.tideRisk)).toBeInTheDocument();
  });

  it("shows no live call when the slug's beach is missing", async () => {
    mockGetBeachesBySlug.mockResolvedValue({
      success: true,
      data: [{ id: "b2", slug: "la-jolla-shores", name: "La Jolla Shores", lat: 32.86, lon: -117.26 }],
    });
    mockGetSpotSurfReportPublic.mockResolvedValue(report({}));
    await renderCard();

    expect(mockGetSpotSurfReportPublic).not.toHaveBeenCalled();
    expect(screen.queryByTestId("surf-decision-call")).not.toBeInTheDocument();
    expect(screen.queryByText("2-3 ft")).not.toBeInTheDocument();
  });

  it("does not show an Unknown wave height in the Surf cell", async () => {
    mockGetSpotSurfReportPublic.mockResolvedValue(report({ waveHeight: "Unknown" }));
    await renderCard();

    expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
  });

  it("prints FAIR with no rotating phrase", async () => {
    mockGetSpotSurfReportPublic.mockResolvedValue({ ...report({ verdict: "MAYBE", score: 58 }), forecastContext: null });
    await renderCard();

    expect(screen.getByText("FAIR")).toBeInTheDocument();
    for (const phrase of FAIR_ACTION_PHRASES) expect(screen.queryByText(phrase)).not.toBeInTheDocument();
  });
});
