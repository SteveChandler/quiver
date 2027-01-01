/**
 * @jest-environment node
 */

// One truth: each Nearby Surf Spots card prints its linked beach page's call
// word, headline height and "Tomorrow", read from the same page report.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import type { Beach } from "@/types/database";
import type { SpotSurfReportResult } from "@/lib/services/spot-surf-report-service";

jest.mock("server-only", () => ({}));
jest.mock("next/navigation", () => ({
  ...jest.requireActual("next/navigation"),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: jest.fn() }),
}));
jest.mock("@/components/beach-detail/rip-current-warning", () => ({ RipCurrentWarning: () => null }));
jest.mock("@/context/auth-context", () => ({ useAuth: jest.fn() }));
jest.mock("@/lib/analytics", () => ({ track: jest.fn() }));
jest.mock("next/cache", () => ({ unstable_cache: jest.fn((fn: () => unknown) => fn) }));
jest.mock("react", () => ({
  ...jest.requireActual("react"),
  cache: (fn: (...args: unknown[]) => unknown) => fn,
}));
jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(() => ({
    from: () => ({ select: () => ({ in: () => ({ order: () => ({ data: [] }) }) }) }),
  })),
}));
jest.mock("@/lib/supabase/query-builders", () => ({
  withApprovedPhotos: async (query: unknown) => query,
}));

const mockBeaches: Beach[] = [];
jest.mock("@/lib/services/beach-query-service", () => ({
  getBeachByIdFromDb: jest.fn(async (id: string) => ({ success: true, data: mockBeaches.find((beach) => beach.id === id) })),
}));
// The page and the card read the same report; the page wiring is below.
const mockReports = new Map<string, SpotSurfReportResult>();
jest.mock("@/lib/services/spot-surf-report-service", () => ({
  getSpotSurfReportPublicForSharedCache: jest.fn(async (beach: Beach) => mockReports.get(beach.id)),
}));

import { enrichBeachesWithConditions } from "@/lib/utils/nearby-beach-enrichment";
import { ZineNearbySpots } from "@/components/beach-detail/zine/zine-nearby-spots";
import { PublicForecastAnswer } from "@/components/beach-detail/public-forecast-answer";
import {
  selectPublicDecisionWindow,
  selectPublicForecastContextFacts,
  selectPublicForecastReportFacts,
  selectPublicGeneralCall,
} from "@/lib/utils/public-forecast-facts";

const NOW = new Date("2026-12-09T01:10:00Z");
const text = (el: Element | null | undefined): string => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

const beachRow = (id: string, name: string, state: string, city: string, timezone: string) => ({
  id,
  name,
  slug: name.toLowerCase().replace(/[^a-z]+/g, "-"),
  city,
  state,
  country: "USA",
  timezone,
  skill_level: "intermediate",
}) as unknown as Beach;

const report = (fields: Record<string, unknown>) => ({
  windSpeed: null,
  windCompass: null,
  windType: null,
  tideHeight: null,
  tidePhase: null,
  nextTideType: null,
  forecastConfidence: 70,
  updatedAt: "2026-12-09T01:00:00Z",
  ...fields,
});
const context = (fields: Record<string, unknown>) => ({
  localDate: "2026-12-08",
  timezone: "America/Los_Angeles",
  source: "forecast",
  ...fields,
});

/** What the beach page prints for a signed-out visitor, wired as app/[intent]/[city]/[beachSlug]/page.tsx does. */
function renderPage(beach: Beach): { word: string; height: string; tomorrow: boolean } {
  const page = mockReports.get(beach.id) ?? null;
  const html = renderToStaticMarkup(
    createElement(PublicForecastAnswer, {
      beach,
      report: selectPublicForecastReportFacts(page?.report ?? null),
      context: selectPublicForecastContextFacts(page?.forecastContext ?? null),
      generalCall: selectPublicGeneralCall(page?.report ?? null),
      isTomorrow: page?.isTomorrow ?? false,
      publicDecisionWindow: selectPublicDecisionWindow(page?.forecastContext, page?.report),
      headingLevel: "h1",
      returnTo: `/ca/x/${beach.slug}`,
    }),
  );
  const doc = new JSDOM(html).window.document;
  const answer = doc.querySelector('[data-testid="public-forecast-answer"]');
  const surf = [...(answer?.querySelectorAll("dt") ?? [])].find((dt) => text(dt) === "Surf")?.nextElementSibling;
  return {
    word: text(doc.querySelector('[data-testid="public-general-call"] dd')),
    height: text(surf),
    tomorrow: [...(answer?.querySelectorAll("p") ?? [])].some((p) => text(p) === "Tomorrow"),
  };
}

/** The Nearby Surf Spots section as a visitor sees it. */
async function renderCards(beaches: Beach[]): Promise<Map<string, { word: string; height: string; tomorrow: boolean; fill: string | null }>> {
  const enriched = await enrichBeachesWithConditions(beaches);
  const html = renderToStaticMarkup(createElement(ZineNearbySpots, { beaches: enriched, sourceBeachName: "Source" }));
  const doc = new JSDOM(html).window.document;
  return new Map(
    [...doc.querySelectorAll("a[href]")]
      .filter((a) => a.querySelector("h3"))
      .map((a) => {
        const call = a.querySelector('[data-testid="nearby-spot-call"]');
        return [
          text(a.querySelector("h3")),
          {
            word: text(call),
            height: text(a.querySelector('[data-testid="nearby-spot-height"]')),
            tomorrow: Boolean(a.querySelector('[data-testid="nearby-spot-tomorrow"]')),
            fill: call?.className.match(/bg-\[(#[0-9A-F]+)\]/i)?.[1] ?? null,
          },
        ];
      }),
  );
}

describe("Nearby Surf Spots cards equal each linked beach page", () => {
  const hbPier = beachRow("hb-pier", "Huntington Beach Pier", "CA", "Huntington Beach", "America/Los_Angeles");
  const pipeline = beachRow("pipeline", "Pipeline", "HI", "Haleiwa", "Pacific/Honolulu");
  const manasquan = beachRow("manasquan", "Manasquan Inlet", "NJ", "Manasquan", "America/New_York");

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    mockBeaches.splice(0, mockBeaches.length, hbPier, pipeline, manasquan);
    mockReports.clear();
    // Tomorrow's call after sunset (prod, Dec 9 01:06Z): GOOD, 4-5 ft, 8:00 AM–10:30 AM.
    mockReports.set(hbPier.id, {
      report: report({ verdict: "YES", score: 74, waveHeight: "4.5 ft", bestWindowStart: "2026-12-09T16:00:00Z", bestWindowEnd: "2026-12-09T18:30:00Z" }),
      forecastContext: context({ selectedRowTime: "2026-12-09T16:00:00Z", waveHeight: "4.5 ft", waveHeightRangeLabel: "4-5 ft", displayWindowStart: "2026-12-09T16:00:00Z", displayWindowEnd: "2026-12-09T18:30:00Z" }),
      isTomorrow: true,
    } as unknown as SpotSurfReportResult);
    // Today's call: MEH, 14-15 ft. The card on main read 61 and 2.8ft.
    mockReports.set(pipeline.id, {
      report: report({ verdict: "NO", score: 22, waveHeight: "14.6 ft", bestWindowStart: "2026-12-09T03:00:00Z", bestWindowEnd: "2026-12-09T04:11:00Z" }),
      forecastContext: context({ timezone: "Pacific/Honolulu", selectedRowTime: "2026-12-09T03:00:00Z", waveHeight: "14.6 ft", waveHeightRangeLabel: "14-15 ft", displayWindowStart: "2026-12-09T03:00:00Z", displayWindowEnd: "2026-12-09T04:11:00Z", source: "current_conditions" }),
      isTomorrow: false,
    } as unknown as SpotSurfReportResult);
    // A held call: no forecast context, no window; the page still prints MEH and the report's 1-2ft.
    mockReports.set(manasquan.id, {
      report: report({ verdict: "NO", score: null, waveHeight: "1-2ft", forecastConfidence: 0 }),
      forecastContext: null,
      isTomorrow: true,
    } as unknown as SpotSurfReportResult);
  });
  afterEach(() => jest.useRealTimers());

  it("prints each page's call word, its colour, its headline height and Tomorrow", async () => {
    const cards = await renderCards([hbPier, pipeline, manasquan]);

    for (const beach of [hbPier, pipeline, manasquan]) {
      const page = renderPage(beach);
      expect(page.word).not.toBe("");
      expect(page.height).not.toBe("");
      expect(cards.get(beach.name)).toMatchObject({ word: page.word, height: page.height, tomorrow: page.tomorrow });
    }
    expect(cards.get(hbPier.name)).toEqual({ word: "GOOD", height: "4-5 ft", tomorrow: true, fill: "#06765F" });
    expect(cards.get(pipeline.name)).toEqual({ word: "MEH", height: "14-15 ft", tomorrow: false, fill: "#4A463C" });
    expect(cards.get(manasquan.name)).toEqual({ word: "MEH", height: "1-2ft", tomorrow: true, fill: "#4A463C" });
  });

  it("shows no word and no height when the page prints no answer", async () => {
    mockReports.set(pipeline.id, {
      report: report({ verdict: undefined, score: null, waveHeight: null }),
      forecastContext: null,
      isTomorrow: false,
    } as unknown as SpotSurfReportResult);

    const page = renderPage(pipeline);
    const cards = await renderCards([pipeline]);

    expect(page.word).toBe("");
    expect(cards.get(pipeline.name)).toEqual({ word: "", height: "", tomorrow: false, fill: null });
  });
});
