/**
 * @jest-environment node
 */

// A location row flagged isMetro renders as a metro aggregate, so the sitemap
// keeps it on the editorial rule even when its slug is not a known metro area.
// The city hub data rule (3+ beaches) applies only to plain city rows.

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

// Search performance can list a hub on its own; switch it off so only the
// data rule and the editorial row decide.
jest.mock("@/lib/seo/gsc-performance-protection", () => ({
  ...jest.requireActual("@/lib/seo/gsc-performance-protection"),
  isGscPerformanceProtected: jest.fn(() => false),
}));

import sitemap from "@/app/sitemap";
import { getAllBeachLocations } from "@/actions/beach/beach-location-list-actions";
import { getBeaches } from "@/actions/beach/beach-query-actions";
import { getReviewedCityEditorialContent } from "@/actions/city/city-editorial-actions";
import { isMetroArea } from "@/lib/constants/metro-areas";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { slugifyAscii } from "@/lib/utils/text-utils";

interface HubFixture {
  city: string;
  state: string;
  beachCount: number;
}

interface LocationRow {
  country: string;
  state: string;
  city: string;
  beachCount: number;
  isMetro?: boolean;
}

// A plain city slug: isMetroArea() is false, so only the row flag can mark it metro.
const FLAGGED_HUB: HubFixture = { city: "Example Cove", state: "CA", beachCount: 3 };

function hubPath(hub: HubFixture): string {
  return `/${hub.state.toLowerCase()}/${slugifyAscii(hub.city)}`;
}

interface BeachFixture {
  id: string;
  slug: string;
  name: string;
  city: string;
  state: string;
  country: string;
  lat: number;
  lon: number;
  break_type: string;
  skill_level: string;
}

function beachesFor(hub: HubFixture): BeachFixture[] {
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

function locationRow(hub: HubFixture, isMetro: boolean): LocationRow {
  const row: LocationRow = {
    country: "USA",
    state: hub.state,
    city: hub.city,
    beachCount: hub.beachCount,
  };
  if (isMetro) row.isMetro = true;
  return row;
}

function emptyCoverageQuery(): Record<string, jest.Mock> {
  const query: Record<string, jest.Mock> = {};
  for (const method of ["select", "in", "gte", "lt", "lte", "not"]) {
    query[method] = jest.fn(() => query);
  }
  query.limit = jest.fn(async () => ({ data: [], error: null }));
  return query;
}

// One row per run: the sitemap emits metro rows first and de-duplicates URLs,
// so a flagged and a plain row for one slug in the same run would mask each other.
async function sitemapPathsFor(row: LocationRow): Promise<Set<string>> {
  (getAllBeachLocations as jest.Mock).mockResolvedValue({ success: true, data: [row] });
  const routes = await sitemap();
  return new Set(routes.map((route) => new URL(route.url).pathname));
}

describe("sitemap city hubs: the isMetro row flag keeps the editorial rule", () => {
  const originalSwitch = process.env.CITY_HUB_DATA_INDEX;

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.CITY_HUB_DATA_INDEX;

    (createSupabaseServiceRoleClient as jest.Mock).mockResolvedValue({
      from: jest.fn(() => emptyCoverageQuery()),
    });
    (getReviewedCityEditorialContent as jest.Mock).mockResolvedValue([]);
    (getBeaches as jest.Mock).mockResolvedValue({
      success: true,
      data: beachesFor(FLAGGED_HUB),
    });
  });

  afterAll(() => {
    if (originalSwitch === undefined) delete process.env.CITY_HUB_DATA_INDEX;
    else process.env.CITY_HUB_DATA_INDEX = originalSwitch;
  });

  it("uses a city slug that is not a known metro area", () => {
    expect(isMetroArea(slugifyAscii(FLAGGED_HUB.city))).toBe(false);
  });

  it("leaves a three-beach row flagged isMetro out of the sitemap when it has no editorial row", async () => {
    const paths = await sitemapPathsFor(locationRow(FLAGGED_HUB, true));

    expect(paths.has(hubPath(FLAGGED_HUB))).toBe(false);
  });

  it("lists the same three-beach row without the isMetro flag through the data rule", async () => {
    const paths = await sitemapPathsFor(locationRow(FLAGGED_HUB, false));

    expect(paths.has(hubPath(FLAGGED_HUB))).toBe(true);
  });
});
