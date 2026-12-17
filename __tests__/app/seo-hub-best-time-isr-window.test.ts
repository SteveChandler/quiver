/**
 * @jest-environment node
 */

// Next.js lowers an ISR page's revalidate to the shortest `unstable_cache`
// revalidate read during the render, so a declared window is only real if no
// read under the page is shorter. Record every window each render reads.
const mockCacheWindowsRead: number[] = [];

jest.mock("next/cache", () => ({
  unstable_cache: jest.fn(
    (
      fn: (...args: unknown[]) => Promise<unknown>,
      _keyParts?: string[],
      options?: { revalidate?: number | false },
    ) =>
      async (...args: unknown[]) => {
        if (typeof options?.revalidate === "number") {
          mockCacheWindowsRead.push(options.revalidate);
        }
        return fn(...args);
      },
  ),
}));

jest.mock("@/lib/supabase/server", () => ({
  createPublicReadClient: jest.fn(),
  createSupabaseServerClient: jest.fn(),
}));

jest.mock("@/lib/recommendations/selection", () => ({
  rankBeaches: jest.fn(async (beaches: unknown[]) => beaches),
}));

jest.mock("@/actions/city/city-metadata-actions", () => ({
  findCityBySlug: jest.fn(),
  getCityExcludeIntents: jest.fn().mockResolvedValue([]),
}));

jest.mock("@/actions/city/best-time-actions", () => ({
  getBestTimeToSurfData: jest.fn(),
}));

jest.mock("@/actions/city/city-editorial-actions", () => ({
  getCityEditorialContent: jest.fn().mockResolvedValue(null),
}));

jest.mock("@/actions/forecast/intent-forecast-actions", () => ({
  getIntentForecastSummary: jest.fn().mockResolvedValue(null),
}));

jest.mock("@/actions/beach/beach-location-list-actions", () => ({
  getLocationPageData: jest.fn(),
}));

jest.mock("@/actions/beach/beach-location-actions", () => ({
  getTopCitiesInState: jest.fn().mockResolvedValue([]),
}));

jest.mock("@/lib/data/server/city-editorial-photo", () => ({
  getCityEditorialPhoto: jest.fn().mockResolvedValue(null),
}));

jest.mock("@/lib/utils/best-time-to-surf-utils", () => ({
  getBestTimeToSurfUrl: jest.fn().mockResolvedValue(undefined),
}));

import BestTimeToSurfPage, {
  revalidate as bestTimeRevalidate,
} from "@/app/best-time-to-surf/[city]/page";
import LocationPage, {
  revalidate as hubRevalidate,
} from "@/app/beaches/[country]/[state]/[city]/page";
import { createPublicReadClient } from "@/lib/supabase/server";
import { findCityBySlug } from "@/actions/city/city-metadata-actions";
import { getBestTimeToSurfData } from "@/actions/city/best-time-actions";
import { getLocationPageData } from "@/actions/beach/beach-location-list-actions";
import { getIntentForecastSummary } from "@/actions/forecast/intent-forecast-actions";
import { isValidElement, type ReactNode } from "react";

const fromTables: string[] = [];

function mockPublicReads(): void {
  const builder: Record<string, unknown> = {};
  for (const method of [
    "select", "or", "eq", "ilike", "gte", "lt", "order", "limit", "in", "is", "not",
  ]) {
    builder[method] = jest.fn(() => builder);
  }
  builder.then = (resolve: (value: unknown) => unknown) =>
    resolve({ data: [], error: null });
  (createPublicReadClient as jest.Mock).mockReturnValue({
    from: jest.fn((table: string) => {
      fromTables.push(table);
      return builder;
    }),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCacheWindowsRead.length = 0;
  fromTables.length = 0;
  mockPublicReads();
});

describe("/beaches/[country]/[state]/[city] effective ISR window", () => {
  it("regenerates hourly, with no shorter cache read under the surf report", async () => {
    (getLocationPageData as jest.Mock).mockResolvedValue({
      success: true,
      data: {
        location: { city: "Test Harbor", state: "CA" },
        stats: { totalBeaches: 0 },
        beaches: [],
      },
    });

    await LocationPage({
      params: Promise.resolve({ country: "usa", state: "ca", city: "test-harbor" }),
    });

    // The surf report really ran its query; it just isn't cached under the page.
    expect(fromTables.length).toBeGreaterThan(0);
    expect(hubRevalidate).toBe(3600);
    expect(Math.min(hubRevalidate, ...mockCacheWindowsRead)).toBe(3600);
  });
});

describe("/best-time-to-surf/[city] effective ISR window", () => {
  it("regenerates hourly, including the live beach list it reads", async () => {
    (findCityBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: { cityName: "Test Harbor", state: "CA", stateName: "California" },
    });
    (getBestTimeToSurfData as jest.Mock).mockResolvedValue({
      success: true,
      data: {
        totalBeaches: 0,
        topBeaches: [],
        monthly: Array.from({ length: 12 }, (_, month) => ({
          monthName: new Date(2026, month, 1).toLocaleString("en-US", { month: "long" }),
          score: 50,
          bestMonthCount: 0,
        })),
        peakMonthName: "October",
        waterTempRange: "60-68",
      },
    });

    await BestTimeToSurfPage({ params: Promise.resolve({ city: "test-harbor" }) });

    expect(mockCacheWindowsRead).toContain(3600);
    expect(bestTimeRevalidate).toBe(3600);
    expect(Math.min(bestTimeRevalidate, ...mockCacheWindowsRead)).toBe(3600);
  });
});

// quiver#1590: the window labels come from getIntentForecastSummary in the
// beach zone, so the page must hand it each beach's timezone; the one sentence
// that carries the window is the visible answer, and no FAQ or JSON-LD copy
// may carry a different window.
describe("/best-time-to-surf/[city] best-window copy", () => {
  const westport = {
    id: "beach-westport",
    name: "Westport",
    slug: "westport",
    city: "Westport",
    state: "WA",
    timezone: "America/Los_Angeles",
  };

  function collect(node: ReactNode, out: { text: string[]; faq: unknown[] }): void {
    if (Array.isArray(node)) {
      node.forEach((child) => collect(child, out));
      return;
    }
    if (typeof node === "string") {
      out.text.push(node);
      return;
    }
    if (!isValidElement(node)) return;
    const props = node.props as { items?: unknown[]; children?: ReactNode };
    if (typeof node.type !== "string" && props.items && (node.type as { name?: string }).name === "FAQSchema") {
      out.faq.push(...props.items);
    }
    collect(props.children, out);
  }

  async function renderPage(summary: unknown): Promise<{ text: string[]; faq: unknown[] }> {
    (findCityBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: { cityName: "Westport", state: "WA", stateName: "Washington" },
    });
    (getBestTimeToSurfData as jest.Mock).mockResolvedValue({
      success: true,
      data: {
        totalBeaches: 1,
        topBeaches: [],
        monthly: Array.from({ length: 12 }, (_, month) => ({
          monthName: new Date(2026, month, 1).toLocaleString("en-US", { month: "long" }),
          score: 50,
          bestMonthCount: 0,
        })),
        peakMonthName: "October",
        waterTempRange: "48-56",
      },
    });
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "or", "eq", "ilike", "gte", "lt", "order", "limit", "in", "is", "not"]) {
      builder[method] = jest.fn(() => builder);
    }
    let table = "";
    builder.then = (resolve: (value: unknown) => unknown) =>
      resolve({ data: table === "beaches" ? [westport] : [], error: null });
    (createPublicReadClient as jest.Mock).mockReturnValue({
      from: jest.fn((name: string) => {
        table = name;
        return builder;
      }),
    });
    (getIntentForecastSummary as jest.Mock).mockResolvedValueOnce(summary);

    const element = await BestTimeToSurfPage({ params: Promise.resolve({ city: "westport" }) });
    const out = { text: [] as string[], faq: [] as unknown[] };
    collect(element, out);
    return out;
  }

  it("passes each beach's timezone to the forecast summary", async () => {
    await renderPage(null);

    expect(getIntentForecastSummary).toHaveBeenCalledWith(
      [expect.objectContaining({ id: "beach-westport", timezone: "America/Los_Angeles" })],
      "best-time",
    );
  });

  it("shows the tomorrow window once, and the FAQ / JSON-LD carry no other window", async () => {
    const out = await renderPage({
      bestWindow: { start: "9:30 AM", end: "10:30 AM", reason: "tide in range" },
      topPicks: [{ beachId: "beach-westport", name: "Westport", slug: "westport", waveHeight: "3-4 ft", windDirection: "6 mph", score: 90 }],
      conditions: { tide: "Rising", wind: "6 mph", swell: "3-4 ft" },
      isTomorrow: true,
      recommendationAvailability: { state: "available" },
    });
    const sentence = "Westport's best surf window tomorrow is 9:30 AM-10:30 AM; tide in range. Westport is the top pick at 3-4 ft.";

    expect(out.text).toContain(sentence);
    const windowTimes = /\d{1,2}:\d{2} (AM|PM)/;
    expect(out.text.filter((text) => windowTimes.test(text))).toEqual([sentence]);
    expect(out.faq.length).toBeGreaterThan(0);
    expect(JSON.stringify(out.faq)).not.toMatch(windowTimes);
  });

  it("shows the existing no-window sentence when there is no window", async () => {
    const out = await renderPage({
      bestWindow: null,
      topPicks: [],
      conditions: { tide: "Rising", wind: "6 mph", swell: "3-4 ft" },
      isTomorrow: false,
      recommendationAvailability: { state: "available" },
    });

    expect(out.text.some((text) => text.startsWith(
      "Westport's best surf window today starts with the live report: check tide, wind, and swell before you drive.",
    ))).toBe(true);
    expect(out.text.join(" ")).not.toMatch(/window (today|tomorrow) is/);
  });
});
