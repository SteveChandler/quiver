/**
 * Tests for Flat Sitemap Generation
 *
 * Tests the sitemap.ts file that generates a single flat XML sitemap.
 * Reverted from segmented pattern due to Next.js 16 bug where generateSitemaps()
 * does NOT auto-generate a sitemap index at /sitemap.xml.
 *
 * Routes included:
 * - static: Home, features, about, etc.
 * - beaches: Beach detail pages + beach-level intent pages (tides, water-temp)
 * - locations: City/state listing pages
 * - intents: City and state intent pages (beginner, tide, etc.)
 * - guides: Hub region guide pages
 * - forecasts: Forecast hub and regional forecast pages
 */

// The sitemap reads sub-page coverage through unstable_cache so it lands on the
// same revalidate window as the force-static sub-pages. Jest has no incremental
// cache context, so pass the loader through unchanged.
jest.mock("next/cache", () => ({
  unstable_cache: jest.fn((fn: unknown) => fn),
}));

jest.mock("@sentry/nextjs", () => ({ captureException: jest.fn() }));

import { COMPARISON_SOURCE_REVIEW } from "@/app/best-surf-forecast-app/comparison-sources";
import sitemap, {
  buildBeachRoutes,
  buildIntentRoutes,
} from "@/app/sitemap";
import { getAllBeachLocations } from "@/actions/beach/beach-location-list-actions";
import { getBeaches } from "@/actions/beach/beach-query-actions";
import { getBeachesWithCameras } from "@/actions/beach/cam-actions";
import { getAllCamRegionSlugs } from "@/lib/data/cam-regions";
import { getAllCitiesWithBeachSkills } from "@/actions/beach/beach-location-actions";
import { getCitiesWithBestMonthsData } from "@/actions/city/best-time-actions";
import { getReviewedCityEditorialContent } from "@/actions/city/city-editorial-actions";
import {
  getAllBlogPosts,
  getLatestBlogModifiedDate,
} from "@/lib/data/blog-posts";
import { learnArticles } from "@/lib/data/learn-articles";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import * as Sentry from "@sentry/nextjs";
import { getTideStationSitemapRoutes } from "@/lib/tide-stations/sitemap";
import { slugifyAscii } from "@/lib/utils/text-utils";
import {
  getForecastIndexabilityForBeaches,
  type ForecastIndexabilitySnapshot,
} from "@/lib/seo/forecast-indexability";
import { isGscPerformanceProtected } from "@/lib/seo/gsc-performance-protection";
import { tideExtremesWindow } from "@/lib/seo/tide-meta-data";
import { unstable_cache } from "next/cache";
import { listStations } from "@/lib/services/wave-stations";

const BEACH_WITH_FRESH_FORECAST = {
  id: "windansea",
  slug: "windansea",
  name: "Windansea",
  city: "La Jolla",
  state: "CA",
  country: "USA",
  created_at: "2026-01-01T00:00:00.000Z",
};

const HAWAII_BEACH_WITH_FRESHER_FORECAST = {
  id: "waikiki",
  slug: "waikiki",
  name: "Waikiki",
  city: "Honolulu",
  state: "HI",
  country: "USA",
  created_at: "2026-01-01T00:00:00.000Z",
};

const FRESH_SNAPSHOT: ForecastIndexabilitySnapshot = {
  forecastAvailable: true,
  selectedStateComplete: true,
  forecastFresh: true,
  forecastValidAt: "2026-08-09T18:00:00.000Z",
  sourceDataUpdatedAt: "2026-08-09T16:00:00.000Z",
  primaryDataSource: "NOAA_NWS",
  isStale: false,
};

// Mock the action modules
jest.mock("@/actions/beach/beach-location-list-actions", () => ({
  getAllBeachLocations: jest.fn(),
}));

jest.mock("@/actions/beach/beach-query-actions", () => ({
  getBeaches: jest.fn(),
}));

jest.mock("@/actions/beach/cam-actions", () => ({
  getBeachesWithCameras: jest.fn(),
}));

jest.mock("@/actions/beach/beach-location-actions", () => ({
  getAllCitiesWithBeachSkills: jest.fn(),
}));

jest.mock("@/actions/city/best-time-actions", () => ({
  getCitiesWithBestMonthsData: jest.fn(),
}));

jest.mock("@/actions/city/city-editorial-actions", () => ({
  getReviewedCityEditorialContent: jest.fn(),
}));

jest.mock("@/lib/seo/forecast-indexability", () => ({
  ...jest.requireActual("@/lib/seo/forecast-indexability"),
  getForecastIndexabilityForBeaches: jest.fn(),
}));

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(),
}));

jest.mock("@/lib/services/wave-stations", () => ({
  listStations: jest.fn(async () => []),
}));

// Tide station URLs come from their own registry query (covered in
// __tests__/lib/tide-stations); here only their place in the flat sitemap matters.
jest.mock("@/lib/tide-stations/sitemap", () => ({
  getTideStationSitemapRoutes: jest.fn(async () => []),
}));

// Coverage is no longer "a row exists" -- the sitemap now runs the same
// predicates the sub-pages do (a detectable tide extreme, a parseable water
// temperature), so these fixtures have to carry real values, not bare ids.
function coverageRowsFor(table: string, beachIds: string[]): unknown[] {
  if (table === "tide_forecasts") {
    // Falls then rises: a low at index 1. The first point is only a neighbour.
    const heights = [1.0, 0.5, 1.2];
    return beachIds.flatMap((beach_id) =>
      heights.map((tide_height_m, hour) => ({
        beach_id,
        ts: new Date(Date.UTC(2026, 7, 8, 18 + hour)).toISOString(),
        tide_height_m,
      })),
    );
  }
  return beachIds.map((beach_id) => ({
    beach_id,
    water_temp: "68°F",
    forecast_at: "2026-08-08T18:00:00.000Z",
  }));
}

function createCoverageQueryMock(table = "enhanced_forecasts") {
  let beachIds: string[] = [];
  const query = {
    select: jest.fn(),
    in: jest.fn(),
    gte: jest.fn(),
    lt: jest.fn(),
    lte: jest.fn(),
    not: jest.fn(),
    limit: jest.fn(),
  };
  query.select.mockReturnValue(query);
  query.in.mockImplementation((_column: string, ids: string[]) => {
    beachIds = ids;
    return query;
  });
  query.gte.mockReturnValue(query);
  query.lt.mockReturnValue(query);
  query.lte.mockReturnValue(query);
  query.not.mockReturnValue(query);
  query.limit.mockImplementation(async () => ({
    data: coverageRowsFor(table, beachIds),
    error: null,
  }));
  return query;
}

function reviewedBeach() {
  return {
    seo_indexable: true,
    editorial_reviewed_at: "2026-07-13T00:00:00.000Z",
    editorial_sources: [{
      url: "https://www.noaa.gov/example",
      publisher: "NOAA",
      retrievedAt: "2026-07-13T00:00:00.000Z",
    }],
    description: "Reviewed local beach guidance.",
    wave_tips: "Use the local forecast and conditions before paddling out.",
  };
}

describe("Sitemap Generation", () => {
  const baseUrl = (
    process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"
  ).replace(/\/$/, "");

  beforeEach(() => {
    jest.clearAllMocks();

    (createSupabaseServiceRoleClient as jest.Mock).mockResolvedValue({
      from: jest.fn((table: string) => createCoverageQueryMock(table)),
    });

    (getForecastIndexabilityForBeaches as jest.Mock).mockImplementation(
      async (beaches: Array<string | { id: string }>) => {
        const snapshot: ForecastIndexabilitySnapshot = {
          forecastAvailable: true,
          selectedStateComplete: true,
          forecastFresh: true,
          forecastValidAt: "2026-08-08T18:00:00.000Z",
          sourceDataUpdatedAt: "2026-08-08T16:00:00.000Z",
          primaryDataSource: "NOAA_NWS",
          isStale: false,
        };
        return new Map(
          beaches.map((beach) => [typeof beach === "string" ? beach : beach.id, snapshot]),
        );
      },
    );

    // Default mocks
    (getAllBeachLocations as jest.Mock).mockResolvedValue({
      success: true,
      data: [],
    });

    (getBeaches as jest.Mock).mockResolvedValue({
      success: true,
      data: [],
    });

    (getBeachesWithCameras as jest.Mock).mockResolvedValue([
      { regionSlug: "southern-california", playback: { kind: "inline" } },
      { regionSlug: "florida", playback: { kind: "provider-link" } },
      { regionSlug: "hawaii", playback: { kind: "inline" } },
    ]);

    // Mock database-driven city resolution with skill-level flags
    (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
      success: true,
      data: [
        { city: "San Diego", state: "CA", country: "USA", beachCount: 15, hasBeginnerBeaches: true, hasAdvancedBeaches: true, hasLeastCrowdedBeaches: true, hasEditorialContent: true },
        { city: "Encinitas", state: "CA", country: "USA", beachCount: 5, hasBeginnerBeaches: true, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: true, hasEditorialContent: true },
      ],
    });

    (getCitiesWithBestMonthsData as jest.Mock).mockResolvedValue({
      success: true,
      data: [],
    });

    const source = {
      url: "https://www.noaa.gov/example",
      publisher: "NOAA",
      retrievedAt: "2026-07-13T00:00:00.000Z",
    };
    const intents = [
      "beginner",
      "least-crowded",
      "tide",
      "water-temp",
      "longboard",
      "dawn-patrol",
      "sunset",
      "best-time",
      null,
    ];
    (getReviewedCityEditorialContent as jest.Mock).mockImplementation(async () => {
      const cityResponse = await (getAllCitiesWithBeachSkills as jest.Mock)().catch(() => null);
      const locationResponse = await (getAllBeachLocations as jest.Mock)().catch(() => null);
      const cityRecords = new Map<string, { city: string; state: string; country: string }>();
      const addCity = (city: string, state: string, country: string) => {
        cityRecords.set(`${country}/${state}/${city}`, { city, state, country });
      };

      addCity("San Diego", "CA", "USA");
      addCity("Encinitas", "CA", "USA");
      if (cityResponse?.success) {
        for (const city of cityResponse.data ?? []) {
          addCity(city.city, city.state, city.country ?? "USA");
        }
      }
      if (locationResponse?.success) {
        for (const location of locationResponse.data ?? []) {
          addCity(location.city, location.state, location.country ?? "USA");
        }
      }

      return [...cityRecords.values()].flatMap(({ city, state, country }) =>
        intents.map((intent) => ({
          country_slug: country.toLowerCase() === "usa" || country.toLowerCase() === "us" ? "usa" : country.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          state_slug: state.toLowerCase(),
          city_slug: slugifyAscii(city),
          intent,
          seo_indexable: true,
          editorial_reviewed_at: "2026-07-13T00:00:00.000Z",
          editorial_sources: [source],
          seo_intro: "A reviewed local introduction.",
          seo_local_guidance: "Use the local access and seasonal guidance before planning.",
          description: ["Reviewed local surf guidance."],
          updated_at: "2026-07-13T00:00:00.000Z",
        })),
      );
    });
  });

  describe("Static Routes", () => {
    it("should include home page route", async () => {
      const result = await sitemap();
      const homeRoute = result.find((r) => r.url === `${baseUrl}/`);

      expect(homeRoute).not.toBeUndefined();
    });

    it("keys beach coverage cache entries with a collision-resistant digest", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [BEACH_WITH_FRESH_FORECAST],
      });

      await sitemap();

      expect(unstable_cache).toHaveBeenCalledWith(
        expect.any(Function),
        ["beach-sub-page-coverage", expect.stringMatching(/^1-[a-f0-9]{64}$/)],
        { revalidate: 3600 },
      );
    });

    it("should include /features route", async () => {
      const result = await sitemap();
      const route = result.find((r) => r.url === `${baseUrl}/features`);

      expect(route).not.toBeUndefined();
    });

    it("should include /about route", async () => {
      const result = await sitemap();
      const route = result.find((r) => r.url === `${baseUrl}/about`);

      expect(route).not.toBeUndefined();
    });

    it("should include /privacy route", async () => {
      const result = await sitemap();
      const route = result.find((r) => r.url === `${baseUrl}/privacy`);

      expect(route).not.toBeUndefined();
    });

    it("should include /map route", async () => {
      const result = await sitemap();
      const route = result.find((r) => r.url === `${baseUrl}/map`);

      expect(route).not.toBeUndefined();
    });

    it("should include /plans route", async () => {
      const result = await sitemap();
      const route = result.find((r) => r.url === `${baseUrl}/plans`);

      expect(route).not.toBeUndefined();
    });

    it("should include /free-surf-reports route", async () => {
      const result = await sitemap();
      const route = result.find((r) => r.url === `${baseUrl}/free-surf-reports`);

      expect(route).not.toBeUndefined();
    });

    it("should include /best-surf-forecast-app route", async () => {
      const result = await sitemap();
      const route = result.find(
        (r) => r.url === `${baseUrl}/best-surf-forecast-app`,
      );

      expect(route).not.toBeUndefined();
    });

    it("should include /forecast-accuracy (methodology page)", async () => {
      const result = await sitemap();
      const route = result.find((r) => r.url === `${baseUrl}/forecast-accuracy`);

      expect(route).not.toBeUndefined();
    });

    it("uses the review dates for comparison and methodology pages", async () => {
      const routes = new Map((await sitemap()).map(r => [r.url, r.lastModified]));
      expect(routes.get(`${baseUrl}/vs/surfline`)).toBe("2026-12-03");
      expect(routes.get(`${baseUrl}/forecast-accuracy`)).toBe("2026-08-05");
      expect(routes.get(`${baseUrl}/best-surf-forecast-app`)).toBe(COMPARISON_SOURCE_REVIEW.lastVerified);
    });

    it("leaves /download out (it redirects to /)", async () => {
      const urls = (await sitemap()).map((route) => route.url);
      expect(urls).not.toContain(`${baseUrl}/download`);
    });

    it("includes indexable public routes and keeps campaign routes out", async () => {
      const result = await sitemap();
      const routesByUrl = new Map(
        result.map((route) => [route.url, route] as const),
      );

      expect(routesByUrl.has(`${baseUrl}/android-beta`)).toBe(false);
      expect(routesByUrl.get(`${baseUrl}/guides`)?.lastModified).toBe(
        "2026-06-25",
      );
      expect(
        routesByUrl.get(`${baseUrl}/us-open-of-surfing-forecast`)
          ?.lastModified,
      ).toBe("2026-07-23");
      expect(routesByUrl.get(`${baseUrl}/support`)?.lastModified).toBe(
        "2026-06-25",
      );
      expect(
        routesByUrl.get(`${baseUrl}/data-deletion`)?.lastModified,
      ).toBe("2026-06-25");
      expect(routesByUrl.has(`${baseUrl}/pbsc`)).toBe(false);
    });

    it("should include /beaches/usa route", async () => {
      const result = await sitemap();
      const route = result.find((r) => r.url === `${baseUrl}/beaches/usa`);

      expect(route).not.toBeUndefined();
    });

    it("should include /beaches/mexico route", async () => {
      const result = await sitemap();
      const route = result.find((r) => r.url === `${baseUrl}/beaches/mexico`);

      expect(route).not.toBeUndefined();
    });

    it("uses the named static content version for static routes", async () => {
      const result = await sitemap();
      const homeRoute = result.find((r) => r.url === `${baseUrl}/`);

      expect(homeRoute?.lastModified).toBe("2026-02-10");
    });

    it("uses represented forecast writes for forecast freshness", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          BEACH_WITH_FRESH_FORECAST,
          HAWAII_BEACH_WITH_FRESHER_FORECAST,
        ],
      });
      (getForecastIndexabilityForBeaches as jest.Mock).mockResolvedValue(
        new Map([
          [BEACH_WITH_FRESH_FORECAST.id, FRESH_SNAPSHOT],
          [
            HAWAII_BEACH_WITH_FRESHER_FORECAST.id,
            {
              ...FRESH_SNAPSHOT,
              sourceDataUpdatedAt: "2026-08-09T17:00:00.000Z",
            },
          ],
        ]),
      );

      const result = await sitemap();

      expect(
        result.find((route) => route.url === `${baseUrl}/forecast`)
          ?.lastModified,
      ).toBe("2026-08-09T17:00:00.000Z");
      expect(
        result.find(
          (route) => route.url === `${baseUrl}/forecast/san-diego`,
        )?.lastModified,
      ).toBe("2026-08-09T16:00:00.000Z");
      expect(
        result.find((route) => route.url === `${baseUrl}/forecast/hawaii`)
          ?.lastModified,
      ).toBe("2026-08-09T17:00:00.000Z");
    });

    it("should include curated SEO funnel routes and skip Santa Cruz cams", async () => {
      const result = await sitemap();

      expect(result.find((r) => r.url === `${baseUrl}/surf-report/scripps-pier-today`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/surf-report/la-jolla-today`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/surf-cams/san-diego`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/beginner/santa-cruz`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/surf-cams/santa-cruz`)).toBeUndefined();
    });

    it("lists only canonical cam region pages and never a redirecting one", async () => {
      const result = await sitemap();

      expect(result.find((r) => r.url === `${baseUrl}/cams`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/surf-cams/southern-california`)).not.toBeUndefined();
      // Regional /cams URLs redirect to the consolidated /surf-cams family.
      expect(result.find((r) => r.url === `${baseUrl}/cams/southern-california`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/cams/florida`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/surf-cams/florida`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/cams/hawaii`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/surf-cams/hawaii`)).not.toBeUndefined();
    });

    it("keeps every cam region in the sitemap when the camera list is empty", async () => {
      jest.mocked(getBeachesWithCameras).mockResolvedValueOnce([]);
      const urls = (await sitemap()).map((route) => route.url);
      expect(urls).toEqual(expect.arrayContaining(
        getAllCamRegionSlugs().map((slug) => `${baseUrl}/surf-cams/${slug}`),
      ));
    });

    it("keeps a region with a pending camera check without restoring confirmed offline regions", async () => {
      (getBeachesWithCameras as jest.Mock).mockResolvedValueOnce([
        { regionSlug: "central-california", playback: { kind: "none", temporary: true } },
        { regionSlug: "texas", playback: { kind: "none" } },
      ]);
      const urls = (await sitemap()).map((route) => route.url);
      expect(urls).toContain(`${baseUrl}/surf-cams/central-california`);
      expect(urls).not.toContain(`${baseUrl}/surf-cams/texas`);
    });

    it("omits directory regions without live cams while keeping live and curated cam pages", async () => {
      (getBeachesWithCameras as jest.Mock).mockResolvedValue([
        { regionSlug: "central-california", playback: { kind: "none" } },
        { regionSlug: "florida", playback: { kind: "inline" } },
      ]);

      const urls = (await sitemap()).map((route) => route.url);

      expect(urls).not.toContain(`${baseUrl}/surf-cams/central-california`);
      expect(urls).toContain(`${baseUrl}/surf-cams/florida`);
      expect(urls).toContain(`${baseUrl}/surf-cams/san-diego`);
    });
  });

  describe("Buoy Routes", () => {
    it("lists indexable buoy stations and their hubs, and skips buoys on a read failure", async () => {
      jest.mocked(listStations).mockResolvedValueOnce([
        {
          slug: "torrey-pines-outer-ca-46225",
          country_code: "US",
          region: "CA",
          active: true,
          has_wave: true,
          last_wave_observed_at: new Date(Date.now() - 30 * 60_000).toISOString(),
        },
        {
          slug: "retired-buoy-1",
          country_code: "US",
          region: "CA",
          active: true,
          has_wave: true,
          last_wave_observed_at: "2025-01-01T00:00:00Z",
        },
      ] as never);
      const urls = (await sitemap()).map((route) => route.url);
      expect(urls).toEqual(
        expect.arrayContaining([
          `${baseUrl}/buoys`,
          `${baseUrl}/buoys/us`,
          `${baseUrl}/buoys/us/ca`,
          `${baseUrl}/buoys/station/torrey-pines-outer-ca-46225`,
        ]),
      );
      expect(urls).not.toContain(`${baseUrl}/buoys/station/retired-buoy-1`);

      jest.mocked(listStations).mockRejectedValueOnce(
        new Error("Could not find the table 'public.wave_stations' in the schema cache"),
      );
      const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      const withoutBuoys = (await sitemap()).map((route) => route.url);
      expect(withoutBuoys.some((url) => url.includes("/buoys"))).toBe(false);
      expect(withoutBuoys).toContain(`${baseUrl}/blog`);
      warn.mockRestore();
    });
  });

  describe("Blog Routes", () => {
    it("should include the blog hub and every finite blog post", async () => {
      const result = await sitemap();

      const blogHub = result.find((r) => r.url === `${baseUrl}/blog`);
      expect(blogHub).not.toBeUndefined();
      expect(blogHub?.lastModified).toBe(getLatestBlogModifiedDate());

      for (const post of getAllBlogPosts()) {
        const route = result.find(
          (r) => r.url === `${baseUrl}/blog/${post.slug}`,
        );

        expect(route).not.toBeUndefined();
        expect(route?.lastModified).toBe(
          post.dateModified ?? post.datePublished,
        );
      }
    });
  });

  describe("Learn Routes", () => {
    it("should include every canonical learn article and exclude retired aliases", async () => {
      const result = await sitemap();
      const latestArticleDate = learnArticles.reduce(
        (latest, article) =>
          (article.dateModified ?? article.datePublished ?? "") > latest
            ? article.dateModified ?? article.datePublished ?? latest
            : latest,
        "1970-01-01",
      );
      const learnHub = result.find((r) => r.url === `${baseUrl}/learn`);

      expect(learnHub?.lastModified).toBe(latestArticleDate);

      for (const article of learnArticles) {
        const route = result.find(
          (r) => r.url === `${baseUrl}/learn/${article.slug}`,
        );

        expect(route).not.toBeUndefined();
        expect(route?.lastModified).toBe(
          article.dateModified ?? article.datePublished,
        );
      }

      expect(
        result.find((r) => r.url === `${baseUrl}/learn/groundswell-vs-wind-swell`),
      ).not.toBeUndefined();
      expect(
        result.find((r) => r.url === `${baseUrl}/learn/wind-swell-vs-ground-swell`),
      ).toBeUndefined();
    });
  });

  describe("Database-Driven Intent Routes", () => {
    it("includes a water-temp city page with data and no editorial row", async () => {
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [{
          city: "Corolla",
          state: "NC",
          country: "USA",
          beachCount: 3,
          hasBeginnerBeaches: true,
          hasLeastCrowdedBeaches: true,
          hasEditorialContent: false,
          hasTideData: true,
          hasWaterTempData: true,
        }],
      });

      const routes = await buildIntentRoutes(new Map());

      expect(routes.map((route) => route.url)).toContain(
        `${baseUrl}/water-temp/corolla`,
      );
    });

    it.each([
      ["Huntington Beach", "CA", "huntington-beach"],
      ["Corolla", "NC", "corolla"],
      ["Kill Devil Hills", "NC", "kill-devil-hills"],
    ])(
      "keeps the proven %s water-temp city route in the sitemap",
      async (city, state, citySlug) => {
        (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
          success: true,
          data: [{
            city,
            state,
            country: "USA",
            beachCount: 3,
            hasBeginnerBeaches: true,
            hasLeastCrowdedBeaches: true,
            hasEditorialContent: false,
            hasTideData: true,
            hasWaterTempData: true,
          }],
        });

        const routes = await buildIntentRoutes(new Map());

        expect(routes.map((route) => route.url)).toContain(
          `${baseUrl}/water-temp/${citySlug}`,
        );
      },
    );

    it("lists tide and water-temp pages of 1- and 2-beach cities by the page rule", async () => {
      const smallCity = (city: string, beachCount: number) => ({
        city,
        state: "OR",
        country: "USA",
        beachCount,
        hasBeginnerBeaches: true,
        hasLeastCrowdedBeaches: true,
        hasEditorialContent: false,
        hasTideData: true,
        hasWaterTempData: true,
      });
      // Oregon here has 20+ beaches, so the 1-beach city is not in a thin state.
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          smallCity("Arch Cape", 1),
          smallCity("Bandon", 2),
          smallCity("Lincoln City", 20),
        ],
      });

      const urls = (await buildIntentRoutes(new Map())).map((route) => route.url);

      expect(urls).toEqual(
        expect.arrayContaining([
          `${baseUrl}/tide/arch-cape`,
          `${baseUrl}/water-temp/arch-cape`,
          `${baseUrl}/tide/bandon`,
          `${baseUrl}/water-temp/bandon`,
        ]),
      );
      expect(urls).not.toContain(`${baseUrl}/beginner/arch-cape`);
      expect(urls).not.toContain(`${baseUrl}/beginner/bandon`);
    });

    it("keeps a small city's tide page out when it has no tide data", async () => {
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [{
          city: "Bandon",
          state: "OR",
          country: "USA",
          beachCount: 2,
          hasEditorialContent: false,
          hasTideData: false,
          hasWaterTempData: true,
        }],
      });

      const urls = (await buildIntentRoutes(new Map())).map((route) => route.url);

      expect(urls).not.toContain(`${baseUrl}/tide/bandon`);
      expect(urls).toContain(`${baseUrl}/water-temp/bandon`);
    });

    it("still withholds a beginner city page with no editorial row", async () => {
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [{
          city: "Corolla",
          state: "NC",
          country: "USA",
          beachCount: 3,
          hasBeginnerBeaches: true,
          hasLeastCrowdedBeaches: true,
          hasEditorialContent: false,
          hasTideData: true,
          hasWaterTempData: true,
        }],
      });

      const routes = await buildIntentRoutes(new Map());

      expect(routes.map((route) => route.url)).not.toContain(
        `${baseUrl}/beginner/corolla`,
      );
    });

    it("lists a state hub whose cities have valid beaches but no editorial-approved city page", async () => {
      (getReviewedCityEditorialContent as jest.Mock).mockResolvedValue([]);
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [{
          id: "jax-beach",
          slug: "jacksonville-beach-pier",
          city: "Jacksonville",
          state: "FL",
          country: "USA",
          description: "Substantive local beach content.",
          wave_tips: "Use the forecast before choosing the peak.",
        }],
      });
      (getAllBeachLocations as jest.Mock).mockResolvedValue({
        success: true,
        // Two beaches: below the data rule, so the city page stays unproven.
        data: [{ city: "Jacksonville", state: "FL", country: "USA", beachCount: 2 }],
      });

      const result = await sitemap();
      const urls = new Set(result.map((route) => route.url));

      expect(urls.has(`${baseUrl}/fl/jacksonville`)).toBe(false);
      expect(urls.has(`${baseUrl}/beaches/usa/fl`)).toBe(true);
    });

    it("includes protected, data-rich city route families without editorial approval", async () => {
      (getReviewedCityEditorialContent as jest.Mock).mockResolvedValue([]);
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [{
          id: "san-diego-beach",
          slug: "unproven-san-diego-break",
          city: "San Diego",
          state: "CA",
          country: "USA",
          description: "Substantive local beach content.",
          wave_tips: "Use the forecast before choosing the peak.",
        }],
      });
      (getAllBeachLocations as jest.Mock).mockResolvedValue({
        success: true,
        data: [{
          city: "San Diego",
          state: "CA",
          country: "USA",
          beachCount: 15,
        }],
      });
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [{
          city: "Santa Cruz",
          state: "CA",
          country: "USA",
          beachCount: 8,
          hasBeginnerBeaches: true,
          hasAdvancedBeaches: true,
          hasLeastCrowdedBeaches: true,
          hasEditorialContent: true,
          hasTideData: true,
          hasWaterTempData: true,
        }, {
          city: "San Diego",
          state: "CA",
          country: "USA",
          beachCount: 15,
          hasBeginnerBeaches: true,
          hasAdvancedBeaches: true,
          hasLeastCrowdedBeaches: true,
          hasEditorialContent: true,
          hasTideData: true,
          hasWaterTempData: true,
        }],
      });
      (getCitiesWithBestMonthsData as jest.Mock).mockResolvedValue({
        success: true,
        data: [{ city: "La Jolla", state: "CA", beachCount: 5 }],
      });

      const result = await sitemap();
      const urls = new Set(result.map((route) => route.url));

      expect(urls.has(`${baseUrl}/tide/santa-cruz`)).toBe(true);
      expect(urls.has(`${baseUrl}/water-temp/santa-cruz`)).toBe(true);
      expect(urls.has(`${baseUrl}/longboard/san-diego`)).toBe(true);
      expect(urls.has(`${baseUrl}/best-time-to-surf/la-jolla`)).toBe(true);
      expect(urls.has(`${baseUrl}/ca/san-diego`)).toBe(true);
    });

    it("includes a metro-slug city hub with exactly one beach under the data rule", async () => {
      (getReviewedCityEditorialContent as jest.Mock).mockResolvedValue([]);
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [{
          id: "san-diego-beach",
          slug: "unproven-san-diego-break",
          city: "San Diego",
          state: "CA",
          country: "USA",
          description: "Substantive local beach content.",
          wave_tips: "Use the forecast before choosing the peak.",
        }],
      });
      (getAllBeachLocations as jest.Mock).mockResolvedValue({
        success: true,
        data: [{ city: "San Diego", state: "CA", country: "USA", beachCount: 1 }],
      });

      const result = await sitemap();
      const urls = new Set(result.map((route) => route.url));

      expect(urls.has(`${baseUrl}/ca/san-diego`)).toBe(true);
    });

    it("should generate intent routes for cities from database", async () => {
      const result = await sitemap();

      // San Diego should have intent routes (from mocked getAllCitiesWithBeachSkills)
      const sanDiegoIntentRoute = result.find(
        (r) => r.url === `${baseUrl}/beginner/san-diego`
      );
      expect(sanDiegoIntentRoute).not.toBeUndefined();

      // Encinitas should also have intent routes
      const encinitasIntentRoute = result.find(
        (r) => r.url === `${baseUrl}/beginner/encinitas`
      );
      expect(encinitasIntentRoute).not.toBeUndefined();
    });

    it("should call getAllCitiesWithBeachSkills with minimum beach count", async () => {
      await sitemap();

      expect(getAllCitiesWithBeachSkills).toHaveBeenCalledWith(1);
    });

    it("should generate all intent types for each city", async () => {
      const result = await sitemap();
      const intents = ["beginner", "least-crowded", "tide", "water-temp", "longboard", "dawn-patrol", "sunset"];

      intents.forEach((intent) => {
        const route = result.find(
          (r) => r.url === `${baseUrl}/${intent}/san-diego`
        );
        expect(route).not.toBeUndefined();
      });
    });

    it("omits a recommendation intent when its reviewed editorial entry is absent", async () => {
      (getReviewedCityEditorialContent as jest.Mock).mockResolvedValue([]);

      const result = await sitemap();

      expect(result.find((r) => r.url === `${baseUrl}/beginner/encinitas`)).toBeUndefined();
    });

    it("should exclude confirmed missing tide and water-temp city intent routes", async () => {
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            city: "Dry Harbor",
            state: "CA",
            country: "USA",
            ...reviewedBeach(),
            beachCount: 5,
            hasBeginnerBeaches: true,
            hasAdvancedBeaches: true,
            hasLeastCrowdedBeaches: true,
            hasEditorialContent: true,
            hasTideData: false,
            hasWaterTempData: false,
          },
          {
            city: "Live Harbor",
            state: "CA",
            country: "USA",
            beachCount: 5,
            hasBeginnerBeaches: true,
            hasAdvancedBeaches: true,
            hasLeastCrowdedBeaches: true,
            hasEditorialContent: true,
            hasTideData: true,
            hasWaterTempData: true,
          },
        ],
      });

      const result = await sitemap();

      expect(result.find((r) => r.url === `${baseUrl}/tide/dry-harbor`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/water-temp/dry-harbor`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/tide/live-harbor`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/water-temp/live-harbor`)).not.toBeUndefined();
    });

    it("should handle getAllCitiesWithBeachSkills failure gracefully", async () => {
      const consoleSpy = jest.spyOn(console, "error").mockImplementation();
      (getAllCitiesWithBeachSkills as jest.Mock).mockRejectedValue(
        new Error("Database error")
      );

      const result = await sitemap();

      // Database-derived city-level intent routes should be absent when there is
      // no data to derive them. Curated SEO funnel routes are static and remain.
      expect(result.find((r) => r.url === `${baseUrl}/beginner/nags-head`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/beginner/san-diego`)).not.toBeUndefined();

      // State intent pages remain public but are intentionally omitted until
      // independently reviewed state-level editorial is available.
      expect(result.find((r) => r.url === `${baseUrl}/tide/ca`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/water-temp/ca`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/beginner/ca`)).toBeUndefined();

      consoleSpy.mockRestore();
    });

    it("should exclude state-level intent routes pending independent review", async () => {
      const result = await sitemap();
      // Use CA, which has no separately curated funnel-page overlap.
      const usStates = ["ca"];
      const intents = ["beginner", "least-crowded", "tide", "water-temp", "longboard", "dawn-patrol", "sunset"];
      for (const state of usStates) {
        for (const intent of intents) {
          const route = result.find((r) => r.url === `${baseUrl}/${intent}/${state}`);
          expect(route).toBeUndefined();
        }
      }
    });

    it("excludes state-intent funnel pages from the sitemap too", async () => {
      const result = await sitemap();

      expect(result.find((r) => r.url === `${baseUrl}/longboard/fl`)).toBeUndefined();
    });
  });

  describe("Intent Route URLs", () => {
    it("should use correct URL format /{intent}/{city}", async () => {
      const result = await sitemap();
      const intentRoutes = result.filter(
        (r) => r.url.includes("/beginner/") || r.url.includes("/tide/")
      );

      intentRoutes.forEach((route) => {
        expect(route.url).toMatch(/\/(beginner|tide)\/[a-z-]+$/);
      });
    });

    it("should not generate city or filtered-state intent routes when getAllCitiesWithBeachSkills returns empty", async () => {
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [],
      });

      const result = await sitemap();

      // No database-derived city-level intent routes. Curated SEO funnel routes
      // are static and should still be present.
      expect(result.find((r) => r.url === `${baseUrl}/beginner/nags-head`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/beginner/san-diego`)).not.toBeUndefined();

      // Filtered state-level intent routes (beginner, longboard, least-crowded) are
      // excluded when city data returns empty — fail-closed prevents indexing empty pages.
      const stateBeginnerRoute = result.find(
        (r) => r.url === `${baseUrl}/beginner/ca`
      );
      expect(stateBeginnerRoute).toBeUndefined();

      // State-level routes are outside the sitemap until independently reviewed.
      const stateTideRoute = result.find(
        (r) => r.url === `${baseUrl}/tide/ca`
      );
      expect(stateTideRoute).toBeUndefined();
    });

    it("should exclude beginner/longboard intents for cities without beginner beaches", async () => {
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { city: "Advanced City", state: "CA", country: "USA", beachCount: 5, hasBeginnerBeaches: false, hasAdvancedBeaches: true, hasLeastCrowdedBeaches: true },
        ],
      });

      const result = await sitemap();

      // Should NOT have beginner or longboard for this city
      expect(result.find((r) => r.url === `${baseUrl}/beginner/advanced-city`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/longboard/advanced-city`)).toBeUndefined();

      // Should still include non-filtered intents
      expect(result.find((r) => r.url === `${baseUrl}/tide/advanced-city`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/water-temp/advanced-city`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/dawn-patrol/advanced-city`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/sunset/advanced-city`)).not.toBeUndefined();

      // least-crowded is included because hasLeastCrowdedBeaches is true
      expect(result.find((r) => r.url === `${baseUrl}/least-crowded/advanced-city`)).not.toBeUndefined();
    });

    it("should include beginner/longboard intents for cities WITH beginner beaches", async () => {
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { city: "Beginner Town", state: "CA", country: "USA", beachCount: 3, hasBeginnerBeaches: true, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false },
        ],
      });

      const result = await sitemap();

      // Should include beginner and longboard
      expect(result.find((r) => r.url === `${baseUrl}/beginner/beginner-town`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/longboard/beginner-town`)).not.toBeUndefined();
    });

    it("should include single-beach city intent routes in thin states with editorial content", async () => {
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          // NJ has 5 total beaches (< 20 threshold), Cocoa Beach has editorial content
          { city: "Cocoa Beach", state: "FL", country: "USA", beachCount: 1, hasBeginnerBeaches: true, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false, hasEditorialContent: true },
          { city: "Melbourne Beach", state: "FL", country: "USA", beachCount: 2, hasBeginnerBeaches: false, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false, hasEditorialContent: true },
          // Total FL beaches: 3 (< 20)
        ],
      });

      const result = await sitemap();

      // Single-beach city in thin state WITH editorial → included
      expect(result.find((r) => r.url === `${baseUrl}/tide/cocoa-beach`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/longboard/cocoa-beach`)).not.toBeUndefined();
    });

    it("should exclude single-beach city editorial intent routes in large states", async () => {
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          // CA has many beaches (>= 20), so single-beach cities are excluded
          { city: "Tiny Cove", state: "CA", country: "USA", beachCount: 1, hasBeginnerBeaches: true, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false, hasEditorialContent: true },
          { city: "San Diego", state: "CA", country: "USA", beachCount: 15, hasBeginnerBeaches: true, hasAdvancedBeaches: true, hasLeastCrowdedBeaches: true, hasEditorialContent: true },
          { city: "Encinitas", state: "CA", country: "USA", beachCount: 5, hasBeginnerBeaches: true, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: true, hasEditorialContent: true },
          // Total CA beaches: 21 (>= 20)
        ],
      });

      const result = await sitemap();

      // Single-beach city in large state → editorial intents excluded even with editorial content
      expect(result.find((r) => r.url === `${baseUrl}/dawn-patrol/tiny-cove`)).toBeUndefined();
      // Tide pages follow the page rule (data, not beach count)
      expect(result.find((r) => r.url === `${baseUrl}/tide/tiny-cove`)).not.toBeUndefined();
      // Multi-beach cities still included
      expect(result.find((r) => r.url === `${baseUrl}/dawn-patrol/san-diego`)).not.toBeUndefined();
    });

    it("should exclude single-beach city editorial intent routes without editorial content", async () => {
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          // Thin state but no editorial content → excluded
          { city: "No Content Beach", state: "ME", country: "USA", beachCount: 1, hasBeginnerBeaches: true, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false, hasEditorialContent: false },
          { city: "Quality Beach", state: "ME", country: "USA", beachCount: 1, hasBeginnerBeaches: true, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false, hasEditorialContent: true },
          // Total ME beaches: 2 (< 20)
        ],
      });

      const result = await sitemap();

      // No editorial → editorial intents excluded
      expect(result.find((r) => r.url === `${baseUrl}/dawn-patrol/no-content-beach`)).toBeUndefined();
      // Tide pages follow the page rule (data, not editorial content)
      expect(result.find((r) => r.url === `${baseUrl}/tide/no-content-beach`)).not.toBeUndefined();
      // Has editorial in thin state → included
      expect(result.find((r) => r.url === `${baseUrl}/dawn-patrol/quality-beach`)).not.toBeUndefined();
    });

    it("should exclude non-US cities from intent routes", async () => {
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { city: "San Diego", state: "CA", country: "USA", beachCount: 15, hasBeginnerBeaches: true, hasAdvancedBeaches: true, hasLeastCrowdedBeaches: true },
          { city: "Rosarito", state: "Baja California", country: "Mexico", beachCount: 3, hasBeginnerBeaches: true, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false },
          { city: "Puerto Nuevo", state: "Baja California", country: "Mexico", beachCount: 2, hasBeginnerBeaches: false, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false },
        ],
      });

      const result = await sitemap();

      // US city should be present
      expect(result.find((r) => r.url === `${baseUrl}/tide/san-diego`)).not.toBeUndefined();

      // Non-US cities should NOT have intent routes
      expect(result.find((r) => r.url === `${baseUrl}/tide/rosarito`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/tide/puerto-nuevo`)).toBeUndefined();
    });

    it("should add state suffix for cities whose slug is a substring of another city slug", async () => {
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { city: "Newport", state: "OR", country: "USA", beachCount: 5, hasBeginnerBeaches: true, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false },
          { city: "Newport Beach", state: "CA", country: "USA", beachCount: 10, hasBeginnerBeaches: true, hasAdvancedBeaches: true, hasLeastCrowdedBeaches: false },
          { city: "Koloa", state: "HI", country: "USA", beachCount: 3, hasBeginnerBeaches: true, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false },
          { city: "Waikoloa", state: "HI", country: "USA", beachCount: 5, hasBeginnerBeaches: false, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false },
          { city: "Ocean City", state: "NJ", country: "USA", beachCount: 3, hasBeginnerBeaches: true, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false },
          { city: "Ocean City", state: "MD", country: "USA", beachCount: 3, hasBeginnerBeaches: true, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false },
        ],
      });

      const result = await sitemap();

      // "newport" is in COLLISION_CITY_SLUGS → gets state suffix
      expect(result.find((r) => r.url === `${baseUrl}/tide/newport-or`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/tide/newport`)).toBeUndefined();

      // "newport-beach" is NOT in collision list → no suffix
      expect(result.find((r) => r.url === `${baseUrl}/tide/newport-beach`)).not.toBeUndefined();

      // "koloa" is in COLLISION_CITY_SLUGS → gets state suffix
      expect(result.find((r) => r.url === `${baseUrl}/tide/koloa-hi`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/tide/koloa`)).toBeUndefined();

      // "waikoloa" is NOT in collision list → no suffix
      expect(result.find((r) => r.url === `${baseUrl}/tide/waikoloa`)).not.toBeUndefined();

      // Ocean City exists in NJ and MD, so both sitemap routes are state-qualified.
      expect(result.find((r) => r.url === `${baseUrl}/tide/ocean-city-nj`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/tide/ocean-city-md`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/tide/ocean-city`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/longboard/ocean-city-nj`)).not.toBeUndefined();
    });

    it("should still include non-filtered intents for all cities regardless of skill/crowd flags", async () => {
      (getAllCitiesWithBeachSkills as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { city: "No Skill Data", state: "FL", country: "USA", beachCount: 5, hasBeginnerBeaches: false, hasAdvancedBeaches: false, hasLeastCrowdedBeaches: false },
        ],
      });

      const result = await sitemap();

      // Unfiltered intents always included (no state suffix since not in collision list)
      expect(result.find((r) => r.url === `${baseUrl}/tide/no-skill-data`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/water-temp/no-skill-data`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/dawn-patrol/no-skill-data`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/sunset/no-skill-data`)).not.toBeUndefined();

      // Filtered intents excluded (no beginner beaches, no least-crowded beaches)
      expect(result.find((r) => r.url === `${baseUrl}/beginner/no-skill-data`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/longboard/no-skill-data`)).toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/least-crowded/no-skill-data`)).toBeUndefined();
    });
  });

  describe("Beach Routes", () => {
    it("omits a tides sub-page when the beach has no tide coverage", () => {
      const routes = buildBeachRoutes(
        // Fixture carries only the fields buildBeachRoutes reads; the generated
        // beach row type has 78 columns and none of the rest affect routing.
        [BEACH_WITH_FRESH_FORECAST] as unknown as Parameters<
          typeof buildBeachRoutes
        >[0],
        new Map([[BEACH_WITH_FRESH_FORECAST.id, FRESH_SNAPSHOT]]),
        {
          tideCoverage: new Set<string>(),
          waterTempCoverage: new Set([BEACH_WITH_FRESH_FORECAST.id]),
        },
      );
      const urls = routes.map((route) => route.url);

      expect(urls).not.toContain(`${baseUrl}/ca/la-jolla/windansea/tides`);
      expect(urls).toContain(`${baseUrl}/ca/la-jolla/windansea/water-temp`);
    });

    it("keeps beach URLs listed when forecast coverage is unknown", () => {
      const routes = buildBeachRoutes(
        [BEACH_WITH_FRESH_FORECAST] as unknown as Parameters<
          typeof buildBeachRoutes
        >[0],
        new Map([[BEACH_WITH_FRESH_FORECAST.id, "forecast-coverage-unknown" as const]]),
        {
          tideCoverage: new Set<string>(),
          waterTempCoverage: new Set([BEACH_WITH_FRESH_FORECAST.id]),
        },
      );
      const urls = routes.map((route) => route.url);

      expect(urls).toContain(`${baseUrl}/ca/la-jolla/windansea`);
      expect(urls).toContain(`${baseUrl}/ca/la-jolla/windansea/water-temp`);
      expect(urls).not.toContain(`${baseUrl}/ca/la-jolla/windansea/tides`);
    });

    it("keeps the three GSC-protected water-temp beach routes in the sitemap", () => {
      const protectedRoutes = [
        {
          id: "huntington-state-beach",
          slug: "huntington-state-beach",
          city: "Huntington Beach",
          state: "CA",
          expectedPath: "/ca/huntington-beach/huntington-state-beach/water-temp",
        },
        {
          id: "corolla-corolla-nc",
          slug: "corolla-corolla-nc",
          city: "Corolla",
          state: "NC",
          expectedPath: "/nc/corolla/corolla-corolla-nc/water-temp",
        },
        {
          id: "kill-devil-hills-kill-devil-hills-nc",
          slug: "kill-devil-hills-kill-devil-hills-nc",
          city: "Kill Devil Hills",
          state: "NC",
          expectedPath: "/nc/kill-devil-hills/kill-devil-hills-kill-devil-hills-nc/water-temp",
        },
      ];
      const routes = buildBeachRoutes(
        protectedRoutes.map((beach) => ({
          ...beach,
          country: "USA",
        })) as unknown as Parameters<typeof buildBeachRoutes>[0],
        new Map(protectedRoutes.map((beach) => [beach.id, FRESH_SNAPSHOT])),
        {
          tideCoverage: new Set<string>(),
          waterTempCoverage: new Set(protectedRoutes.map((beach) => beach.id)),
        },
      );
      const urls = new Set(routes.map((route) => route.url));

      for (const beach of protectedRoutes) {
        expect(isGscPerformanceProtected(beach.expectedPath)).toBe(true);
        expect(urls).toContain(`${baseUrl}${beach.expectedPath}`);
      }
    });

    it("uses forecast freshness for beach URLs instead of editorial approval", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "forecast-authority",
            city: "San Diego",
            state: "CA",
            country: "USA",
            ...reviewedBeach(),
            seo_indexable: false,
          },
        ],
      });

      const result = await sitemap();
      expect(result.some((route) => route.url.endsWith("/ca/san-diego/forecast-authority"))).toBe(true);
    });

    it("omits a beach URL when its forecast coverage is stale", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "stale-forecast",
            city: "San Diego",
            state: "CA",
            country: "USA",
            ...reviewedBeach(),
          },
        ],
      });
      (getForecastIndexabilityForBeaches as jest.Mock).mockResolvedValue(
        new Map([
          ["beach-1", {
            forecastAvailable: true,
            selectedStateComplete: true,
            forecastFresh: false,
            forecastValidAt: "2026-08-07T18:00:00.000Z",
            sourceDataUpdatedAt: "2026-08-07T00:00:00.000Z",
            primaryDataSource: "CDIP",
            isStale: true,
          } satisfies ForecastIndexabilitySnapshot],
        ]),
      );

      const result = await sitemap();
      expect(result.some((route) => route.url.endsWith("/ca/san-diego/stale-forecast"))).toBe(false);
    });

    it("includes unreviewed beaches when forecast coverage is fresh", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [{
          id: "beach-unreviewed",
          slug: "unreviewed-break",
          city: "San Diego",
          state: "CA",
          country: "USA",
          description: "A beach with unreviewed content.",
          wave_tips: "Do not index this until a human has reviewed the evidence.",
        }],
      });

      const result = await sitemap();

      expect(result.find((r) => r.url.includes("unreviewed-break"))).not.toBeUndefined();
    });

    it("includes the canonical page and forecast subpages for a substantive unreviewed beach", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [{
          id: "swamis",
          slug: "swamis",
          city: "Encinitas",
          state: "CA",
          country: "USA",
          description: "A substantive local reef-break description.",
          wave_tips: "Use the channel and respect the established peak.",
        }],
      });

      const result = await sitemap();

      expect(
        result.find((route) => route.url === `${baseUrl}/ca/encinitas/swamis`),
      ).not.toBeUndefined();
      expect(
        result.find(
          (route) =>
            route.url === `${baseUrl}/ca/encinitas/swamis/tides`,
        ),
      ).not.toBeUndefined();
      expect(
        result.find(
          (route) =>
            route.url === `${baseUrl}/ca/encinitas/swamis/water-temp`,
        ),
      ).not.toBeUndefined();
    });

    it("reads tide coverage over the same window the tides sub-page reads", async () => {
      const now = new Date("2026-09-27T22:20:00.000Z");
      jest.useFakeTimers({ now });
      try {
        const tideQueries: Array<ReturnType<typeof createCoverageQueryMock>> = [];
        (createSupabaseServiceRoleClient as jest.Mock).mockResolvedValue({
          from: jest.fn((table: string) => {
            const query = createCoverageQueryMock(table);
            if (table === "tide_forecasts") tideQueries.push(query);
            return query;
          }),
        });
        (getBeaches as jest.Mock).mockResolvedValue({
          success: true,
          data: [{
            id: "swamis",
            slug: "swamis",
            city: "Encinitas",
            state: "CA",
            country: "USA",
            description: "A substantive local reef-break description.",
            wave_tips: "Use the channel and respect the established peak.",
          }],
        });

        await sitemap();

        const { from, to } = tideExtremesWindow(now);
        expect(tideQueries.length).toBeGreaterThan(0);
        for (const query of tideQueries) {
          expect(query.gte).toHaveBeenCalledWith("ts", from);
          expect(query.lte).toHaveBeenCalledWith("ts", to);
        }
      } finally {
        jest.useRealTimers();
      }
    });

    it("judges tide coverage on one station when an older station's rows overlap it", async () => {
      // The current station's 26 hours only rise: no turn, so no tides page.
      // The older station's rows, 0.3 m higher at the same hours, used to be
      // interleaved with them and made every hour look like a turn.
      const rising = Array.from({ length: 26 }, (_, i) => 0.1 + i * 0.01);
      const ts = (i: number): string => new Date(Date.UTC(2026, 8, 27, 21 + i)).toISOString();
      const tideRows = rising.flatMap((tide_height_m, i) => [
        { beach_id: "swamis", ts: ts(i), tide_height_m: tide_height_m + 0.3, source: "noaa_hilo_interpolated", station_id: "TWC0405", created_at: "2026-09-02T04:00:02.682Z" },
        { beach_id: "swamis", ts: ts(i), tide_height_m, source: "noaa", station_id: "9410170", created_at: "2026-09-16T04:00:02.481Z" },
      ]);
      (createSupabaseServiceRoleClient as jest.Mock).mockResolvedValue({
        from: jest.fn((table: string) => {
          const query = createCoverageQueryMock(table);
          if (table === "tide_forecasts") {
            query.limit.mockImplementation(async () => ({ data: tideRows, error: null }));
          }
          return query;
        }),
      });
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [{
          id: "swamis",
          slug: "swamis",
          city: "Encinitas",
          state: "CA",
          country: "USA",
          description: "A substantive local reef-break description.",
          wave_tips: "Use the channel and respect the established peak.",
        }],
      });

      const result = await sitemap();

      expect(result.find((route) => route.url === `${baseUrl}/ca/encinitas/swamis`)).not.toBeUndefined();
      expect(result.find((route) => route.url === `${baseUrl}/ca/encinitas/swamis/tides`)).toBeUndefined();
    });

    it("does not let editorial rejection veto a current forecast page", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [{
          id: "swamis",
          slug: "swamis",
          city: "Encinitas",
          state: "CA",
          country: "USA",
          description: "A substantive local reef-break description.",
          wave_tips: "Use the channel and respect the established peak.",
          seo_indexable: false,
          editorial_reviewed_at: "2026-07-13T00:00:00.000Z",
        }],
      });

      const result = await sitemap();

      expect(result.some((route) => route.url.includes("/swamis"))).toBe(true);
    });

    it("should use hierarchical URL for beaches with complete location data", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "sunset-cliffs-garbage",
            city: "San Diego",
            state: "CA",
            country: "USA",
            ...reviewedBeach(),
          },
        ],
      });

      const result = await sitemap();
      // Complete data uses hierarchical URL (canonical, no redirect)
      const hierarchicalRoute = result.find((r) =>
        r.url.includes("/ca/san-diego/sunset-cliffs")
      );
      expect(hierarchicalRoute).not.toBeUndefined();
    });

    it("should exclude beaches missing location data (no /spots/ fallback)", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "mystery-break",
            city: null,
            state: null,
            country: null,
          },
        ],
      });

      const result = await sitemap();
      // Incomplete data is excluded entirely — /spots/ is a retired legacy route.
      const spotsRoute = result.find((r) =>
        r.url.includes("/spots/mystery-break")
      );
      expect(spotsRoute).toBeUndefined();
      // No entry at all for this beach
      const anyBreakRoute = result.find((r) => r.url.includes("mystery-break"));
      expect(anyBreakRoute).toBeUndefined();
    });

    it.each([null, "", "   ", undefined])(
      "should exclude beaches with an explicitly unknown country (%j)",
      async (country) => {
        (getBeaches as jest.Mock).mockResolvedValue({
          success: true,
          data: [
            {
              id: "beach-unknown-country",
              slug: "k-40-puerto-nuevo",
              city: "Puerto Nuevo",
              state: "Baja California",
              country,
              ...reviewedBeach(),
            },
          ],
        });

        const result = await sitemap();

        expect(result.some((route) => route.url.includes("k-40-puerto-nuevo"))).toBe(false);
      },
    );

    it("should include beach routes using hierarchical URL for complete data", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "sunset-cliffs-garbage",
            city: "San Diego",
            state: "CA",
            country: "USA",
            updated_at: "2024-12-01T00:00:00Z",
            ...reviewedBeach(),
          },
        ],
      });

      const result = await sitemap();
      // Uses hierarchical URL when city and state are present (matches redirect in /spots/[slug])
      const beachRoute = result.find((r) =>
        r.url.includes("/ca/san-diego/sunset-cliffs")
      );

      expect(beachRoute).not.toBeUndefined();
    });

    it("should include tides and water-temp pages for beaches with hierarchical URLs", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "sunset-cliffs-garbage",
            city: "San Diego",
            state: "CA",
            country: "USA",
            ...reviewedBeach(),
          },
        ],
      });

      const result = await sitemap();

      // Tides/water-temp sub-pages are included in sitemap — they have robust
      // metadata, FAQs, structured data, and GSC shows Google already ranks them
      const tidesRoute = result.find((r) =>
        r.url.includes("/ca/san-diego/sunset-cliffs-garbage/tides")
      );
      const waterTempRoute = result.find((r) =>
        r.url.includes("/ca/san-diego/sunset-cliffs-garbage/water-temp")
      );

      expect(tidesRoute).not.toBeUndefined();
      expect(waterTempRoute).not.toBeUndefined();
    });

    it("should exclude beaches without hierarchical URLs entirely", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "mystery-break",
            city: null,
            state: null,
          },
        ],
      });

      const result = await sitemap();

      // Beaches without city+state are excluded entirely (no /spots/ fallback)
      expect(result.find((r) => r.url.includes("/spots/mystery-break"))).toBeUndefined();
      expect(result.find((r) => r.url.includes("mystery-break"))).toBeUndefined();
    });

    it("should use hierarchical URL for international beaches with complete data", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "teresas",
            city: "Rosarito",
            state: "Baja California",
            country: "Mexico",
            updated_at: "2024-12-01T00:00:00Z",
            ...reviewedBeach(),
          },
        ],
      });

      const result = await sitemap();
      // Uses hierarchical URL for international beaches with complete data
      const beachRoute = result.find((r) =>
        r.url.includes("/mexico/baja-california/rosarito/teresas")
      );

      expect(beachRoute).not.toBeUndefined();
    });

    it("lists the Spanish page only for a Mexico beach that has one", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { id: "beach-1", slug: "teresas", city: "Rosarito", state: "Baja California", country: "Mexico", ...reviewedBeach() },
          { id: "beach-2", slug: "sayulita", city: "Sayulita", state: "Nayarit", country: "Mexico", ...reviewedBeach() },
        ],
      });

      const urls = (await sitemap()).map((route) => route.url);

      expect(urls.filter((url) => url.startsWith(`${baseUrl}/es/`))).toEqual([
        `${baseUrl}/es/mexico`,
        `${baseUrl}/es/mexico/nayarit/sayulita/sayulita`,
      ]);
    });

    it("should include tides/water-temp subpages for eligible Mexico beaches", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "teresas",
            city: "Rosarito",
            state: "Baja California",
            country: "Mexico",
            ...reviewedBeach(),
          },
          {
            id: "beach-2",
            slug: "sunset-cliffs-garbage",
            city: "San Diego",
            state: "CA",
            country: "USA",
            ...reviewedBeach(),
          },
        ],
      });

      const result = await sitemap();

      // Mexico beach: main page AND dedicated subpages are present.
      expect(result.find((r) => r.url.includes("/mexico/baja-california/rosarito/teresas"))).not.toBeUndefined();
      expect(result.find((r) => r.url.includes("/mexico/baja-california/rosarito/teresas/tides"))).not.toBeUndefined();
      expect(result.find((r) => r.url.includes("/mexico/baja-california/rosarito/teresas/water-temp"))).not.toBeUndefined();

      // US beach: main page AND subpages present
      expect(result.find((r) => r.url.includes("/ca/san-diego/sunset-cliffs-garbage") && !r.url.includes("/tides") && !r.url.includes("/water-temp"))).not.toBeUndefined();
      expect(result.find((r) => r.url.includes("/ca/san-diego/sunset-cliffs-garbage/tides"))).not.toBeUndefined();
      expect(result.find((r) => r.url.includes("/ca/san-diego/sunset-cliffs-garbage/water-temp"))).not.toBeUndefined();
    });

    it("should filter out beaches without slug from beach entries", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: null, // Missing slug
            city: "San Diego",
            state: "CA",
          },
        ],
      });

      const result = await sitemap();
      // Beach with null slug should not be in beach entries
      const beachRoute = result.find(
        (r) => r.url.includes("/spots/") && r.url.includes("beach-1")
      );

      expect(beachRoute).toBeUndefined();
    });

    it("should exclude beaches without city (no /spots/ fallback)", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "sunset-cliffs-garbage",
            city: null, // Missing city — excluded from sitemap
            state: "CA",
          },
        ],
      });

      const result = await sitemap();
      // Neither hierarchical nor /spots/ URL should appear
      expect(result.find((r) => r.url.includes("/spots/sunset-cliffs"))).toBeUndefined();
      expect(result.find((r) => r.url.includes("sunset-cliffs"))).toBeUndefined();
    });

    it("should exclude beaches without state (no /spots/ fallback)", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "sunset-cliffs-garbage",
            city: "San Diego",
            state: null, // Missing state — excluded from sitemap
          },
        ],
      });

      const result = await sitemap();
      // Neither hierarchical nor /spots/ URL should appear
      expect(result.find((r) => r.url.includes("/spots/sunset-cliffs"))).toBeUndefined();
      expect(result.find((r) => r.url.includes("sunset-cliffs"))).toBeUndefined();
    });

    it("should include beach tides/water-temp routes", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "sunset-cliffs-garbage",
            city: "San Diego",
            state: "CA",
            country: "USA",
            ...reviewedBeach(),
          },
        ],
      });

      const result = await sitemap();

      const tidesRoute = result.find((r) =>
        r.url.includes("/ca/san-diego/sunset-cliffs-garbage/tides")
      );
      const waterTempRoute = result.find((r) =>
        r.url.includes("/ca/san-diego/sunset-cliffs-garbage/water-temp")
      );

      expect(tidesRoute).not.toBeUndefined();
      expect(waterTempRoute).not.toBeUndefined();
    });

    it("keeps unchanged US beach lastModified dates on the existing fallback", async () => {
      const updatedAt = "2024-11-15T12:00:00Z";
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "sunset-cliffs-garbage",
            city: "San Diego",
            state: "CA",
            country: "USA",
            updated_at: updatedAt,
            ...reviewedBeach(),
          },
        ],
      });

      const result = await sitemap();
      const beachRoute = result.find((r) =>
        r.url.includes("/ca/san-diego/sunset-cliffs") && !r.url.includes("/tides") && !r.url.includes("/water-temp")
      );

      expect(beachRoute?.lastModified).toBe("2026-02-10");
    });

    it("uses the newer Mexico template date when beach data predates a canonical change", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-1",
            slug: "teresas",
            city: "Rosarito",
            state: "Baja California",
            country: "Mexico",
            updated_at: "2026-07-01T00:00:00Z",
            ...reviewedBeach(),
          },
        ],
      });

      const result = await sitemap();
      const beachRoute = result.find(
        (r) =>
          r.url.includes("/mexico/baja-california/rosarito/teresas") &&
          !r.url.includes("/tides") &&
          !r.url.includes("/water-temp"),
      );

      expect(beachRoute?.lastModified).toBe("2026-08-03");
    });

    it("should handle getBeaches failure gracefully", async () => {
      const consoleSpy = jest.spyOn(console, "error").mockImplementation();
      (getBeaches as jest.Mock).mockResolvedValue({
        success: false,
        data: null,
      });

      const result = await sitemap();

      // Should still return other routes (static, locations, intents, guides, forecasts)
      expect(result.length).toBeGreaterThan(0);
      expect(result.find((r) => r.url === `${baseUrl}/`)).not.toBeUndefined();
      // Should not have any beach routes
      expect(result.find((r) => r.url.includes("/spots/"))).toBeUndefined();
      consoleSpy.mockRestore();
    });
  });

  describe("Location Routes", () => {
    it("keeps international country and state hubs in the sitemap when city editorial is not ready", async () => {
      (getAllBeachLocations as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { city: "Rosarito", state: "Baja California", country: "Mexico", beachCount: 7 },
        ],
      });
      (getReviewedCityEditorialContent as jest.Mock).mockResolvedValue([]);

      const result = await sitemap();

      expect(result.some((route) => route.url === `${baseUrl}/beaches/mexico`)).toBe(true);
      expect(result.some((route) => route.url === `${baseUrl}/beaches/mexico/baja-california`)).toBe(true);
      expect(result.some((route) => route.url === `${baseUrl}/mexico/baja-california/rosarito`)).toBe(false);
    });

    it("emits no country or region hub for a routed country without hub pages (Canada)", async () => {
      (getAllBeachLocations as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { city: "Tofino", state: "BC", country: "Canada", beachCount: 4 },
        ],
      });
      (getReviewedCityEditorialContent as jest.Mock).mockResolvedValue([]);

      const result = await sitemap();

      // Only app/beaches/usa and app/beaches/mexico exist; /beaches/canada would 404.
      expect(result.some((route) => route.url === `${baseUrl}/beaches/canada`)).toBe(false);
      expect(result.some((route) => route.url === `${baseUrl}/beaches/canada/bc`)).toBe(false);
      expect(result.some((route) => route.url === `${baseUrl}/beaches/mexico`)).toBe(true);
    });

    it("should include location routes from getAllBeachLocations", async () => {
      // Populate validCitySlugs so US cities pass the scored-beach cross-validation.
      // International cities (Mexico) bypass this check so no beach entry needed for Rosarito.
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { id: "b1", slug: "childrens-pool", city: "La Jolla", state: "CA", country: "USA", ...reviewedBeach() },
          { id: "b2", slug: "swamis", city: "Encinitas", state: "CA", country: "USA", ...reviewedBeach() },
        ],
      });
      (getAllBeachLocations as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { city: "La Jolla", state: "CA", country: "USA", beachCount: 5 },
          { city: "Encinitas", state: "CA", country: "USA", beachCount: 3 },
          { city: "Rosarito", state: "Baja California", country: "Mexico", beachCount: 4 },
        ],
      });

      const result = await sitemap();

      const laJollaRoute = result.find((r) =>
        r.url.endsWith("/ca/la-jolla")
      );
      expect(laJollaRoute).not.toBeUndefined();

      const rosaritoRoute = result.find((r) =>
        r.url.endsWith("/mexico/baja-california/rosarito")
      );
      expect(rosaritoRoute).not.toBeUndefined();

      const mexicoIndexRoute = result.find((r) =>
        r.url.endsWith("/beaches/mexico")
      );
      expect(mexicoIndexRoute).not.toBeUndefined();

      const bajaCaliforniaRoute = result.find((r) =>
        r.url.endsWith("/beaches/mexico/baja-california")
      );
      expect(bajaCaliforniaRoute).not.toBeUndefined();
    });

    it("should include USA state index routes under /beaches/usa/{state}", async () => {
      // Populate validCitySlugs for US cities — state index pages are derived from
      // cities that pass the scored-beach cross-validation.
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { id: "b1", slug: "windansea", city: "La Jolla", state: "CA", country: "USA" },
          { id: "b2", slug: "haleiwa-ali", city: "Haleiwa", state: "HI", country: "USA" },
        ],
      });
      (getAllBeachLocations as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { city: "La Jolla", state: "CA", country: "USA", beachCount: 5 },
          { city: "Haleiwa", state: "HI", country: "USA", beachCount: 3 },
          { city: "Rosarito", state: "Baja California", country: "Mexico", beachCount: 4 },
        ],
      });

      const result = await sitemap();

      const caStateIndex = result.find((r) => r.url === `${baseUrl}/beaches/usa/ca`);
      expect(caStateIndex).not.toBeUndefined();

      const hiStateIndex = result.find((r) => r.url === `${baseUrl}/beaches/usa/hi`);
      expect(hiStateIndex).not.toBeUndefined();

      // Ensure we don't create a USA state index for non-USA locations
      const bajaStateIndex = result.find((r) =>
        r.url === `${baseUrl}/beaches/usa/baja-california`
      );
      expect(bajaStateIndex).toBeUndefined();
    });

    it("should emit both island-specific canonical URLs for HI Waimea (waimea-kauai + waimea-big-island)", async () => {
      // Waimea is handled specially (island-specific pages emitted directly, bypassing validCitySlugs)
      (getAllBeachLocations as jest.Mock).mockResolvedValue({
        success: true,
        data: [{ city: "Waimea", state: "HI", country: "USA", beachCount: 5 }],
      });

      const result = await sitemap();

      const kauai = result.find((r) => r.url === `${baseUrl}/hi/waimea-kauai`);
      expect(kauai).not.toBeUndefined();

      const bigIsland = result.find(
        (r) => r.url === `${baseUrl}/hi/waimea-big-island`
      );
      expect(bigIsland).not.toBeUndefined();

      // Ensure ambiguous /waimea is not emitted
      const ambiguous = result.find((r) => r.url === `${baseUrl}/hi/waimea`);
      expect(ambiguous).toBeUndefined();
    });

    it("should emit ASCII-normalized canonical slugs for diacritics (Rincón -> rincon)", async () => {
      // Populate validCitySlugs so Rincón passes the scored-beach cross-validation.
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { id: "b1", slug: "domes", city: "Rincón", state: "PR", country: "USA", ...reviewedBeach() },
        ],
      });
      (getAllBeachLocations as jest.Mock).mockResolvedValue({
        success: true,
        data: [{ city: "Rincón", state: "PR", country: "USA", beachCount: 6 }],
      });

      const result = await sitemap();

      const canonical = result.find((r) => r.url.endsWith("/pr/rincon"));
      expect(canonical).not.toBeUndefined();

      const redirecting = result.find((r) => r.url.endsWith("/pr/rinc-n"));
      expect(redirecting).toBeUndefined();
    });

    it("should include single-beach city pages (beachCount >= 1) but exclude zero-beach cities", async () => {
      // Mock getBeaches so validCitySlugs is populated for "big-city" and "tiny-town".
      // Both need a matching beach entry to pass the scored-beach cross-validation.
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { id: "b1", slug: "main-peak", city: "Big City", state: "CA", country: "USA" },
          { id: "b2", slug: "lone-break", city: "Tiny Town", state: "CA", country: "USA" },
        ],
      });
      (getAllBeachLocations as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          // beachCount: 5 — well above threshold
          { city: "Big City", state: "CA", country: "USA", beachCount: 5 },
          // beachCount: 1 — single-beach cities are now included (threshold lowered from 2 to 1)
          { city: "Tiny Town", state: "CA", country: "USA", beachCount: 1 },
          // beachCount: 0 — no beaches, should be excluded (non-metro)
          { city: "Ghost Town", state: "CA", country: "USA", beachCount: 0 },
        ],
      });

      const result = await sitemap();

      // Both big-city and tiny-town have beachCount >= 1 AND a valid beach entry
      expect(result.find((r) => r.url.endsWith("/ca/big-city"))).not.toBeUndefined();
      expect(result.find((r) => r.url.endsWith("/ca/tiny-town"))).not.toBeUndefined();
      // ghost-town has no beaches — excluded even though it has no valid beach entry
      expect(result.find((r) => r.url.endsWith("/ca/ghost-town"))).toBeUndefined();
    });

    it("should include metro areas even though they have beachCount 0", async () => {
      // Mock getBeaches so validCitySlugs is populated for "encinitas".
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { id: "b1", slug: "swamis", city: "Encinitas", state: "CA", country: "USA" },
        ],
      });
      (getAllBeachLocations as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { city: "Orange County", state: "CA", country: "USA", beachCount: 0, isMetro: true },
          { city: "Encinitas", state: "CA", country: "USA", beachCount: 5 },
        ],
      });

      const result = await sitemap();

      // Metro area should still be included despite beachCount: 0
      expect(result.find((r) => r.url.endsWith("/ca/orange-county"))).not.toBeUndefined();
      expect(result.find((r) => r.url.endsWith("/ca/encinitas"))).not.toBeUndefined();
    });

    it("should handle getAllBeachLocations failure gracefully", async () => {
      const consoleSpy = jest.spyOn(console, "error").mockImplementation();
      (getAllBeachLocations as jest.Mock).mockResolvedValue({
        success: false,
        data: null,
      });

      const result = await sitemap();

      // Should still return other routes (static, beaches, intents, guides, forecasts)
      expect(result.length).toBeGreaterThan(0);
      expect(result.find((r) => r.url === `${baseUrl}/`)).not.toBeUndefined();
      // Should not have any state-level or city-level location routes from the failed generator
      // (though cities are still used for intent routes from a different data source)
      consoleSpy.mockRestore();
    });
  });

  describe("Guide Routes", () => {
    it("should include hub region guide routes", async () => {
      const result = await sitemap();

      // Check for expected hub regions
      expect(result.find((r) => r.url === `${baseUrl}/guides/surfing-southern-california`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/guides/surfing-san-diego`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/guides/surfing-orange-county`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/guides/surfing-hawaii`)).not.toBeUndefined();
    });

  });

  describe("Combined Sitemap", () => {
    it("adds tide hub and station URLs from the tide registry", async () => {
      (getTideStationSitemapRoutes as jest.Mock).mockResolvedValueOnce([
        { url: `${baseUrl}/tides` },
        { url: `${baseUrl}/tides/station/la-jolla-scripps-institution-wharf-ca-9410230` },
      ]);

      const result = await sitemap();

      expect(getTideStationSitemapRoutes).toHaveBeenCalledWith(baseUrl);
      expect(result.map((r) => r.url)).toEqual(
        expect.arrayContaining([
          `${baseUrl}/tides`,
          `${baseUrl}/tides/station/la-jolla-scripps-institution-wharf-ca-9410230`,
        ]),
      );
    });

    it("should include all route types in single sitemap", async () => {
      // Beach is in "San Diego" — add a La Jolla beach so validCitySlugs includes it
      (getBeaches as jest.Mock).mockResolvedValue({
        success: true,
        data: [
          { id: "beach-1", slug: "sunset-cliffs-garbage", city: "San Diego", state: "CA", ...reviewedBeach() },
          { id: "beach-2", slug: "la-jolla-cove", city: "La Jolla", state: "CA", country: "USA", ...reviewedBeach() },
        ],
      });
      (getAllBeachLocations as jest.Mock).mockResolvedValue({
        success: true,
        data: [{ city: "La Jolla", state: "CA", country: "USA", beachCount: 5 }],
      });

      const result = await sitemap();

      // Static routes
      expect(result.find((r) => r.url === `${baseUrl}/`)).not.toBeUndefined();
      expect(result.find((r) => r.url === `${baseUrl}/features`)).not.toBeUndefined();

      // Beach routes
      expect(result.find((r) => r.url.includes("sunset-cliffs"))).not.toBeUndefined();

      // Location routes
      expect(result.find((r) => r.url.endsWith("/ca/la-jolla"))).not.toBeUndefined();

      // Intent routes
      expect(result.find((r) => r.url.includes("/beginner/"))).not.toBeUndefined();

      // Guide routes
      expect(result.find((r) => r.url.includes("/guides/surfing-"))).not.toBeUndefined();

      // Forecast routes
      expect(result.find((r) => r.url === `${baseUrl}/forecast`)).not.toBeUndefined();

      // Sanity check: flat sitemap should contain a meaningful number of URLs
      expect(result.length).toBeGreaterThan(10);
    });
  });

  describe("Sitemap Structure", () => {
    it("omits changeFrequency and priority from every sitemap entry", async () => {
      const result = await sitemap();

      result.forEach((entry) => {
        expect(entry).not.toHaveProperty("changeFrequency");
        expect(entry).not.toHaveProperty("priority");
      });
    });

    it("does not collapse all lastModified values to one fixed date", async () => {
      const result = await sitemap();
      const lastModifiedValues = new Set(
        result.map((entry) => entry.lastModified),
      );

      expect(lastModifiedValues.size).toBeGreaterThan(1);
    });

    it("should return array of sitemap entries", async () => {
      const result = await sitemap();

      expect(Array.isArray(result)).toBe(true);
      result.forEach((entry) => {
        expect(entry).toHaveProperty("url");
        expect(entry).toHaveProperty("lastModified");
        expect(entry).not.toHaveProperty("changeFrequency");
        expect(entry).not.toHaveProperty("priority");
      });
    });

    it("should have all URLs starting with base URL", async () => {
      const result = await sitemap();

      result.forEach((entry) => {
        expect(entry.url.startsWith(baseUrl)).toBe(true);
        expect(Number.isNaN(Date.parse(String(entry.lastModified)))).toBe(false);
      });
    });
  });

  describe("Forecast Routes", () => {
    it("should include forecast hub landing page", async () => {
      const result = await sitemap();
      const forecastHub = result.find((r) => r.url === `${baseUrl}/forecast`);

      expect(forecastHub).not.toBeUndefined();
    });

    it("should include regional forecast pages", async () => {
      const result = await sitemap();
      const regionalForecast = result.find((r) => r.url.includes("/forecast/southern-california"));

      expect(regionalForecast).not.toBeUndefined();
    });
  });
  describe("when the sub-page coverage read fails", () => {
    // Each test uses its own beach id: the last good coverage is module state.
    const beachRow = (id: string) => ({
      id,
      slug: id,
      city: "Encinitas",
      state: "CA",
      country: "USA",
      description: "A substantive local reef-break description.",
      wave_tips: "Use the channel and respect the established peak.",
    });
    const failingClient = () => ({
      from: jest.fn(() => {
        const query = createCoverageQueryMock();
        query.limit.mockResolvedValue({ data: null, error: { message: "canceling statement due to statement timeout" } });
        return query;
      }),
    });
    let consoleError: jest.SpyInstance;

    beforeEach(() => {
      consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);
    });

    afterEach(() => consoleError.mockRestore());

    it("keeps tides and water-temp URLs for a beach with no last good read", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({ success: true, data: [beachRow("cold-fail")] });
      (createSupabaseServiceRoleClient as jest.Mock).mockResolvedValue(failingClient());

      const urls = (await sitemap()).map((route) => route.url);

      expect(urls).toContain(`${baseUrl}/ca/encinitas/cold-fail/tides`);
      expect(urls).toContain(`${baseUrl}/ca/encinitas/cold-fail/water-temp`);
    });

    it("keeps tides and water-temp URLs when client creation fails", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({ success: true, data: [beachRow("client-fail")] });
      (createSupabaseServiceRoleClient as jest.Mock).mockRejectedValue(new Error("missing service role key"));

      const urls = (await sitemap()).map((route) => route.url);

      expect(urls).toContain(`${baseUrl}/ca/encinitas/client-fail/tides`);
      expect(urls).toContain(`${baseUrl}/ca/encinitas/client-fail/water-temp`);
    });

    it("keeps a beach's last good answer: no tides stays out, water temp stays in", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({ success: true, data: [beachRow("last-good")] });
      (createSupabaseServiceRoleClient as jest.Mock).mockResolvedValue({
        from: jest.fn((table: string) => {
          const query = createCoverageQueryMock(table);
          if (table === "tide_forecasts") query.limit.mockResolvedValue({ data: [], error: null });
          return query;
        }),
      });
      const before = (await sitemap()).map((route) => route.url);
      expect(before).not.toContain(`${baseUrl}/ca/encinitas/last-good/tides`);
      expect(before).toContain(`${baseUrl}/ca/encinitas/last-good/water-temp`);

      (createSupabaseServiceRoleClient as jest.Mock).mockResolvedValue(failingClient());
      const urls = (await sitemap()).map((route) => route.url);

      expect(urls).not.toContain(`${baseUrl}/ca/encinitas/last-good/tides`);
      expect(urls).toContain(`${baseUrl}/ca/encinitas/last-good/water-temp`);
    });

    it("does not store a failed coverage read in the data cache; the next request reads again", async () => {
      // A cache double that, like unstable_cache, keeps what the loader resolves
      // per key and serves it on the next call.
      const stored = new Map<string, unknown>();
      (unstable_cache as jest.Mock).mockImplementation(
        (loader: () => Promise<unknown>, keyParts: string[]) => async () => {
          const key = keyParts.join("|");
          if (stored.has(key)) return stored.get(key);
          const value = await loader();
          stored.set(key, value);
          return value;
        },
      );
      const coverageKeys = () => [...stored.keys()].filter((key) => key.startsWith("beach-sub-page-coverage|"));
      try {
        (getBeaches as jest.Mock).mockResolvedValue({ success: true, data: [beachRow("cache-fail")] });
        (createSupabaseServiceRoleClient as jest.Mock).mockResolvedValue(failingClient());

        await sitemap();
        expect(coverageKeys()).toHaveLength(0);

        (createSupabaseServiceRoleClient as jest.Mock).mockResolvedValue({
          from: jest.fn((table: string) => createCoverageQueryMock(table)),
        });
        const urls = (await sitemap()).map((route) => route.url);

        expect(coverageKeys()).toHaveLength(1);
        expect(urls).toContain(`${baseUrl}/ca/encinitas/cache-fail/tides`);
      } finally {
        (unstable_cache as jest.Mock).mockImplementation((fn: unknown) => fn);
      }
    });

    it("lets a TypeError from the coverage query propagate without a report", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({ success: true, data: [beachRow("client-type-error")] });
      // A client without from(): the query call throws a TypeError, a code bug.
      (createSupabaseServiceRoleClient as jest.Mock).mockResolvedValue({});
      jest.mocked(Sentry.captureException).mockClear();

      await expect(sitemap()).rejects.toThrow(TypeError);
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it("lets an unrelated TypeError propagate without a report", async () => {
      (getBeaches as jest.Mock).mockResolvedValue({ success: true, data: [beachRow("type-error")] });
      (createSupabaseServiceRoleClient as jest.Mock).mockResolvedValue({
        from: jest.fn(() => {
          const query = createCoverageQueryMock();
          // Not an array: processing the rows throws a TypeError, a code bug.
          query.limit.mockResolvedValue({ data: 42, error: null });
          return query;
        }),
      });
      jest.mocked(Sentry.captureException).mockClear();

      await expect(sitemap()).rejects.toThrow(TypeError);
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });
  });
});
