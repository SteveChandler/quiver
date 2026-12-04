/**
 * @jest-environment node
 */

import { NextRequest } from "next/server";

import { GET } from "@/app/api/landing/tomorrow/route";
import { getFeaturedBeaches } from "@/lib/data/server/featured-beaches";
import { getCachedRegionalForecastPageData } from "@/lib/utils/forecast-hub-utils";
import { createEmptyRegionalSummary } from "@/lib/utils/forecast-hub-utils";
import { FORECAST_REGIONS } from "@/lib/data/forecast-regions";

jest.mock("@/lib/middleware/api-wrappers", () => {
  const actual = jest.requireActual("@/lib/middleware/api-wrappers");
  return { ...actual, withRateLimit: jest.fn((handler) => handler) };
});

jest.mock("@/lib/utils/forecast-hub-utils", () => {
  const actual = jest.requireActual("@/lib/utils/forecast-hub-utils");
  return { ...actual, getCachedRegionalForecastPageData: jest.fn() };
});

jest.mock("@/lib/data/server/featured-beaches", () => ({
  getFeaturedBeaches: jest.fn(),
}));

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(() => ({
    from: () => ({
      select: () => ({
        in: () => ({ order: () => ({}) }),
      }),
    }),
  })),
}));

jest.mock("@/lib/supabase/query-builders", () => ({
  withApprovedPhotos: jest.fn(async () => ({
    data: [{ beach_id: "b1", image_url: "https://images.example.com/b1.jpg" }],
  })),
}));

const mockPageData = getCachedRegionalForecastPageData as jest.Mock;
const mockFeatured = getFeaturedBeaches as jest.Mock;

// 2026-12-03 12:00 in Los Angeles; tomorrow there is 2026-12-04.
const NOW = new Date("2026-12-03T20:00:00Z");

const beaches = [
  { id: "b1", name: "La Jolla Shores", slug: "la-jolla-shores", city: "La Jolla", state: "CA", country: "USA", timezone: "America/Los_Angeles" },
  { id: "b2", name: "Blacks Beach", slug: "blacks-beach", city: "San Diego", state: "CA", country: "USA", timezone: "America/Los_Angeles" },
];

function summaryWithTomorrow(regionSlug: string) {
  const summary = createEmptyRegionalSummary(FORECAST_REGIONS[regionSlug]);
  const day = (dateString: string, topBeaches: unknown[]) => ({
    ...summary.bestDay,
    dateString,
    date: new Date(`${dateString}T00:00:00Z`),
    topBeaches,
  });
  return {
    ...summary,
    recommendationAvailability: { state: "available" },
    days: [
      day("2026-12-03", [{ id: "b2", name: "Blacks Beach", slug: "blacks-beach", score: 90, waveHeight: 9 }]),
      day("2026-12-04", [
        { id: "b1", name: "La Jolla Shores", slug: "la-jolla-shores", score: 58, waveHeight: 4.3 },
        { id: "b2", name: "Blacks Beach", slug: "blacks-beach", score: 30, waveHeight: 6.4 },
      ]),
    ],
    bestSurfWindows: [
      { beach: { id: "b1" }, startIso: "2026-12-04T16:30:00Z", timezone: "America/Los_Angeles", localTimeLabel: "8:30-11:00 AM" },
      { beach: { id: "b2" }, startIso: "2026-12-06T16:00:00Z", timezone: "America/Los_Angeles", localTimeLabel: "8-10 AM" },
    ],
  };
}

function request(query = ""): NextRequest {
  return new NextRequest(`https://www.quiversurf.app/api/landing/tomorrow${query}`);
}

describe("GET /api/landing/tomorrow", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
    mockPageData.mockReset();
    mockFeatured.mockReset();
    mockPageData.mockImplementation(async (region: { slug: string }) => ({
      beaches,
      summary: summaryWithTomorrow(region.slug),
    }));
    mockFeatured.mockResolvedValue({
      beaches: [{ ...beaches[1], photo_url: "/images/blacks.webp" }],
      isNearby: false,
    });
  });

  afterEach(() => jest.useRealTimers());

  it("uses the default region when none is given", async () => {
    const response = await GET(request());
    const body = await response.json();

    expect(body.region).toEqual({ slug: "southern-california", name: "Southern California" });
    expect(mockPageData).toHaveBeenCalledWith(FORECAST_REGIONS["southern-california"]);
  });

  it("reads tomorrow, not today, with the hub's label, height and window", async () => {
    const body = await (await GET(request("?region=san-diego"))).json();

    expect(body.region.slug).toBe("san-diego");
    expect(body.cards).toEqual([
      {
        beachId: "b1",
        name: "La Jolla Shores",
        city: "La Jolla",
        href: expect.stringContaining("la-jolla-shores"),
        photoUrl: "https://images.example.com/b1.jpg",
        ratingLabel: "FAIR",
        waveHeightLabel: "4-5ft",
        windowLabel: "8:30-11:00 AM",
      },
      {
        beachId: "b2",
        name: "Blacks Beach",
        city: "San Diego",
        href: expect.stringContaining("blacks-beach"),
        photoUrl: null,
        ratingLabel: "MEH",
        waveHeightLabel: "6-7ft",
        // Blacks' best window is on Saturday, so tomorrow's card has none.
        windowLabel: null,
      },
    ]);
  });

  it("falls back to the default region for an unknown slug", async () => {
    const body = await (await GET(request("?region=atlantis"))).json();
    expect(body.region.slug).toBe("southern-california");
    const prototypeKey = await (await GET(request("?region=toString"))).json();
    expect(prototypeKey.region.slug).toBe("southern-california");
  });

  it("drops the rating and window while positive calls are held", async () => {
    mockPageData.mockImplementation(async (region: { slug: string }) => ({
      beaches,
      summary: { ...summaryWithTomorrow(region.slug), recommendationAvailability: { state: "none" } },
    }));
    const body = await (await GET(request("?region=san-diego"))).json();
    expect(body.cards[0]).toMatchObject({ ratingLabel: null, windowLabel: null, waveHeightLabel: "4-5ft" });
  });

  it("returns names and photos without numbers when the summary is empty", async () => {
    mockPageData.mockResolvedValue({
      beaches,
      summary: createEmptyRegionalSummary(FORECAST_REGIONS["san-diego"]),
    });
    const body = await (await GET(request("?region=san-diego"))).json();

    expect(body.cards).toEqual([
      expect.objectContaining({
        name: "Blacks Beach",
        photoUrl: "/images/blacks.webp",
        ratingLabel: null,
        waveHeightLabel: null,
        windowLabel: null,
      }),
    ]);
  });

  it("returns names without numbers when the regional cache throws", async () => {
    mockPageData.mockRejectedValue(new Error("beaches unavailable"));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const body = await (await GET(request("?region=san-diego"))).json();
    warn.mockRestore();

    expect(body.cards).toHaveLength(1);
    expect(body.cards[0]).toMatchObject({ ratingLabel: null, waveHeightLabel: null });
  });

  it("is CDN-cacheable per region and ignores coordinates", async () => {
    const response = await GET(request("?region=san-diego&lat=32.7&lon=-117.2"));
    expect(response.headers.get("Cache-Control")).toBe(
      "public, max-age=300, s-maxage=900, stale-while-revalidate=900",
    );
    expect(mockPageData).toHaveBeenCalledWith(FORECAST_REGIONS["san-diego"]);
    const body = JSON.stringify(await response.json());
    expect(body).not.toMatch(/32\.7|-117\.2/);
  });
});
