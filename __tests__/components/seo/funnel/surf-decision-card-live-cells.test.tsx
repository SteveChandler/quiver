import { render, screen } from "@testing-library/react";

import { SurfDecisionCard } from "@/components/seo/funnel/SurfDecisionCard";
import type { SeoDecisionConfig } from "@/lib/seo/funnel-pages";
import { FAIR_ACTION_PHRASES, fairActionPhrase } from "@/lib/utils/fair-action-phrase";

const mockGetBeachesBySlug = jest.fn();
const mockGetSpotSurfReportPublic = jest.fn();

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
  beforeEach(() => {
    mockGetSpotSurfReportPublic.mockReset();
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

    expect(screen.getByText("8:00 AM-10:30 AM")).toBeInTheDocument();
  });

  it("prints the raw window when the report has no display window", async () => {
    mockGetSpotSurfReportPublic.mockResolvedValue({
      ...report({ bestWindowStart: "2026-12-01T16:00:00Z", bestWindowEnd: "2026-12-01T19:00:00Z" }),
      forecastContext: null,
    });
    await renderCard();

    expect(screen.getByText("8:00 AM-11:00 AM")).toBeInTheDocument();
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

  describe("FAIR phrase", () => {
    // The raw start (06:30 UTC) and the display start (11:15 UTC) fall on different
    // surf dates with the 11:00 UTC line and with the 07:00 UTC line (quiver#1755).
    // For this beach the two surf dates give different phrases.
    const beachId = "beach-rincon";
    const rawStart = "2026-09-10T06:30:00.000Z";
    const displayStart = "2026-09-10T11:15:00.000Z";
    const peakTime = "2026-09-10T18:00:00.000Z";

    function phrase(instantIso: string): string {
      return fairActionPhrase({ beachId, instantIso });
    }

    beforeEach(() => {
      mockGetBeachesBySlug.mockResolvedValue({
        success: true,
        data: [{ id: beachId, slug: "scripps-pier", name: "Scripps Pier", lat: 32.86, lon: -117.25 }],
      });
    });

    it("keys the phrase on the display start that the card prints", async () => {
      expect(phrase(displayStart)).not.toBe(phrase(rawStart));
      mockGetSpotSurfReportPublic.mockResolvedValue({
        ...report({ verdict: "MAYBE", score: 58, bestWindowStart: rawStart, bestWindowEnd: "2026-09-10T14:00:00.000Z", peakTime }),
        forecastContext: { displayWindowStart: displayStart, displayWindowEnd: "2026-09-10T14:00:00.000Z" },
      });
      await renderCard();

      expect(screen.getByText("FAIR")).toBeInTheDocument();
      expect(screen.getByText(phrase(displayStart))).toBeInTheDocument();
      expect(screen.queryByText(phrase(rawStart))).not.toBeInTheDocument();
    });

    it("keys the phrase on the raw start when the display pair has one end", async () => {
      expect(phrase(displayStart)).not.toBe(phrase(rawStart));
      mockGetSpotSurfReportPublic.mockResolvedValue({
        ...report({ verdict: "MAYBE", score: 58, bestWindowStart: rawStart, bestWindowEnd: "2026-09-10T14:00:00.000Z", peakTime }),
        forecastContext: { displayWindowStart: displayStart, displayWindowEnd: null },
      });
      await renderCard();

      expect(screen.getByText(phrase(rawStart))).toBeInTheDocument();
      expect(screen.queryByText(phrase(displayStart))).not.toBeInTheDocument();
    });

    it("keys the phrase on the peak time when the card has no start", async () => {
      expect(phrase(peakTime)).not.toBe(FAIR_ACTION_PHRASES[0]);
      mockGetSpotSurfReportPublic.mockResolvedValue({
        ...report({ verdict: "MAYBE", score: 58, peakTime }),
        forecastContext: null,
      });
      await renderCard();

      expect(screen.getByText(phrase(peakTime))).toBeInTheDocument();
    });
  });
});
