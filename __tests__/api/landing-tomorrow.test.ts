/**
 * @jest-environment node
 */

import { NextRequest } from "next/server";

import { GET } from "@/app/api/landing/tomorrow/route";
import { getFeaturedBeaches } from "@/lib/data/server/featured-beaches";
import { getCachedRegionalForecastPageData } from "@/lib/utils/forecast-hub-utils";
import { withApprovedPhotos } from "@/lib/supabase/query-builders";
import { getBeachesFromDb } from "@/lib/services/beach-query-service";
import {
  getBatchFreshForecastsFromCache,
  getFreshForecastFromCache,
} from "@/lib/utils/forecast-service-utils";

jest.mock("@/lib/middleware/api-wrappers", () => {
  const actual = jest.requireActual("@/lib/middleware/api-wrappers");
  return { ...actual, withRateLimit: jest.fn((handler) => handler) };
});

jest.mock("@/lib/utils/forecast-hub-utils", () => ({
  getCachedRegionalForecastPageData: jest.fn(),
}));

jest.mock("@/lib/utils/forecast-service-utils", () => ({
  getFreshForecastFromCache: jest.fn(),
  getBatchFreshForecastsFromCache: jest.fn(),
}));

jest.mock("@/lib/data/server/featured-beaches", () => ({
  getFeaturedBeaches: jest.fn(),
}));

const mockPhotoIds: string[][] = [];
jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(() => ({
    from: () => ({
      select: () => ({
        in: (_column: string, ids: string[]) => {
          mockPhotoIds.push(ids);
          return { order: () => ({}) };
        },
      }),
    }),
  })),
}));

jest.mock("@/lib/supabase/query-builders", () => ({
  withApprovedPhotos: jest.fn(),
}));

jest.mock("@/lib/services/beach-query-service", () => ({
  getBeachesFromDb: jest.fn(),
}));

const mockBeaches = getBeachesFromDb as jest.Mock;
const mockPhotos = withApprovedPhotos as jest.Mock;

function beach(
  id: string,
  name: string,
  city: string,
  extra: Partial<{ state: string; lat: number; review_count: number | null; average_rating: number | null }> = {},
) {
  return {
    id,
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    city,
    state: "CA",
    country: "USA",
    lat: 32.8,
    lon: -117.2,
    review_count: null,
    average_rating: null,
    ...extra,
  };
}

const BEACHES = [
  beach("sd1", "La Jolla Shores", "La Jolla", { review_count: 40 }),
  beach("sd2", "Blacks Beach", "San Diego", { review_count: 10 }),
  beach("sd3", "Swamis", "Encinitas", { review_count: 25 }),
  beach("sd4", "Pacific Beach", "San Diego", { review_count: 30 }),
  beach("sd5", "Tourmaline", "San Diego", { review_count: 5 }),
  beach("oc1", "Huntington Beach Pier", "Huntington Beach", { lat: 33.65, review_count: 99 }),
  beach("or1", "Short Sands", "Arch Cape", { state: "OR", lat: 45.76, review_count: 3 }),
  // Excluded from featured lists for a broken photo.
  beach("9e94759c-d531-4e5c-9bc2-d022acea9dcd", "Imperial Beach", "Imperial Beach", { review_count: 500 }),
];

function photosFor(ids: string[]) {
  return ids.map((id) => ({ beach_id: id, image_url: `https://images.example.com/${id}.jpg` }));
}

function request(query = ""): NextRequest {
  return new NextRequest(`https://www.quiversurf.app/api/landing/tomorrow${query}`);
}

async function names(query: string): Promise<string[]> {
  const body = await (await GET(request(query))).json();
  return body.cards.map((card: { name: string }) => card.name);
}

describe("GET /api/landing/tomorrow", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPhotoIds.length = 0;
    mockBeaches.mockResolvedValue({ success: true, data: BEACHES });
    mockPhotos.mockResolvedValue({ data: photosFor(["sd1", "sd2", "sd3", "sd4", "sd5", "oc1", "or1"]) });
  });

  it("uses the default region when none is given", async () => {
    const body = await (await GET(request())).json();
    expect(body.region).toEqual({ slug: "southern-california", name: "Southern California" });
  });

  it("sends four breaks from the region, most reviewed first, with no forecast values", async () => {
    const body = await (await GET(request("?region=san-diego"))).json();

    expect(body.region).toEqual({ slug: "san-diego", name: "San Diego" });
    expect(body.cards).toEqual([
      {
        beachId: "sd1",
        name: "La Jolla Shores",
        city: "La Jolla",
        href: expect.stringContaining("la-jolla-shores"),
        photoUrl: "https://images.example.com/sd1.jpg",
        waveHeightLabel: null,
        tier: null,
        tierLabel: null,
        bestWindowLabel: null,
      },
      expect.objectContaining({ name: "Pacific Beach" }),
      expect.objectContaining({ name: "Swamis" }),
      expect.objectContaining({ name: "Blacks Beach" }),
    ]);
    for (const card of body.cards) {
      expect([card.waveHeightLabel, card.tier, card.tierLabel, card.bestWindowLabel]).toEqual([null, null, null, null]);
    }
  });

  it("does not read forecast rows, the regional summary or the any-region featured list", async () => {
    await GET(request("?region=san-diego"));
    await GET(request());

    expect(getCachedRegionalForecastPageData).not.toHaveBeenCalled();
    expect(getFreshForecastFromCache).not.toHaveBeenCalled();
    expect(getBatchFreshForecastsFromCache).not.toHaveBeenCalled();
    expect(getFeaturedBeaches).not.toHaveBeenCalled();
  });

  it("never sends a break from outside the region it names", async () => {
    expect(await names("?region=oregon")).toEqual(["Short Sands"]);
    // Huntington has the most reviews but is not in a San Diego city.
    expect(await names("?region=san-diego")).not.toContain("Huntington Beach Pier");
  });

  it("puts breaks with a photo before breaks without one", async () => {
    mockPhotos.mockResolvedValue({ data: photosFor(["sd5", "sd2"]) });
    expect(await names("?region=san-diego")).toEqual(["Blacks Beach", "Tourmaline", "La Jolla Shores", "Pacific Beach"]);
  });

  it("gives the same four breaks on each request", async () => {
    const first = await names("?region=san-diego");
    const second = await names("?region=san-diego");
    expect(second).toEqual(first);
  });

  it("leaves out the beaches the featured lists exclude", async () => {
    expect(await names("?region=southern-california")).not.toContain("Imperial Beach");
  });

  it("falls back to the default region, and says so, when the region has no beaches", async () => {
    const body = await (await GET(request("?region=hawaii"))).json();
    expect(body.region).toEqual({ slug: "southern-california", name: "Southern California" });
    expect(body.cards.length).toBeGreaterThan(0);
  });

  it("falls back to the default region for an unknown slug", async () => {
    const body = await (await GET(request("?region=atlantis"))).json();
    expect(body.region.slug).toBe("southern-california");
    const prototypeKey = await (await GET(request("?region=toString"))).json();
    expect(prototypeKey.region.slug).toBe("southern-california");
  });

  it("asks photos for every region beach in short queries, and finds a photo low in the order", async () => {
    const many = Array.from({ length: 120 }, (_, index) =>
      beach(`ca${index}`, `Beach ${index}`, "San Diego", { review_count: 1000 - index }),
    );
    mockBeaches.mockResolvedValue({ success: true, data: many });
    // Only the last beach in the order has a photo.
    mockPhotos.mockImplementation(async () => ({ data: photosFor(["ca119"]) }));

    const body = await (await GET(request("?region=southern-california"))).json();

    expect(mockPhotoIds.every((ids) => ids.length <= 50)).toBe(true);
    expect(new Set(mockPhotoIds.flat()).size).toBe(120);
    expect(body.cards[0]).toMatchObject({ name: "Beach 119", photoUrl: "https://images.example.com/ca119.jpg" });
  });

  it("keeps the names when only the photo read fails", async () => {
    mockPhotos.mockRejectedValueOnce(new Error("photos down"));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const body = await (await GET(request("?region=san-diego"))).json();
    warn.mockRestore();

    expect(body.cards.map((card: { name: string }) => card.name)).toEqual([
      "La Jolla Shores",
      "Pacific Beach",
      "Swamis",
      "Blacks Beach",
    ]);
    expect(body.cards.every((card: { photoUrl: string | null }) => card.photoUrl === null)).toBe(true);
  });

  it("fails the route, uncached, when the beach list does not load", async () => {
    mockBeaches.mockResolvedValue({ success: false, error: "Database operation failed" });
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    const response = await GET(request("?region=san-diego"));
    errorLog.mockRestore();

    expect(response.status).toBe(500);
    expect(response.headers.get("Cache-Control")).toMatch(/no-store/);
  });

  it("is CDN-cacheable per region and ignores coordinates", async () => {
    const response = await GET(request("?region=san-diego&lat=32.7&lon=-117.2"));
    expect(response.headers.get("Cache-Control")).toBe(
      "public, max-age=300, s-maxage=900, stale-while-revalidate=900",
    );
    const body = JSON.stringify(await response.json());
    expect(body).not.toMatch(/32\.7|-117\.2/);
  });

  it("answers other methods with 405", async () => {
    const { POST, PUT, DELETE } = await import("@/app/api/landing/tomorrow/route");
    for (const handler of [POST, PUT, DELETE]) {
      expect((await handler()).status).toBe(405);
    }
  });
});
