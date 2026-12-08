/**
 * @jest-environment node
 */

// A US city hub must be indexable exactly when the sitemap lists it. Both sides
// read one beach count per city and must reach the same decision from it.

jest.mock("next/cache", () => ({
  unstable_cache: jest.fn((fn: unknown) => fn),
}));

jest.mock("@sentry/nextjs", () => ({ captureException: jest.fn() }));

jest.mock("@/actions/beach/beach-location-list-actions", () => ({
  getAllBeachLocations: jest.fn(),
  getLocationPageData: jest.fn(),
}));

jest.mock("@/actions/beach/beach-query-actions", () => ({
  getBeaches: jest.fn(),
}));

jest.mock("@/actions/beach/cam-actions", () => ({
  getBeachesWithCameras: jest.fn(async () => []),
}));

jest.mock("@/actions/beach/beach-location-actions", () => ({
  getAllCitiesWithBeachSkills: jest.fn(async () => ({ success: true, data: [] })),
}));

jest.mock("@/actions/city/best-time-actions", () => ({
  getCitiesWithBestMonthsData: jest.fn(async () => ({ success: true, data: [] })),
}));

jest.mock("@/actions/city/city-editorial-actions", () => ({
  getReviewedCityEditorialContent: jest.fn(),
  getCityEditorialRead: jest.fn(),
}));

jest.mock("@/lib/seo/forecast-indexability", () => ({
  ...jest.requireActual("@/lib/seo/forecast-indexability"),
  getForecastIndexabilityForBeaches: jest.fn(async () => new Map()),
}));

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(),
}));

jest.mock("@/lib/services/wave-stations", () => ({
  listStations: jest.fn(async () => []),
}));

jest.mock("@/lib/tide-stations/sitemap", () => ({
  getTideStationSitemapRoutes: jest.fn(async () => []),
}));

// Search performance can index a hub on its own; switch it off so only the
// data rule and the editorial row decide.
jest.mock("@/lib/seo/gsc-performance-protection", () => ({
  ...jest.requireActual("@/lib/seo/gsc-performance-protection"),
  isGscPerformanceProtected: jest.fn(() => false),
}));

import type { Metadata } from "next";

import sitemap from "@/app/sitemap";
import { generateMetadata } from "@/app/beaches/[country]/[state]/[city]/city-page-metadata";
import {
  getAllBeachLocations,
  getLocationPageData,
} from "@/actions/beach/beach-location-list-actions";
import { getBeaches } from "@/actions/beach/beach-query-actions";
import {
  getCityEditorialRead,
  getReviewedCityEditorialContent,
} from "@/actions/city/city-editorial-actions";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { slugifyAscii } from "@/lib/utils/text-utils";

interface HubFixture {
  city: string;
  state: string;
  beachCount: number;
}

const THREE_BEACH_HUB: HubFixture = { city: "Example Cove", state: "CA", beachCount: 3 };
const TWO_BEACH_HUB: HubFixture = { city: "Sample Point", state: "CA", beachCount: 2 };
// The plain city row behind the San Diego metro slug: the page renders the metro.
const METRO_SLUG_HUB: HubFixture = { city: "San Diego", state: "CA", beachCount: 22 };
const HUBS = [THREE_BEACH_HUB, TWO_BEACH_HUB, METRO_SLUG_HUB];

function hubPath(hub: HubFixture): string {
  return `/${hub.state.toLowerCase()}/${slugifyAscii(hub.city)}`;
}

function beachesFor(hub: HubFixture) {
  return Array.from({ length: hub.beachCount }, (_, index) => ({
    id: `${slugifyAscii(hub.city)}-${index}`,
    slug: `${slugifyAscii(hub.city)}-break-${index}`,
    name: `${hub.city} Break ${index}`,
    city: hub.city,
    state: hub.state,
    country: "USA",
    lat: 33,
    lon: -117,
    break_type: "beach",
    skill_level: "intermediate",
  }));
}

function emptyCoverageQuery() {
  const query: Record<string, jest.Mock> = {};
  for (const method of ["select", "in", "gte", "lt", "lte", "not"]) {
    query[method] = jest.fn(() => query);
  }
  query.limit = jest.fn(async () => ({ data: [], error: null }));
  return query;
}

async function sitemapPaths(): Promise<Set<string>> {
  const routes = await sitemap();
  return new Set(routes.map((route) => new URL(route.url).pathname));
}

async function hubMetadata(hub: HubFixture): Promise<Metadata> {
  return generateMetadata({
    params: Promise.resolve({
      country: "usa",
      state: hub.state.toLowerCase(),
      city: slugifyAscii(hub.city),
    }),
  } as never);
}

function isIndexable(metadata: Metadata): boolean {
  return metadata.robots === undefined;
}

interface HubPageParams {
  country: string;
  state: string;
  city: string;
}

interface HubPageResponseInput {
  country: string;
  state: string;
  city: string;
  beachCount: number;
  islandSlug?: string;
}

// A getLocationPageData result for a hub outside HUBS, so the shared
// beforeEach mock and the parity loop stay unchanged.
function hubPageResponse(input: HubPageResponseInput): unknown {
  const hub: HubFixture = { city: input.city, state: input.state, beachCount: input.beachCount };
  const beaches = beachesFor(hub).map((beach, index) => ({
    ...beach,
    country: input.country,
    rank: index + 1,
  }));
  return {
    success: true,
    data: {
      location: { country: input.country, state: input.state, city: input.city },
      stats: {
        locationName: input.city,
        stateName: input.state,
        countryName: input.country,
        totalBeaches: beaches.length,
        averageRating: 0,
        totalReviews: 0,
        topBeaches: 0,
      },
      beaches,
      ...(input.islandSlug ? { islandSlug: input.islandSlug } : {}),
    },
  };
}

async function pageMetadata(params: HubPageParams): Promise<Metadata> {
  return generateMetadata({ params: Promise.resolve(params) } as never);
}

// The not-found and error fallbacks also skip the index decision; a canonical
// URL proves the page reached the hub rule.
function canonicalOf(metadata: Metadata): string {
  return String(metadata.alternates?.canonical ?? "");
}

describe("US city hub data rule: page metadata and sitemap agree", () => {
  const originalSwitch = process.env.CITY_HUB_DATA_INDEX;

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.CITY_HUB_DATA_INDEX;

    (createSupabaseServiceRoleClient as jest.Mock).mockResolvedValue({
      from: jest.fn(() => emptyCoverageQuery()),
    });
    (getReviewedCityEditorialContent as jest.Mock).mockResolvedValue([]);
    (getCityEditorialRead as jest.Mock).mockResolvedValue({ editorial: null, readFailed: false });
    (getBeaches as jest.Mock).mockResolvedValue({
      success: true,
      data: HUBS.flatMap(beachesFor),
    });
    (getAllBeachLocations as jest.Mock).mockResolvedValue({
      success: true,
      data: HUBS.map((hub) => ({
        country: "USA",
        state: hub.state,
        city: hub.city,
        beachCount: hub.beachCount,
      })),
    });
    (getLocationPageData as jest.Mock).mockImplementation(
      async (citySlug: string, stateSlug: string) => {
        const hub = HUBS.find(
          (candidate) =>
            slugifyAscii(candidate.city) === citySlug &&
            candidate.state.toLowerCase() === stateSlug,
        );
        if (!hub) return { success: false, error: "No beaches found for this location" };
        const beaches = beachesFor(hub).map((beach, index) => ({ ...beach, rank: index + 1 }));
        return {
          success: true,
          data: {
            location: { country: "USA", state: hub.state, city: hub.city },
            stats: {
              locationName: hub.city,
              stateName: hub.state,
              countryName: "USA",
              totalBeaches: beaches.length,
              averageRating: 0,
              totalReviews: 0,
              topBeaches: 0,
            },
            beaches,
          },
        };
      },
    );
  });

  afterAll(() => {
    if (originalSwitch === undefined) delete process.env.CITY_HUB_DATA_INDEX;
    else process.env.CITY_HUB_DATA_INDEX = originalSwitch;
  });

  it("indexes and lists a three-beach hub with no editorial row", async () => {
    const paths = await sitemapPaths();
    const metadata = await hubMetadata(THREE_BEACH_HUB);

    expect(paths.has(hubPath(THREE_BEACH_HUB))).toBe(true);
    expect(isIndexable(metadata)).toBe(true);
  });

  it("keeps a two-beach hub noindex and out of the sitemap", async () => {
    const paths = await sitemapPaths();
    const metadata = await hubMetadata(TWO_BEACH_HUB);

    expect(paths.has(hubPath(TWO_BEACH_HUB))).toBe(false);
    expect(metadata.robots).toMatchObject({ index: false });
  });

  it("does not index or list a metro slug through its plain city row", async () => {
    const paths = await sitemapPaths();
    const metadata = await hubMetadata(METRO_SLUG_HUB);

    expect(paths.has(hubPath(METRO_SLUG_HUB))).toBe(false);
    expect(metadata.robots).toMatchObject({ index: false });
  });

  it("drops the three-beach hub from both sides with CITY_HUB_DATA_INDEX=false", async () => {
    process.env.CITY_HUB_DATA_INDEX = "false";

    const paths = await sitemapPaths();
    const metadata = await hubMetadata(THREE_BEACH_HUB);

    expect(paths.has(hubPath(THREE_BEACH_HUB))).toBe(false);
    expect(metadata.robots).toMatchObject({ index: false });
  });

  it("keeps a three-beach hub noindex when its editorial read fails", async () => {
    (getCityEditorialRead as jest.Mock).mockResolvedValue({ editorial: null, readFailed: true });

    const metadata = await hubMetadata(THREE_BEACH_HUB);

    expect(metadata.robots).toMatchObject({ index: false });
  });

  it("leaves the three-beach hub out of the sitemap when the editorial read fails", async () => {
    (getReviewedCityEditorialContent as jest.Mock).mockResolvedValue(null);

    const paths = await sitemapPaths();

    expect(paths.has(hubPath(THREE_BEACH_HUB))).toBe(false);
  });

  it("keeps a three-beach Hawaii island hub noindex without an editorial row", async () => {
    const params: HubPageParams = { country: "usa", state: "hi", city: "waimea-kauai" };
    const islandResponse = hubPageResponse({
      country: "USA",
      state: "HI",
      city: "Waimea",
      beachCount: 3,
      islandSlug: "kauai",
    });
    (getLocationPageData as jest.Mock).mockResolvedValue(islandResponse);

    const metadata = await pageMetadata(params);

    expect(canonicalOf(metadata).endsWith("/hi/waimea-kauai")).toBe(true);
    expect(metadata.robots).toMatchObject({ index: false });

    // Control: the same three beaches without the island split take the data rule.
    (getLocationPageData as jest.Mock).mockResolvedValue(
      hubPageResponse({ country: "USA", state: "HI", city: "Waimea", beachCount: 3 }),
    );
    const plainMetadata = await pageMetadata(params);

    expect(canonicalOf(plainMetadata).endsWith("/hi/waimea-kauai")).toBe(true);
    expect(isIndexable(plainMetadata)).toBe(true);
  });

  it("keeps a three-beach Mexico hub noindex without an editorial row", async () => {
    const params: HubPageParams = {
      country: "mexico",
      state: "baja-california",
      city: "rosarito",
    };
    (getLocationPageData as jest.Mock).mockResolvedValue(
      hubPageResponse({
        country: "Mexico",
        state: "Baja California",
        city: "Rosarito",
        beachCount: 3,
      }),
    );

    const metadata = await pageMetadata(params);

    expect(canonicalOf(metadata).endsWith("/mexico/baja-california/rosarito")).toBe(true);
    expect(metadata.robots).toMatchObject({ index: false });

    // Control: the same response under the usa route takes the data rule.
    const usaMetadata = await pageMetadata({ ...params, country: "usa" });

    expect(canonicalOf(usaMetadata).endsWith("/baja-california/rosarito")).toBe(true);
    expect(isIndexable(usaMetadata)).toBe(true);
  });

  it.each([[true], [false]])(
    "never splits page and sitemap for any hub (data rule on: %s)",
    async (ruleOn) => {
      if (!ruleOn) process.env.CITY_HUB_DATA_INDEX = "false";

      const paths = await sitemapPaths();
      for (const hub of HUBS) {
        const metadata = await hubMetadata(hub);
        expect({ hub: hubPath(hub), listed: paths.has(hubPath(hub)) }).toEqual({
          hub: hubPath(hub),
          listed: isIndexable(metadata),
        });
      }
    },
  );
});
