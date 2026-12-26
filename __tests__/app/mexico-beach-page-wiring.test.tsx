/**
 * @jest-environment node
 */

import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import MexicoBeachDetailPage from "@/app/mexico/[region]/[city]/[beachSlug]/page";
import { getBeachBySlugOrId } from "@/lib/utils/beach-lookup-utils";
import { getSpotSurfReportPublic } from "@/lib/services/spot-surf-report-service";
import { getSpotFeaturedPhoto } from "@/actions/spot/spot-data-actions";
import { getNearbyBeaches } from "@/actions/beach/beach-location-actions";
import { selectBeachPageHeadline } from "@/lib/utils/beach-page-headline";
import { expectConsoleWarnings } from "@/__tests__/setup/test-utils";
import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";

let mockBeachDetailProps: Record<string, unknown> | undefined;
let mockProviderProps: Record<string, unknown> | undefined;

jest.mock("@/lib/utils/beach-lookup-utils", () => ({
  getBeachBySlugOrId: jest.fn(),
}));
jest.mock("@/lib/services/spot-surf-report-service", () => ({
  getSpotSurfReportPublic: jest.fn(),
}));
jest.mock("@/actions/spot/spot-data-actions", () => ({
  getSpotFeaturedPhoto: jest.fn(),
}));
jest.mock("@/actions/beach/beach-location-actions", () => ({
  getNearbyBeaches: jest.fn(),
}));
jest.mock("@/lib/utils/timezone-utils.server", () => ({
  getTimezoneFromCoords: jest.fn().mockReturnValue("America/Tijuana"),
}));
jest.mock("@/lib/utils/nearby-beach-enrichment", () => ({
  enrichBeachesWithConditions: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/app/beach/[slug]/beach-detail-client", () => ({
  BeachDetailClient: (props: Record<string, unknown>) => {
    mockBeachDetailProps = props;
    return null;
  },
}));
jest.mock("@/components/seo/structured-data", () => ({
  BeachPageStructuredData: () => null,
}));
jest.mock("@/components/seo/breadcrumb-schema", () => ({
  BreadcrumbStructuredData: () => null,
}));
jest.mock("@/components/seo/faq-schema", () => ({
  FAQSchema: () => null,
}));
jest.mock("@/components/seo/web-page-schema", () => ({
  WebPageSchema: () => null,
}));
jest.mock("@/components/beach-detail/authenticated-forecast-decision", () => ({
  ...jest.requireActual("@/components/beach-detail/authenticated-forecast-decision"),
  AuthenticatedForecastDecisionProvider: (props: { children: React.ReactNode }) => {
    mockProviderProps = props;
    return props.children;
  },
}));
jest.mock("@/components/beach-detail/rip-current-warning", () => ({
  RipCurrentWarning: () => null,
}));
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: null, isLoading: false }),
}));
jest.mock("@/lib/analytics", () => ({ track: jest.fn() }));
jest.mock("@/components/beach-detail/nearby-spots-enriched", () => ({
  NearbyBeachesEnriched: () => null,
}));
jest.mock("@/components/beach-detail/related-guides-section", () => ({
  RelatedGuidesSection: () => null,
}));
jest.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  notFound: jest.fn(() => {
    const error = new Error("NEXT_NOT_FOUND");
    (error as { digest?: string }).digest = "NEXT_NOT_FOUND";
    throw error;
  }),
}));

const beach = {
  id: "beach-1",
  name: "K-38",
  slug: "k-38",
  city: "Rosarito",
  state: "Baja California",
  country: "Mexico",
  lat: 32.25,
  lon: -117.35,
  timezone: "America/Tijuana",
  description: "Local notes mention the Siuslaw River and should be quarantined.",
  wave_tips: "A south swell helps.",
  crowd_tips: null,
  best_conditions_prose: null,
  parking_tips: null,
  access_tips: null,
  local_etiquette: null,
  hazards: null,
  editorial_sources: [],
};

describe("Mexico beach detail page wiring", () => {
  beforeEach(() => {
    mockBeachDetailProps = undefined;
    jest.clearAllMocks();
    (getBeachBySlugOrId as jest.Mock).mockResolvedValue(beach);
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValue({
      report: null,
      isTomorrow: false,
    });
    (getSpotFeaturedPhoto as jest.Mock).mockResolvedValue({
      imageUrl: "/images/beaches/baja/k-38.jpg",
      thumbUrl: "/images/beaches/baja/k-38-thumb.jpg",
      source: "curated",
      creatorName: "Local Photographer",
      attributionHtml: '<a href="https://example.com">Local Photographer</a>',
      attribution: { creator: "Local Photographer", sourceUrl: "https://example.com" },
    });
    (getNearbyBeaches as jest.Mock).mockResolvedValue({ success: true, data: [] });
  });

  it("passes the mapped featured photo and sanitized beach to BeachDetailClient", async () => {
    const page = await MexicoBeachDetailPage({
      params: Promise.resolve({
        region: "baja-california",
        city: "rosarito",
        beachSlug: "k-38",
      }),
    });
    renderToStaticMarkup(page);
    expectConsoleWarnings([/sanitizeBeachEditorialContent/]);

    expect(getSpotFeaturedPhoto).toHaveBeenCalledWith("beach-1");
    expect(mockBeachDetailProps).toMatchObject({
      beach: expect.objectContaining({
        id: "beach-1",
        description: null,
        wave_tips: null,
      }),
      beachPhoto: {
        image_url: "/images/beaches/baja/k-38-thumb.jpg",
        thumb_url: "/images/beaches/baja/k-38-thumb.jpg",
        source: "curated",
        creator_name: "Local Photographer",
        license_code: null,
        attribution_html: '<a href="https://example.com">Local Photographer</a>',
        attribution: { creator: "Local Photographer", sourceUrl: "https://example.com" },
      },
    });
  });

  it("sends the page without waiting for the nearby cards' page reads", async () => {
    const { enrichBeachesWithConditions } = jest.requireMock("@/lib/utils/nearby-beach-enrichment");
    (enrichBeachesWithConditions as jest.Mock).mockReturnValue(new Promise(() => {}));
    (getNearbyBeaches as jest.Mock).mockResolvedValue({
      success: true,
      data: [{ ...beach, id: "beach-2", slug: "baja-malibu" }],
    });

    const pending = Symbol("pending");
    const page = await Promise.race([
      MexicoBeachDetailPage({
        params: Promise.resolve({ region: "baja-california", city: "rosarito", beachSlug: "k-38" }),
      }),
      new Promise((resolve) => setTimeout(() => resolve(pending), 200)),
    ]);
    expectConsoleWarnings([/sanitizeBeachEditorialContent/]);

    expect(page).not.toBe(pending);
  });

  describe("answer card", () => {
    // Cannery (Stacks) after sunset on Dec 8 2026: the page shows tomorrow's call.
    const report = {
      verdict: "YES",
      score: 78,
      waveHeight: "4.3 ft",
      bestWindowStart: "2026-12-09T21:00:00.000Z",
      bestWindowEnd: "2026-12-09T23:30:00.000Z",
      windSpeed: "4 mph",
      windCompass: "SW",
      windType: "light",
      tideHeight: "3.1 ft",
      tidePhase: "falling",
      nextTideType: "Low",
      forecastConfidence: 75,
      windDescription: "Glassy",
      tideDescription: "Falling → low",
      updatedAt: "2026-12-09T00:40:00.000Z",
    } as unknown as SurfCallResult;
    const forecastContext = {
      beachId: "beach-1",
      localDate: "2026-12-09",
      displayWindowStart: "2026-12-09T21:00:00.000Z",
      displayWindowEnd: "2026-12-09T23:30:00.000Z",
      selectedRowTime: "2026-12-09T21:00:00.000Z",
      waveHeight: "4.6 ft",
      waveHeightRangeLabel: "4-5 ft",
      primarySwellHeight: "4.4 ft",
      swellPeriod: "16s",
      swellDirection: "WNW",
      windSpeed: "4 mph",
      windDirection: "SW",
      source: "looking_ahead",
      timezone: "America/Tijuana",
    } as unknown as ForecastRecommendationContext;
    const result = { report, forecastContext, isTomorrow: true };
    const params = Promise.resolve({ region: "baja-california", city: "rosarito", beachSlug: "k-38" });
    const text = (el: Element | null | undefined): string => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

    beforeEach(() => {
      mockProviderProps = undefined;
      (getSpotSurfReportPublic as jest.Mock).mockResolvedValue(result);
    });

    it("prints the call word, height and window that /forecast and the city hub repeat for this beach", async () => {
      const page = await MexicoBeachDetailPage({ params });
      renderToStaticMarkup(page);
      expectConsoleWarnings([/sanitizeBeachEditorialContent/]);

      expect(mockBeachDetailProps).toMatchObject({ heroHeadingLevel: "h2" });
      const card = new JSDOM(renderToStaticMarkup(mockBeachDetailProps?.heroForecastSlot as ReactElement)).window.document;
      const cell = (label: string): string =>
        text([...card.querySelectorAll("dt")].find((dt) => text(dt) === label)?.nextElementSibling);
      const headline = selectBeachPageHeadline(result, beach);

      expect(card.querySelector("h1")?.textContent).toBe("K-38 Surf Forecast for Wednesday, December 9, 2026");
      expect(text(card.querySelector('[data-testid="public-general-call"] dd'))).toBe("GOOD");
      expect(headline).toMatchObject({ callLabel: "GOOD", waveHeight: "4-5 ft", timeLabel: "Tomorrow 1:00 PM–3:30 PM" });
      expect(cell("Surf")).toBe(headline?.waveHeight);
      const line = text([...card.querySelectorAll('[data-testid="public-general-call"] dd')][1]);
      expect(line.replace("BEST", "Tomorrow")).toBe(headline?.timeLabel);
    });

    it("mounts the signed-in call provider with the expired link window, as the US route does", async () => {
      const start = new Date(Date.now() - 48 * 3_600_000).toISOString();
      const end = new Date(Date.now() - 46 * 3_600_000).toISOString();
      const page = await MexicoBeachDetailPage({
        params,
        searchParams: Promise.resolve({ tab: "forecast", window: start, windowEnd: end }),
      });
      renderToStaticMarkup(page);
      expectConsoleWarnings([/sanitizeBeachEditorialContent/]);

      expect(mockProviderProps).toMatchObject({
        beachId: "beach-1",
        expiredWindow: expect.objectContaining({ start, end, timezone: "America/Tijuana" }),
      });
      // The provider owns the call now; a server report here would flash before it.
      expect(mockBeachDetailProps).not.toHaveProperty("surfCallReport");
    });

    async function renderCard(): Promise<Document> {
      const page = await MexicoBeachDetailPage({ params });
      renderToStaticMarkup(page);
      expectConsoleWarnings([/sanitizeBeachEditorialContent/]);
      return new JSDOM(renderToStaticMarkup(mockBeachDetailProps?.heroForecastSlot as ReactElement)).window.document;
    }

    function cellText(card: Document, label: string): string {
      return text([...card.querySelectorAll("dt")].find((dt) => text(dt) === label)?.nextElementSibling);
    }

    it("marks the card as tomorrow's forecast when the report is for tomorrow", async () => {
      const card = await renderCard();

      expect([...card.querySelectorAll("p")].map(text)).toContain("Tomorrow");
    });

    it("fills the Tide and Confidence cells from the report", async () => {
      const card = await renderCard();

      expect(cellText(card, "Tide")).toBe("Falling · 3.1 ft · next low");
      expect(cellText(card, "Confidence")).toBe("75/100");
    });

    it("links the nearby beaches as backups on the card, each to its Mexico beach page", async () => {
      (getNearbyBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { ...beach, id: "beach-2", name: "Baja Malibu", slug: "baja-malibu" },
          { ...beach, id: "beach-3", name: "Popotla", slug: "popotla" },
        ],
      });

      const card = await renderCard();
      const nearby = card.querySelector('nav[aria-label="Nearby spots"]');

      expect([...(nearby?.querySelectorAll("a") ?? [])].map((a) => [text(a), a.getAttribute("href")])).toEqual([
        ["Baja Malibu", "/mexico/baja-california/rosarito/baja-malibu"],
        ["Popotla", "/mexico/baja-california/rosarito/popotla"],
      ]);
    });

    it("builds the card's explore and sign-in links from the Mexico beach path", async () => {
      const card = await renderCard();
      const hrefOf = (name: string): string | null | undefined =>
        [...card.querySelectorAll("a")].find((a) => text(a) === name)?.getAttribute("href");

      expect(hrefOf("Explore forecast")).toBe("/mexico/baja-california/rosarito/k-38?tab=forecast#operational-forecast");
      expect(hrefOf("Get your call")).toBe(
        `/auth/sign-in?redirectTo=${encodeURIComponent("/mexico/baja-california/rosarito/k-38")}`,
      );
    });

    it("prints no second height above the card", async () => {
      const page = await MexicoBeachDetailPage({ params });
      const html = renderToStaticMarkup(page);
      expectConsoleWarnings([/sanitizeBeachEditorialContent/]);

      expect(html).not.toContain("Surf report snapshot");
      expect(html).not.toContain("4.3 ft");
    });
  });

  it("gives the streamed nearby block the source beach name and position", async () => {
    const { enrichBeachesWithConditions } = jest.requireMock("@/lib/utils/nearby-beach-enrichment");
    (enrichBeachesWithConditions as jest.Mock).mockResolvedValue([]);
    (getNearbyBeaches as jest.Mock).mockResolvedValue({
      success: true,
      data: [{ ...beach, id: "beach-2", slug: "baja-malibu" }],
    });
    const page = await MexicoBeachDetailPage({
      params: Promise.resolve({ region: "baja-california", city: "rosarito", beachSlug: "k-38" }),
    });
    expectConsoleWarnings([/sanitizeBeachEditorialContent/]);

    const deferred = findElement(page, (el) => "nearbyBeachesRaw" in (el.props as Record<string, unknown>));
    const render = deferred?.type as (props: unknown) => Promise<ReactElement<Record<string, unknown>>>;
    const nearbyBlock = await render(deferred?.props);

    expect(nearbyBlock.props).toMatchObject({
      sourceBeachName: "K-38",
      sourceBeachLat: 32.25,
      sourceBeachLon: -117.35,
    });
  });
});

function findElement(
  node: unknown,
  match: (el: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, match);
      if (found) return found;
    }
    return undefined;
  }
  if (!React.isValidElement<Record<string, unknown>>(node)) return undefined;
  if (match(node)) return node;
  return findElement(node.props.children, match);
}
