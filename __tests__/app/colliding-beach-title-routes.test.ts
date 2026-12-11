/**
 * @jest-environment node
 */

import { generateMetadata as generateBeachSlugMetadata } from "@/app/beach/[slug]/page";
import { generateMetadata as generateSpotMetadata } from "@/app/spots/[slug]/page";
import { generateMetadata as generateInternationalBeachMetadata } from "@/app/[intent]/[city]/[beachSlug]/[intlBeachSlug]/page";
import type { SurfSpotSlug } from "@/lib/data/surf-spots";
import { getBeachBySlugOrId } from "@/lib/utils/beach-lookup-utils";
import { getBeachForecastPreview } from "@/actions/forecast-actions";
import { getSpotDataBySlug } from "@/actions/spot/spot-data-actions";
import { getBeachesBySlug } from "@/actions/beach/beach-query-actions";
import { getSpotSurfReportPublic } from "@/lib/services/spot-surf-report-service";

jest.mock("@/lib/utils/beach-lookup-utils", () => ({
  getBeachBySlugOrId: jest.fn(),
}));

jest.mock("@/actions/forecast-actions", () => ({
  getBeachForecastPreview: jest.fn(),
}));

jest.mock("@/actions/spot/spot-data-actions", () => ({
  getSpotDataBySlug: jest.fn(),
}));

jest.mock("@/actions/beach/beach-query-actions", () => ({
  getBeachesBySlug: jest.fn(),
}));

jest.mock("@/lib/services/spot-surf-report-service", () => ({
  getSpotSurfReportPublic: jest.fn(),
}));

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    const err = new Error("NEXT_NOT_FOUND");
    (err as Error & { digest?: string }).digest = "NEXT_NOT_FOUND";
    throw err;
  }),
  permanentRedirect: jest.fn(),
  redirect: jest.fn(),
}));

type BeachSlugMetadataProps = Parameters<typeof generateBeachSlugMetadata>[0];

function beachSlugProps(slug: string): BeachSlugMetadataProps {
  return { params: Promise.resolve({ slug }) };
}

function mockBeachLookup(beach: Record<string, unknown>): void {
  jest.mocked(getBeachBySlugOrId).mockResolvedValue(
    beach as unknown as Awaited<ReturnType<typeof getBeachBySlugOrId>>,
  );
}

function mockForecastPreview(waveHeight: string): void {
  jest.mocked(getBeachForecastPreview).mockResolvedValue({
    success: true,
    data: { wave_height: waveHeight },
  } as unknown as Awaited<ReturnType<typeof getBeachForecastPreview>>);
}

function freshSurfReport(waveHeight: string): Awaited<ReturnType<typeof getSpotSurfReportPublic>> {
  const now = Date.now();
  return {
    report: { waveHeight },
    isTomorrow: false,
    forecastContext: {
      selectedRowTime: new Date(now).toISOString(),
      waveHeight,
      sourceDataUpdatedAt: new Date(now - 60 * 60 * 1000).toISOString(),
      primaryDataSource: "NOAA_NWS",
      timezone: "America/Tijuana",
    },
    hourlyForecasts: [],
  } as unknown as Awaited<ReturnType<typeof getSpotSurfReportPublic>>;
}

describe("routes that title a beach whose short name collides with another beach", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("/beach/[slug] redirect fast path", () => {
    it("titles mission-beach-central with its place words, not the short name it shares", async () => {
      mockBeachLookup({
        id: "beach-mission-central",
        slug: "mission-beach-central",
        name: "Mission Beach (Central)",
        city: "San Diego",
        state: "CA",
        country: "USA",
        lat: 32.77,
        lon: -117.25,
      });

      const metadata = await generateBeachSlugMetadata(beachSlugProps("mission-beach-central"));

      expect(getBeachForecastPreview).not.toHaveBeenCalled();
      expect(metadata.alternates?.canonical).toContain("/ca/san-diego/mission-beach-central");
      expect(metadata.title).toBe("Mission Beach (Central) Surf Report & Forecast");
      expect(metadata.openGraph?.title).toBe(metadata.title);
    });

    it("keeps the short name for a bracketed beach that collides with no other beach", async () => {
      mockBeachLookup({
        id: "beach-blacks",
        slug: "blacks-beach",
        name: "Blacks Beach (Torrey Pines)",
        city: "San Diego",
        state: "CA",
        country: "USA",
        lat: 32.88,
        lon: -117.25,
      });

      const metadata = await generateBeachSlugMetadata(beachSlugProps("blacks-beach"));

      expect(metadata.alternates?.canonical).toContain("/ca/san-diego/blacks-beach");
      expect(metadata.title).toBe("Blacks Beach Surf Report & Forecast");
    });
  });

  describe("/beach/[slug] canonical path", () => {
    it("titles a colliding legacy beach from its slug when the request path is already canonical", async () => {
      mockBeachLookup({
        id: "beach-mission-central",
        slug: "mission-beach-central",
        name: "Mission Beach (Central)",
        city: null,
        state: null,
        country: null,
        lat: 32.77,
        lon: -117.25,
      });
      mockForecastPreview("2-3 ft");

      const metadata = await generateBeachSlugMetadata(beachSlugProps("mission-beach-central"));

      expect(getBeachForecastPreview).toHaveBeenCalledWith("beach-mission-central");
      expect(metadata.alternates?.canonical).toContain("/beach/mission-beach-central");
      expect(metadata.title).toBe("Mission Beach (Central): 2-3 ft Surf Report");
    });
  });

  describe("/spots/[slug]", () => {
    it("titles a colliding spot from its slug", async () => {
      jest.mocked(getSpotDataBySlug).mockResolvedValue({
        data: {
          id: "beach-seaside-cove-oregon",
          slug: "seaside-cove-oregon-seaside-or",
          name: "Seaside Cove (Oregon)",
          city: "Seaside",
          state: "OR",
          country: "USA",
          region: "Seaside, OR",
          description: "A sheltered cove next to the point.",
          breakType: "beach",
          skillLevel: "Intermediate",
        },
        dbHasLocation: true,
      } as unknown as Awaited<ReturnType<typeof getSpotDataBySlug>>);
      mockForecastPreview("2-3 ft");

      const metadata = await generateSpotMetadata({
        params: Promise.resolve({ slug: "seaside-cove-oregon-seaside-or" as SurfSpotSlug }),
      });

      expect(getBeachForecastPreview).toHaveBeenCalledWith("beach-seaside-cove-oregon");
      expect(metadata.alternates?.canonical).toContain("/or/seaside/seaside-cove-oregon-seaside-or");
      expect(metadata.title).toBe("Seaside Cove (Oregon): 2-3 ft Surf Report");
    });
  });

  describe("/[country]/[region]/[city]/[intlBeachSlug]", () => {
    // No international beach is in the collision map today; this proves the
    // route passes the slug, so a future entry reaches the title.
    it("titles a colliding international beach from its slug", async () => {
      jest.mocked(getBeachesBySlug).mockResolvedValue({
        success: true,
        data: [
          {
            id: "beach-intl-collision",
            slug: "mission-beach-central",
            name: "Mission Beach (Central)",
            city: "Ensenada",
            state: "Baja California",
            country: "Mexico",
            lat: 31.86,
            lon: -116.62,
            description: null,
            review_count: 0,
          },
        ],
      } as unknown as Awaited<ReturnType<typeof getBeachesBySlug>>);
      jest.mocked(getSpotSurfReportPublic).mockResolvedValue(freshSurfReport("2-3 ft"));

      const metadata = await generateInternationalBeachMetadata({
        params: Promise.resolve({
          intent: "mexico",
          city: "baja-california",
          beachSlug: "ensenada",
          intlBeachSlug: "mission-beach-central",
        }),
      });

      expect(getSpotSurfReportPublic).toHaveBeenCalledTimes(1);
      expect(metadata.alternates?.canonical).toContain(
        "/mexico/baja-california/ensenada/mission-beach-central",
      );
      expect(metadata.title).toBe(
        "Mission Beach (Central): 2-3 ft Surf Report in Ensenada, Baja California",
      );
    });
  });
});
