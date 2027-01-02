import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { render, screen } from "@testing-library/react";
import { headers } from "next/headers";

import { getNearbyBeaches } from "@/actions/beach/beach-location-actions";
import { SUB_PAGE_DATA_UNKNOWN } from "@/lib/seo/sub-page-data-availability";
import { getTideMetaData } from "@/lib/seo/tide-meta-data";
import { getWaterTempMetaData } from "@/lib/seo/water-temp-meta-data";
import { isGscPerformanceProtected } from "@/lib/seo/gsc-performance-protection";
import { getBeachBySlugOrId } from "@/lib/utils/beach-lookup-utils";
import { renderBeachSubPage } from "@/lib/utils/beach-sub-page-utils";
import { BeachDetailClient } from "@/app/beach/[slug]/beach-detail-client";
import { ZineFooter } from "@/components/beach-detail/zine/zine-footer";
import { WaterTempSummaryHero } from "@/components/beach-detail/water-temp-summary-hero";
import { TideDatasetSchema } from "@/components/seo/tide-dataset-schema";
import { BeachTideNow } from "@/components/beach-detail/beach-tide-now";
import { StationTideProvider } from "@/components/beach-detail/station-tide-context";
import { buildCityTideView, loadStationTideView } from "@/lib/tides/city-tide-view";
import { enrichBeachesWithConditions } from "@/lib/utils/nearby-beach-enrichment";
import type { Beach } from "@/types/database";
import { cityToSlug, regionToSlug } from "@/lib/utils/beach-url-utils";

type PageTreeElement = ReactElement<{ children?: ReactNode }>;

function getPageChildren(page: PageTreeElement): ReactElement[] {
  return Children.toArray(page.props.children).filter(
    isValidElement,
  ) as ReactElement[];
}

const mockHeadersGet = jest.fn();

jest.mock("next/headers", () => ({
  headers: jest.fn(async () => ({
    get: mockHeadersGet,
  })),
}));

jest.mock("@/lib/utils/beach-lookup-utils", () => ({
  getBeachBySlugOrId: jest.fn(),
}));

jest.mock("@/actions/beach/beach-location-actions", () => ({
  getNearbyBeaches: jest.fn(),
}));

jest.mock("@/lib/seo/tide-meta-data", () => ({
  getTideMetaData: jest.fn(),
  tideExtremesWindow: jest.requireActual("@/lib/seo/tide-meta-data").tideExtremesWindow,
}));

jest.mock("@/lib/tides/city-tide-view", () => ({
  ...jest.requireActual("@/lib/tides/city-tide-view"),
  loadStationTideView: jest.fn().mockResolvedValue(null),
}));

jest.mock("@/lib/seo/water-temp-meta-data", () => ({
  getWaterTempMetaData: jest.fn(),
}));

jest.mock("@/lib/seo/gsc-performance-protection", () => ({
  ...jest.requireActual("@/lib/seo/gsc-performance-protection"),
  isGscPerformanceProtected: jest.fn(
    jest.requireActual("@/lib/seo/gsc-performance-protection").isGscPerformanceProtected,
  ),
}));

jest.mock("@/lib/utils/nearby-beach-enrichment", () => ({
  enrichBeachesWithConditions: jest.fn(),
}));

jest.mock("@/lib/utils/timezone-utils.server", () => ({
  getTimezoneFromCoords: jest.fn(() => "America/Los_Angeles"),
}));

const beach = {
  id: "beach-1",
  name: "Blacks",
  slug: "blacks",
  city: "San Diego",
  state: "CA",
  country: "USA",
  lat: 32.89,
  lon: -117.25,
} as Beach;

describe("renderBeachSubPage static rendering", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(isGscPerformanceProtected).mockImplementation(
      jest.requireActual("@/lib/seo/gsc-performance-protection").isGscPerformanceProtected,
    );
    (getBeachBySlugOrId as jest.MockedFunction<typeof getBeachBySlugOrId>)
      .mockResolvedValue(beach);
    (getNearbyBeaches as jest.MockedFunction<typeof getNearbyBeaches>)
      .mockResolvedValue({ success: true, data: [] });
    (getTideMetaData as jest.MockedFunction<typeof getTideMetaData>)
      .mockResolvedValue({
        nextHighTime: null,
        nextHighHeight: null,
        nextLowTime: null,
        nextLowHeight: null,
        nextHighAt: null,
        nextLowAt: null,
      });
    (getWaterTempMetaData as jest.MockedFunction<typeof getWaterTempMetaData>)
      .mockResolvedValue({ tempF: null, wetsuitRec: null });
    (
      enrichBeachesWithConditions as jest.MockedFunction<
        typeof enrichBeachesWithConditions
      >
    ).mockResolvedValue([]);
  });

  it.each([
    [true, null, true],
    [false, null, true],
    [true, 67, false],
  ])("shows the no-reading stamp when there is no reading regardless of protection (%s, %s)", async (protectedPage, tempF, showLine) => {
    jest.mocked(getBeachBySlugOrId).mockResolvedValue({ ...beach, slug: "huntington-state-beach", name: "Huntington State Beach", city: "Huntington Beach" });
    const beachPath = "/ca/huntington-beach/huntington-state-beach";
    expect(isGscPerformanceProtected(`${beachPath}/water-temp`)).toBe(true);
    if (!protectedPage) jest.mocked(isGscPerformanceProtected).mockReturnValue(false);
    jest.mocked(getWaterTempMetaData).mockResolvedValue({ tempF, wetsuitRec: tempF === null ? null : "3/2mm fullsuit" });

    const page = await renderBeachSubPage({ beachSlug: "huntington-state-beach", pageType: "water-temp", beachPath }) as PageTreeElement;

    const detail = getPageChildren(page).find((child) => child.type === BeachDetailClient);
    const hero = (detail?.props as { heroSummarySlot?: ReactElement } | undefined)?.heroSummarySlot;
    if (!hero) throw new Error("Expected a water temperature summary");
    render(hero);
    expect(screen.queryByText("No water reading near this break right now.") !== null).toBe(showLine);
    expect(screen.queryByText("no data") !== null).toBe(showLine);
  });

  describe("when the sub-page data read is unknown", () => {
    const mexicoBeach = { ...beach, id: "beach-mx", slug: "san-miguel", name: "San Miguel", city: "Ensenada", state: "Baja California", country: "Mexico" } as Beach;
    const cases = [
      ["US", beach, "/ca/san-diego/blacks", undefined],
      [
        "Mexico",
        mexicoBeach,
        `/mexico/${regionToSlug(mexicoBeach.state)}/${cityToSlug(mexicoBeach.city)}/san-miguel`,
        { region: regionToSlug(mexicoBeach.state), city: cityToSlug(mexicoBeach.city) },
      ],
    ] as const;

    it.each(cases)("fails the %s tides render so ISR keeps the last good page", async (_label, row, beachPath, expectedMexicoLocation) => {
      jest.mocked(getBeachBySlugOrId).mockResolvedValue(row);
      jest.mocked(getTideMetaData).mockResolvedValue({
        source: null, nextHighTime: null, nextHighHeight: null, nextLowTime: null,
        nextLowHeight: null, nextHighAt: null, nextLowAt: null,
        availability: "sub-page-data-unknown",
      });

      // No body, title or Dataset JSON-LD is produced: there is nothing to store.
      await expect(
        renderBeachSubPage({ beachSlug: row.slug!, pageType: "tides", beachPath, expectedMexicoLocation }),
      ).rejects.toMatchObject({ name: "SubPageDataUnknownError" });
    });

    it.each(cases)("fails the %s water-temp render so ISR keeps the last good page", async (_label, row, beachPath, expectedMexicoLocation) => {
      jest.mocked(getBeachBySlugOrId).mockResolvedValue(row);
      jest.mocked(getWaterTempMetaData).mockResolvedValue({
        tempF: null, wetsuitRec: null, availability: "sub-page-data-unknown",
      });

      await expect(
        renderBeachSubPage({ beachSlug: row.slug!, pageType: "water-temp", beachPath, expectedMexicoLocation }),
      ).rejects.toMatchObject({ name: "SubPageDataUnknownError" });
    });

    it("rejects an unknown reading on a protected beach before rendering the no-data stamp", async () => {
      const protectedBeach = {
        ...beach,
        slug: "huntington-state-beach",
        name: "Huntington State Beach",
        city: "Huntington Beach",
      };
      const beachPath = "/ca/huntington-beach/huntington-state-beach";
      expect(isGscPerformanceProtected(`${beachPath}/water-temp`)).toBe(true);
      jest.mocked(getBeachBySlugOrId).mockResolvedValue(protectedBeach);
      jest.mocked(getWaterTempMetaData).mockResolvedValue({
        tempF: null,
        wetsuitRec: null,
        availability: SUB_PAGE_DATA_UNKNOWN,
      });

      await expect(renderBeachSubPage({
        beachSlug: protectedBeach.slug,
        pageType: "water-temp",
        beachPath,
      })).rejects.toMatchObject({
        name: "SubPageDataUnknownError",
        message: "[renderBeachSubPage:water-temp] sub-page data unknown; not storing this render",
      });
    });

    it.each(cases)("renders the %s page when the read found no data", async (_label, row, beachPath, expectedMexicoLocation) => {
      jest.mocked(getBeachBySlugOrId).mockResolvedValue(row);

      await expect(
        renderBeachSubPage({ beachSlug: row.slug!, pageType: "tides", beachPath, expectedMexicoLocation }),
      ).resolves.toBeTruthy();
    });
  });

  it("never reads request headers", async () => {
    // Reading the request's user-agent here makes static routes silently lose
    // their platform decision. Platform must stay inside the client switch.
    mockHeadersGet.mockReturnValue("iPhone Safari");

    await renderBeachSubPage({
      beachSlug: "blacks",
      pageType: "tides",
      beachPath: "/ca/san-diego/blacks",
    });

    expect(headers).not.toHaveBeenCalled();
    expect(mockHeadersGet).not.toHaveBeenCalled();
  });

  it.each(["fes2022", "noaa", null])("forwards the tide source %s to its dataset schema", async (source) => {
    (getTideMetaData as jest.MockedFunction<typeof getTideMetaData>)
      .mockResolvedValue({
        nextHighTime: null,
        nextHighHeight: null,
        nextLowTime: null,
        nextLowHeight: null,
        nextHighAt: null,
        nextLowAt: null,
        source,
      });

    const page = await renderBeachSubPage({
      beachSlug: "blacks",
      pageType: "tides",
      beachPath: "/ca/san-diego/blacks",
    }) as PageTreeElement;
    const dataset = getPageChildren(page).find((child) => child.type === TideDatasetSchema);

    expect(dataset).toMatchObject({ props: { source } });
  });

  it("shows the station's own next tides in the hero and gives the client the same table", async () => {
    jest.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-14T19:13:00Z"));
    (getTideMetaData as jest.MockedFunction<typeof getTideMetaData>).mockResolvedValue({
      source: "noaa_hilo_interpolated",
      stationId: "1612668",
      nextHighTime: "7:00 PM",
      nextHighHeight: 0.4,
      nextLowTime: "2:00 PM",
      nextLowHeight: 0.3,
      nextHighAt: "2026-11-15T05:00:00Z",
      nextLowAt: "2026-11-15T00:00:00Z",
    });
    jest.mocked(loadStationTideView).mockResolvedValueOnce(
      buildCityTideView({
        timeZone: "Pacific/Honolulu",
        renderedAtMs: Date.now(),
        station: { name: "Haleiwa, Waialua Bay", slug: "haleiwa-waialua-bay-hi-1612668", sourceStationId: "1612668" },
        adjustmentFt: 0,
        hourly: [],
        extremes: [
          { ts: "2026-11-14T23:27:00Z", type: "low", heightM: 0.09 },
          { ts: "2026-11-15T04:47:00Z", type: "high", heightM: 0.13 },
        ],
      }),
    );

    const page = await renderBeachSubPage({
      beachSlug: "blacks",
      pageType: "tides",
      beachPath: "/ca/san-diego/blacks",
    }) as PageTreeElement;
    const children = getPageChildren(page);
    const provider = children.find((child) => child.type === StationTideProvider) as PageTreeElement | undefined;
    const beachDetail = provider?.props.children as ReactElement | undefined;
    const detailProps = beachDetail?.props as {
      heroHeadingLevel?: string;
      heroHeadingSuffix?: string;
      heroSummaryAboveMedia?: boolean;
      heroSummarySlot?: ReactElement;
    };

    expect(detailProps).toMatchObject({
      heroHeadingLevel: "h1",
      heroHeadingSuffix: "Tide Chart & Surf Windows",
      heroSummaryAboveMedia: true,
    });
    expect(detailProps.heroSummarySlot).toMatchObject({
      type: BeachTideNow,
      props: { display: { nextLowTime: "1:27 PM", nextHighTime: "6:47 PM" } },
    });
    expect((detailProps.heroSummarySlot?.props as { view?: { extremes: unknown[] } }).view?.extremes).toHaveLength(2);
    // The old navy band above the field-guide card is gone.
    expect(children.some((child) => (child.type as { name?: string }).name === "TideSummaryHero")).toBe(false);
    expect((provider?.props as { value?: { schedule: unknown[] } }).value?.schedule).toHaveLength(2);
    jest.restoreAllMocks();
  });

  it.each(["tides", "water-temp"] as const)("passes the server-rendered footer to the %s page", async (pageType) => {
    const page = await renderBeachSubPage({
      beachSlug: "blacks",
      pageType,
      beachPath: "/ca/san-diego/blacks",
    }) as PageTreeElement;
    const beachDetail = getPageChildren(page).find((child) => child.type === BeachDetailClient);

    expect((beachDetail?.props as { footerSlot?: ReactElement } | undefined)?.footerSlot)
      .toMatchObject({ type: ZineFooter, props: { beach } });
  });

  it("wires available water-temperature data into the zine hero", async () => {
    (getWaterTempMetaData as jest.MockedFunction<typeof getWaterTempMetaData>)
      .mockResolvedValue({ tempF: 67, wetsuitRec: "3/2mm fullsuit" });

    const page = await renderBeachSubPage({
      beachSlug: "blacks",
      pageType: "water-temp",
      beachPath: "/ca/san-diego/blacks",
    }) as PageTreeElement;
    const children = getPageChildren(page);
    const beachDetail = children.find(
      (child) => child.type === BeachDetailClient,
    );
    const beachDetailProps = beachDetail?.props as {
      heroHeadingLevel?: string;
      heroHeadingSuffix?: string;
      heroSummarySlot?: ReactElement;
    } | undefined;

    expect(beachDetail).toMatchObject({ type: BeachDetailClient });
    expect(beachDetailProps).toMatchObject({
      heroHeadingLevel: "h1",
      heroHeadingSuffix: "Water Temp & Wetsuit Guide",
    });
    expect(beachDetailProps?.heroSummarySlot).toMatchObject({
      type: WaterTempSummaryHero,
      props: {
        beachName: "Blacks",
        seasonalTrendsHref: "/water-temp/san-diego#seasonal-trends",
        seasonalTrendsLocation: "San Diego",
        waterTempData: { tempF: 67, wetsuitRec: "3/2mm fullsuit" },
      },
    });
    expect(children.some((child) => child.type === WaterTempSummaryHero)).toBe(false);
  });

  it("omits the seasonal-trends link for beaches outside US states", async () => {
    // /water-temp/{city} is a US-only route; linking a Mexico city there 404ed.
    jest.mocked(getBeachBySlugOrId).mockResolvedValue({
      ...beach,
      slug: "roberts-left",
      name: "Roberts Left",
      city: "Camalú",
      state: "Baja California",
      country: "Mexico",
    });
    (getWaterTempMetaData as jest.MockedFunction<typeof getWaterTempMetaData>)
      .mockResolvedValue({ tempF: 64, wetsuitRec: "3/2mm fullsuit" });

    const page = await renderBeachSubPage({
      beachSlug: "roberts-left",
      pageType: "water-temp",
      beachPath: "/mexico/baja-california/camalu/roberts-left",
    }) as PageTreeElement;
    const beachDetail = getPageChildren(page).find(
      (child) => child.type === BeachDetailClient,
    );
    const heroSummarySlot = (beachDetail?.props as { heroSummarySlot?: ReactElement } | undefined)
      ?.heroSummarySlot;

    expect(heroSummarySlot).toMatchObject({ type: WaterTempSummaryHero });
    expect((heroSummarySlot?.props as { seasonalTrendsHref?: string }).seasonalTrendsHref).toBeUndefined();
  });

  it("adds the state suffix to the seasonal-trends link for a city name shared by two states", async () => {
    // /water-temp/ocean-city has no page; only /water-temp/ocean-city-md and -nj exist.
    jest.mocked(getBeachBySlugOrId).mockResolvedValue({
      ...beach,
      slug: "8th-street-ocean-city-md",
      name: "8th Street",
      city: "Ocean City",
      state: "MD",
    });
    (getWaterTempMetaData as jest.MockedFunction<typeof getWaterTempMetaData>)
      .mockResolvedValue({ tempF: 54, wetsuitRec: "4/3mm fullsuit" });

    const page = await renderBeachSubPage({
      beachSlug: "8th-street-ocean-city-md",
      pageType: "water-temp",
      beachPath: "/md/ocean-city/8th-street-ocean-city-md",
    }) as PageTreeElement;
    const beachDetail = getPageChildren(page).find(
      (child) => child.type === BeachDetailClient,
    );
    const heroSummarySlot = (beachDetail?.props as { heroSummarySlot?: ReactElement } | undefined)
      ?.heroSummarySlot;

    expect((heroSummarySlot?.props as { seasonalTrendsHref?: string }).seasonalTrendsHref)
      .toBe("/water-temp/ocean-city-md#seasonal-trends");
  });

  it("keeps the crawl-copy H1 and tide companion link when temperature is unavailable", async () => {
    const page = await renderBeachSubPage({
      beachSlug: "blacks",
      pageType: "water-temp",
      beachPath: "/ca/san-diego/blacks",
    }) as PageTreeElement;
    const children = getPageChildren(page);
    const crawlIntro = children.find(
      (child) =>
        typeof child.type === "function" &&
        child.type.name === "BeachSubPageCrawlIntro",
    );
    const beachDetail = children.find(
      (child) => child.type === BeachDetailClient,
    );
    const beachDetailProps = beachDetail?.props as {
      heroHeadingLevel?: string;
      heroSummarySlot?: ReactElement;
    } | undefined;

    expect(crawlIntro).toMatchObject({
      props: { copy: expect.objectContaining({ heading: "Blacks Water Temperature" }) },
    });
    if (!crawlIntro) throw new Error("Expected crawl intro");
    render(crawlIntro);
    expect(
      screen.getByRole("heading", { level: 1, name: "Blacks Water Temperature" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /watch the tide window/i }),
    ).toHaveAttribute("href", "/ca/san-diego/blacks/tides");
    expect(beachDetailProps).toMatchObject({ heroHeadingLevel: "h2" });
    expect(beachDetailProps?.heroSummarySlot).toMatchObject({ type: WaterTempSummaryHero });
  });
});
