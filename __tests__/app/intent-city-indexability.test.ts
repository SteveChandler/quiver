/**
 * @jest-environment node
 */

jest.mock("@/actions/city/city-metadata-actions", () => ({
  findCityBySlug: jest.fn(),
  findCitiesMatchingPattern: jest.fn(),
  getCityMetadata: jest.fn(),
  getCityBeachEditorialData: jest.fn(),
  getCityExcludeIntents: jest.fn(),
}));

jest.mock("@/actions/forecast/intent-forecast-actions", () => ({
  getCityTideData: jest.fn().mockResolvedValue(null),
  getCityTideDataExpanded: jest.fn().mockResolvedValue(null),
  getCityIntentDataAvailability: jest.fn().mockResolvedValue("available"),
  getCityWaterTempHistory: jest.fn(),
  getIntentForecastSummary: jest.fn().mockResolvedValue(null),
  getCityWaterTempExpanded: jest.fn().mockResolvedValue(null),
  getCitySunTimesData: jest.fn().mockResolvedValue(null),
}));

jest.mock("@/actions/city/city-editorial-actions", () => ({
  getCityEditorialContent: jest.fn(),
}));

jest.mock("@/actions/beach/beach-query-actions", () => ({
  getBeachesByIntentAndCity: jest.fn(),
}));

jest.mock("@/actions/beginner/beginner-actions", () => ({
  getBeginnerConditionsData: jest.fn(),
  getBeginnerBeachesWithEditorial: jest.fn().mockResolvedValue([]),
  getBeginnerCityEditorial: jest.fn(),
}));

jest.mock("@/lib/utils/best-time-to-surf-utils", () => ({
  getBestTimeToSurfUrl: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("@/lib/seo/gsc-performance-protection", () => ({
  ...jest.requireActual("@/lib/seo/gsc-performance-protection"),
  isGscPerformanceProtected: jest.fn(
    jest.requireActual("@/lib/seo/gsc-performance-protection").isGscPerformanceProtected,
  ),
}));

import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import IntentPage, { generateMetadata } from "@/app/[intent]/[city]/page";
import {
  findCityBySlug,
  getCityBeachEditorialData,
  getCityExcludeIntents,
} from "@/actions/city/city-metadata-actions";
import { getBeachesByIntentAndCity } from "@/actions/beach/beach-query-actions";
import {
  getCityIntentDataAvailability,
  getCityTideDataExpanded,
  getCityWaterTempExpanded,
  getCityWaterTempHistory,
} from "@/actions/forecast/intent-forecast-actions";
import { getCityEditorialContent } from "@/actions/city/city-editorial-actions";
import { getBeginnerBeachesWithEditorial } from "@/actions/beginner/beginner-actions";
import { isGscPerformanceProtected } from "@/lib/seo/gsc-performance-protection";
import { WaterTempOverviewSection } from "@/components/intent/water-temp-overview-section";
import { WaterTempPageContent } from "@/components/intent/water-temp-page-content";
import { WaterTempDatasetSchema } from "@/components/seo/water-temp-dataset-schema";
import { WebPageSchema } from "@/components/seo/web-page-schema";
import { BeachEditorialSection } from "@/components/intent/beach-editorial-section";
import { ItemListSchema } from "@/components/seo/item-list-schema";
import { ZeroState } from "@/components/ui/zero-state";

type OverviewElement = ReactElement<ComponentProps<typeof WaterTempOverviewSection>>;

function findOverview(node: ReactNode): OverviewElement | undefined {
  if (Array.isArray(node)) {
    return node.map(findOverview).find((child) => child !== undefined);
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
  if (node.type === WaterTempOverviewSection) return node as OverviewElement;
  return findOverview(node.props.children);
}

/** The page's empty state is a local component, so call it to reach the ZeroState it renders. */
function renderIntentEmptyState(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(renderIntentEmptyState);
  if (!isValidElement<{ children?: ReactNode }>(node)) return null;
  if (typeof node.type === "function" && node.type.name === "IntentEmptyState") {
    return (node.type as (props: unknown) => ReactNode)(node.props);
  }
  return renderIntentEmptyState(node.props.children);
}

const playaParams = { intent: "water-temp", city: "playa-del-rey" };
const noReadingLine = "No water reading near Playa Del Rey right now. Check back for the next update.";

describe("city intent indexability", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(isGscPerformanceProtected).mockImplementation(
      jest.requireActual("@/lib/seo/gsc-performance-protection").isGscPerformanceProtected,
    );
    (findCityBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: {
        cityName: "Corolla",
        state: "NC",
        stateName: "North Carolina",
        totalBeaches: 3,
        beginnerCount: 1,
        intermediateCount: 2,
        advancedCount: 0,
        beaches: [],
        centerLat: 36.38,
        centerLon: -75.83,
      },
    });
    (getCityExcludeIntents as jest.Mock).mockResolvedValue([]);
    (getCityBeachEditorialData as jest.Mock).mockResolvedValue([]);
    (getBeachesByIntentAndCity as jest.Mock).mockResolvedValue({
      success: true,
      data: [{ id: "dockweiler", name: "Dockweiler", slug: "dockweiler", city: "Playa Del Rey", state: "CA", country: "USA", lat: 33.94, lon: -118.44 }],
    });
    (getCityIntentDataAvailability as jest.Mock).mockResolvedValue("available");
    (getCityWaterTempExpanded as jest.Mock).mockResolvedValue(null);
    (getCityTideDataExpanded as jest.Mock).mockResolvedValue(null);
    (getCityWaterTempHistory as jest.Mock).mockResolvedValue({ currentTemp: 76, points: [{ date: "2026-10-11", tempF: 76 }], beachName: "Dockweiler" });
    (getCityEditorialContent as jest.Mock).mockResolvedValue(null);
  });

  it("does not promise live, hourly conditions on a state intent page", async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "longboard", city: "ca" }),
    });

    expect(String(metadata.description)).toContain("Conditions, crowd data & surf windows.");
    expect(String(metadata.description)).not.toMatch(/live conditions|updated hourly/i);
  });

  it("indexes /water-temp/{city} with a live reading and no editorial row", async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "water-temp", city: "corolla" }),
    });

    expect(metadata.robots).toMatchObject({ index: true, follow: true });
  });

  it.each([
    ["koloa", "Koloa", "HI", "koloa-hi"],
    ["newport", "Newport", "OR", "newport-or"],
    ["santa-cruz", "Santa Cruz", "CA", "santa-cruz"],
    ["koloa-hi", "Koloa", "HI", "koloa-hi"],
  ])("canonicals /water-temp/%s to the resolved city slug", async (citySlug, cityName, state, canonicalSlug) => {
    (findCityBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: { cityName, state, stateName: state, totalBeaches: 3, beginnerCount: 1, intermediateCount: 2, advancedCount: 0, beaches: [], centerLat: 21.9, centerLon: -159.5 },
    });

    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "water-temp", city: citySlug }),
    });

    expect(new URL(String(metadata.alternates?.canonical)).pathname).toBe(`/water-temp/${canonicalSlug}`);
  });

  it("uses the resolved Koloa slug in water-temp schema and page links", async () => {
    (findCityBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: { cityName: "Koloa", state: "HI", stateName: "Hawaii", totalBeaches: 3, beginnerCount: 1, intermediateCount: 2, advancedCount: 0, beaches: [], centerLat: 21.9, centerLon: -159.5 },
    });
    (getCityWaterTempExpanded as jest.Mock).mockResolvedValue({
      currentTemp: 76,
      wetsuitRecommendation: { thickness: "2mm" },
    });

    const page = await IntentPage({ params: Promise.resolve({ intent: "water-temp", city: "koloa" }) });
    const children = (page as ReactElement<{ children: ReactNode }>).props.children;
    const elements = (Array.isArray(children) ? children : [children]).filter(isValidElement);
    const webPageSchema = elements.find((element) => element.type === WebPageSchema) as ReactElement<ComponentProps<typeof WebPageSchema>> | undefined;
    const datasetSchema = elements.find((element) => element.type === WaterTempDatasetSchema) as ReactElement<ComponentProps<typeof WaterTempDatasetSchema>> | undefined;
    const pageContent = elements.find((element) => element.type === WaterTempPageContent) as ReactElement<ComponentProps<typeof WaterTempPageContent>> | undefined;

    expect(webPageSchema?.props.url).toMatch(/\/water-temp\/koloa-hi$/);
    expect(datasetSchema?.props.url).toMatch(/\/water-temp\/koloa-hi$/);
    expect(pageContent?.props.citySlug).toBe("koloa-hi");
  });

  it("keeps the GSC-protected Huntington Beach city route indexable and self-canonical", async () => {
    const citySlug = "huntington-beach";
    expect(isGscPerformanceProtected(`/water-temp/${citySlug}`)).toBe(true);

    (findCityBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: {
        cityName: "Huntington Beach",
        state: "CA",
        stateName: "California",
        totalBeaches: 3,
        beginnerCount: 1,
        intermediateCount: 2,
        advancedCount: 0,
        beaches: [],
        centerLat: 36.38,
        centerLon: -75.83,
      },
    });

    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "water-temp", city: citySlug }),
    });

    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(metadata.alternates?.canonical).toContain(`/water-temp/${citySlug}`);
    expect(metadata.title).toBe("Huntington Beach Water Temperature Today: 76°F");
    expect(String(metadata.description)).toContain(
      "Huntington Beach water temperature today is 76°F",
    );
    expect(String(metadata.description)).toContain("Wetsuit guide");
    expect(String(metadata.title).length).toBeLessThanOrEqual(60);
    expect(String(metadata.description).length).toBeLessThanOrEqual(160);
  });

  const corollaTide = {
    tidePoints: [],
    currentStatus: "Rising",
    currentHeight: "2.1 ft",
    nextTideType: "High",
    nextTideTime: "7:59 AM",
    nextTideHeight: "4.1 ft",
    beachName: "Corolla Beach",
    tideStation: null,
    sevenDayExtrema: [],
    hourlyPoints: [],
    beachTidePreferences: [],
    view: { timeZone: "America/New_York", renderedAtMs: 0, station: null, adjustmentFt: 0, extremes: [], curve: [], days: [] },
  };

  async function tideTitles(): Promise<{ title: unknown; ogTitle: unknown; twitterTitle: unknown; description: string; webPageName: unknown }> {
    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "tide", city: "corolla" }),
    });
    const page = await IntentPage({ params: Promise.resolve({ intent: "tide", city: "corolla" }) });
    const children = (page as ReactElement<{ children: ReactNode }>).props.children;
    const elements = (Array.isArray(children) ? children : [children]).filter(isValidElement);
    const webPageSchema = elements.find((element) => element.type === WebPageSchema) as ReactElement<ComponentProps<typeof WebPageSchema>> | undefined;
    return {
      title: metadata.title,
      ogTitle: metadata.openGraph?.title,
      twitterTitle: metadata.twitter?.title,
      description: String(metadata.description),
      webPageName: webPageSchema?.props.name,
    };
  }

  it("gives /tide/{city} one stable title in <title>, og, twitter and the WebPage JSON-LD", async () => {
    (getCityTideDataExpanded as jest.Mock).mockResolvedValue(corollaTide);

    const titles = await tideTitles();

    expect(titles.title).toBe("Corolla Tide Chart Today: High & Low Tide Times");
    expect(titles.ogTitle).toBe(titles.title);
    expect(titles.twitterTitle).toBe(titles.title);
    expect(titles.webPageName).toBe(titles.title);
    expect(titles.description).not.toContain("7:59 AM");
  });

  it("keeps the no-data /tide/{city} title when the page has no tide series to draw", async () => {
    (getCityTideDataExpanded as jest.Mock).mockResolvedValue({ ...corollaTide, view: null });

    const titles = await tideTitles();

    expect(titles.title).toBe("Corolla Tide Charts Today | 3 Surf Spots");
    expect(titles.webPageName).toBe(titles.title);
    expect(titles.description).not.toContain("next 7 days");
  });

  it("keeps the state-qualified Ocean City longboard route indexable", async () => {
    (findCityBySlug as jest.Mock).mockResolvedValue({
      success: true,
      data: {
        cityName: "Ocean City",
        state: "NJ",
        stateName: "New Jersey",
        totalBeaches: 3,
        beginnerCount: 1,
        intermediateCount: 2,
        advancedCount: 0,
        beaches: [],
        centerLat: 39.28,
        centerLon: -74.57,
      },
    });

    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "longboard", city: "ocean-city-nj" }),
    });

    expect(metadata.robots).toMatchObject({ index: true, follow: true });
    expect(metadata.alternates?.canonical).toContain(
      "/longboard/ocean-city-nj",
    );
  });

  it("titles /beginner/{city} from the beaches the page lists", async () => {
    (getBeginnerBeachesWithEditorial as jest.Mock).mockResolvedValueOnce([{ name: "Corolla Beach Access 4" }]);

    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "beginner", city: "corolla" }),
    });

    expect(String(metadata.title)).toContain("Beginner Surf in Corolla: Corolla Beach Access 4");
    expect(String(metadata.description)).toMatch(/^1 beginner-friendly surf spot in Corolla/);
  });

  describe("/longboard/{city} counts the beaches the page lists", () => {
    const santaCruz = {
      cityName: "Santa Cruz",
      state: "CA",
      stateName: "California",
      totalBeaches: 7,
      beginnerCount: 0,
      intermediateCount: 6,
      advancedCount: 1,
      beaches: [
        { name: "38th Avenue", slug: "38th-avenue", skillLevel: "lower-intermediate" },
        { name: "Cowell Beach", slug: "cowell-beach", skillLevel: null },
        { name: "Steamer Lane", slug: "steamer-lane", skillLevel: "advanced" },
      ],
      centerLat: 36.96,
      centerLon: -122.02,
    };
    const listed = (...names: string[]) => ({
      success: true,
      data: names.map((name) => ({ id: name, name, slug: name.toLowerCase().replace(/ /g, "-"), city: "Santa Cruz", state: "CA", country: "USA", lat: 36.96, lon: -122.02, skill_level: "longboard" })),
    });
    const params = () => Promise.resolve({ intent: "longboard", city: "santa-cruz" });

    beforeEach(() => {
      (findCityBySlug as jest.Mock).mockResolvedValue({ success: true, data: santaCruz });
    });

    function findProps<P>(node: ReactNode, type: unknown): P | undefined {
      if (Array.isArray(node)) {
        return node.map((child) => findProps<P>(child, type)).find((props) => props !== undefined);
      }
      if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
      if (node.type === type) return node.props as P;
      return findProps<P>(node.props.children, type);
    }

    it("promises no spot count when the list is empty", async () => {
      (getBeachesByIntentAndCity as jest.Mock).mockResolvedValue(listed());

      const metadata = await generateMetadata({ params: params() });
      const emptyState = findProps<{ title: string }>(
        renderIntentEmptyState(await IntentPage({ params: params() })),
        ZeroState,
      );

      expect(emptyState?.title).toMatch(/^No longboard.* spots found in Santa Cruz$/);
      expect(metadata.title).toBe("Longboard Surf in Santa Cruz");
      expect(metadata.openGraph?.title).toBe(metadata.title);
      expect(String(metadata.description)).toMatch(/^No longboard-friendly spots listed in Santa Cruz, California yet\./);
      expect(String(metadata.description)).not.toContain("Steamer Lane");
      expect(metadata.robots).toMatchObject({ index: false, follow: true });
    });

    it("counts and names only the listed beaches, in the head and the body", async () => {
      (getBeachesByIntentAndCity as jest.Mock).mockResolvedValue(listed("Cowell Beach", "Capitola Jetty"));

      const metadata = await generateMetadata({ params: params() });
      const page = await IntentPage({ params: params() });
      const schema = findProps<ComponentProps<typeof WebPageSchema>>(page, WebPageSchema);
      const items = findProps<ComponentProps<typeof ItemListSchema>>(page, ItemListSchema)?.items;

      expect(items).toHaveLength(2);
      expect(String(metadata.title)).toMatch(/^2 Longboard Waves in Santa Cruz/);
      expect(String(metadata.description)).toMatch(/^2 longboard-friendly spots in Santa Cruz, California .* at Cowell Beach, Capitola Jetty\./);
      expect(schema?.name).toBe(metadata.title);
      expect(schema?.description).toBe(metadata.description);
    });

    it("limits the longboard-friendly breaks section to the listed beaches", async () => {
      (getBeachesByIntentAndCity as jest.Mock).mockResolvedValue(listed("Cowell Beach"));
      (getCityBeachEditorialData as jest.Mock).mockResolvedValue([
        { id: "Cowell Beach", name: "Cowell Beach", slug: "cowell-beach" },
        { id: "Steamer Lane", name: "Steamer Lane", slug: "steamer-lane" },
      ]);

      const page = await IntentPage({ params: params() });
      const section = findProps<ComponentProps<typeof BeachEditorialSection>>(page, BeachEditorialSection);

      expect(section?.beaches.map((beach) => beach.name)).toEqual(["Cowell Beach"]);
    });

    it("names the beach when only one is listed", async () => {
      (getBeachesByIntentAndCity as jest.Mock).mockResolvedValue(listed("Cowell Beach"));

      const metadata = await generateMetadata({ params: params() });

      expect(metadata.title).toBe("Longboard Surf in Santa Cruz: Cowell Beach");
      expect(String(metadata.description)).toMatch(/^1 longboard-friendly spot in Santa Cruz/);
    });

    it("fails the head like the body when the beach lookup fails", async () => {
      (getBeachesByIntentAndCity as jest.Mock).mockResolvedValue({ success: false, error: "timeout" });

      await expect(generateMetadata({ params: params() })).rejects.toThrow("Beach lookup failed");
      await expect(IntentPage({ params: params() })).rejects.toThrow("Beach lookup failed");
    });
  });

  it("keeps /beginner/{city} noindexed without an approved editorial row", async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "beginner", city: "corolla" }),
    });

    expect(metadata.robots).toMatchObject({ index: false, follow: true });
  });

  it("noindexes /water-temp/{city} when no reading resolves", async () => {
    (getCityWaterTempHistory as jest.Mock).mockResolvedValue(null);
    (getCityIntentDataAvailability as jest.Mock).mockResolvedValue("missing");

    const metadata = await generateMetadata({
      params: Promise.resolve({ intent: "water-temp", city: "ma" }),
    });

    expect(metadata.robots).toMatchObject({ index: false, follow: true });
  });

  describe("/water-temp/playa-del-rey", () => {
    beforeEach(() => {
      (findCityBySlug as jest.Mock).mockResolvedValue({
        success: true,
        data: { cityName: "Playa Del Rey", state: "CA", stateName: "California", totalBeaches: 1, beginnerCount: 1, intermediateCount: 0, advancedCount: 0, beaches: [], centerLat: 33.94, centerLon: -118.44 },
      });
    });

    it("keeps snapshot protection ahead of missing-reading noindex and renders the honest state", async () => {
      expect(isGscPerformanceProtected("/water-temp/playa-del-rey")).toBe(true);
      (getCityWaterTempHistory as jest.Mock).mockResolvedValue(null);
      (getCityIntentDataAvailability as jest.Mock).mockResolvedValue("missing");

      const metadata = await generateMetadata({ params: Promise.resolve(playaParams) });
      const overview = findOverview(await IntentPage({ params: Promise.resolve(playaParams) }));

      expect(metadata.robots).toMatchObject({ index: true, follow: true });
      expect(metadata.alternates?.canonical).toContain("/water-temp/playa-del-rey");
      if (!overview) throw new Error("Expected water temperature overview");
      expect(renderToStaticMarkup(overview)).toContain(noReadingLine);
    });

    it("retains missing-reading noindex and body output without protection", async () => {
      jest.mocked(isGscPerformanceProtected).mockReturnValue(false);
      (getCityWaterTempHistory as jest.Mock).mockResolvedValue(null);
      (getCityIntentDataAvailability as jest.Mock).mockResolvedValue("missing");

      const metadata = await generateMetadata({ params: Promise.resolve(playaParams) });
      const overview = findOverview(await IntentPage({ params: Promise.resolve(playaParams) }));

      expect(metadata.robots).toMatchObject({ index: false, follow: true });
      if (!overview) throw new Error("Expected water temperature overview");
      expect(renderToStaticMarkup(overview)).toContain(noReadingLine);
    });

    it("keeps explicit editorial rejection ahead of protection when the reading is missing", async () => {
      (getCityWaterTempHistory as jest.Mock).mockResolvedValue(null);
      (getCityIntentDataAvailability as jest.Mock).mockResolvedValue("missing");
      (getCityEditorialContent as jest.Mock).mockResolvedValue({ seo_indexable: false, editorial_reviewed_at: "2026-10-11T00:00:00Z" });

      const metadata = await generateMetadata({ params: Promise.resolve(playaParams) });

      expect(metadata.robots).toMatchObject({ index: false, follow: true });
    });

    it("renders the no-reading overview when the beach query is empty", async () => {
      (getCityWaterTempHistory as jest.Mock).mockResolvedValue(null);
      (getBeachesByIntentAndCity as jest.Mock).mockResolvedValue({ success: true, data: [] });

      const overview = findOverview(await IntentPage({ params: Promise.resolve(playaParams) }));

      if (!overview) throw new Error("Expected water temperature overview");
      expect(renderToStaticMarkup(overview)).toContain(noReadingLine);
    });

    it("leaves protected metadata and overview output unchanged with a reading", async () => {
      const protectedMetadata = await generateMetadata({ params: Promise.resolve(playaParams) });
      const protectedOverview = findOverview(await IntentPage({ params: Promise.resolve(playaParams) }));
      jest.mocked(isGscPerformanceProtected).mockReturnValue(false);
      const baselineMetadata = await generateMetadata({ params: Promise.resolve(playaParams) });
      const baselineOverview = findOverview(await IntentPage({ params: Promise.resolve(playaParams) }));

      expect(protectedMetadata).toEqual(baselineMetadata);
      expect(protectedMetadata.robots).toMatchObject({ index: true, follow: true });
      expect(protectedMetadata.title).toBe("Playa Del Rey Water Temperature Today: 76°F");
      if (!protectedOverview || !baselineOverview) throw new Error("Expected water temperature overview");
      const markup = renderToStaticMarkup(protectedOverview);
      expect(markup).toBe(renderToStaticMarkup(baselineOverview));
      expect(markup).toContain("Source not on record");
      expect(markup).not.toContain(noReadingLine);
    });
  });
});
