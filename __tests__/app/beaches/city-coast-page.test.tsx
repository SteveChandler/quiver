/** @jest-environment node */

import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import LocationPage from "@/app/beaches/[country]/[state]/[city]/page";
import { StandardLayout } from "@/app/beaches/[country]/[state]/[city]/standard-layout";
import { EditorialLayout } from "@/app/beaches/[country]/[state]/[city]/editorial-layout";
import { getCoastDetails } from "@/app/beaches/[country]/[state]/[city]/coast-details";
import { getLocationPageData } from "@/actions/beach/beach-location-list-actions";
import { getCityEditorialContent } from "@/actions/city/city-editorial-actions";
import { getCitySurfReport, type CityBeachCondition, type CitySurfReportSummary } from "@/actions/city/city-conditions-actions";
import { getCityCoastConfig } from "@/lib/data/city-coast-pages";
import { getCityEditorialPhoto } from "@/lib/data/server/city-editorial-photo";
import { buildCityTideView } from "@/lib/tides/city-tide-view";
import { mockSanDiegoEditorial } from "@/__tests__/fixtures/city-editorial";

jest.mock("@/components/app-store/content-page-app-handoff-cta", () => ({ ContentPageAppHandoffCta: () => null }));
jest.mock("@/components/city/city-map-view", () => ({ CityMapView: () => null }));
jest.mock("@/app/beaches/[country]/[state]/[city]/location-map-client", () => ({ LocationMapClient: () => null }));
jest.mock("canvas", () => ({}));
jest.mock("next/image", () => ({
  __esModule: true,
  default: ({ src, alt }: { src: string; alt: string }) => {
    // Keep the rendered image semantics without Next's image optimizer.
    return <img src={src} alt={alt} />;
  },
}));
jest.mock("@/lib/data/city-coast-pages", () => {
  const actual = jest.requireActual("@/lib/data/city-coast-pages");
  return { ...actual, getCityCoastConfig: jest.fn(actual.getCityCoastConfig) };
});
jest.mock("@/actions/beach/beach-location-list-actions", () => ({ getLocationPageData: jest.fn() }));
jest.mock("@/actions/beach/beach-location-actions", () => ({
  getTopCitiesInState: jest.fn().mockResolvedValue([
    { name: "Newport Beach", slug: "newport-beach", beachCount: 4 },
    { name: "San Diego", slug: "san-diego", beachCount: 16 },
  ]),
}));
jest.mock("@/actions/city/city-conditions-actions", () => ({ getCitySurfReport: jest.fn() }));
jest.mock("@/actions/city/city-editorial-actions", () => ({ getCityEditorialContent: jest.fn() }));
jest.mock("@/lib/data/server/city-editorial-photo", () => ({ getCityEditorialPhoto: jest.fn() }));
jest.mock("@/lib/utils/best-time-to-surf-utils", () => ({
  getBestTimeToSurfUrl: jest.fn().mockResolvedValue("/best-time-to-surf/huntington-beach"),
}));
jest.mock("@/components/app-store/sticky-install-ask", () => ({ StickyInstallAsk: () => <div data-sticky-ask /> }));
jest.mock("@/components/seo/alert-capture-cta", () => ({
  AlertCaptureCta: ({ beachName }: { beachName: string }) => <button>Alert for {beachName}</button>,
}));
jest.mock("@/app/beaches/[country]/[state]/[city]/city-page-metadata", () => ({ generateMetadata: jest.fn() }));
jest.mock("@/app/beaches/[country]/[state]/[city]/editorial-layout", () => ({
  EditorialLayout: jest.fn(() => <div data-editorial-layout />),
}));
jest.mock("@/app/beaches/[country]/[state]/[city]/standard-layout", () => ({
  StandardLayout: jest.fn(() => <div data-standard-layout />),
}));
jest.mock("@/app/beaches/[country]/[state]/[city]/coast-details", () => ({ getCoastDetails: jest.fn() }));

const city = "Huntington Beach";
const slug = "huntington-beach";
const HREF = "/ca/huntington-beach";
const SLUGS = [
  "bolsa-chica-state-beach-huntington-beach-ca", "hb-cliffs", "goldenwest", "huntington-beach-pier-northside",
  "huntington-beach-pier", "huntington-beach-pier-southside", "huntington-st", "huntington-state-beach",
];
const beaches = [...SLUGS, "extra"].map((slug, i) => ({
  id: String(i), name: slug === "extra" ? "Another break" : slug, slug, city, state: "CA", country: "USA",
  lat: 33.6, lon: -118, skill_level: "intermediate", average_rating: 4.8,
}));
const STAMP = "2026-12-29";
const TIMEZONE = "America/Los_Angeles";
const best: CityBeachCondition = {
  beachId: "1", beachName: "HB Cliffs", beachSlug: "hb-cliffs", citySlug: slug, stateSlug: "ca",
  isClosed: false, waveHeight: "3-4 ft", forecastTimeLabel: "10:00 AM–12:30 PM", isNow: false, isTomorrow: false,
  windDescription: "Light", callLabel: "MEH", whySentence: "Not used",
};
const report: CitySurfReportSummary = {
  bestBeach: best,
  beaches: [best, { ...best, beachId: "2", beachSlug: "goldenwest", waveHeight: "10-15 ft", callLabel: "FAIR" }],
  updatedAt: `${STAMP}T14:00:00Z`,
  bestForecast: {
    timezone: TIMEZONE,
    selectedRowTime: `${STAMP}T18:00:00Z`,
    window: { start: `${STAMP}T18:00:00Z`, end: `${STAMP}T20:30:00Z` },
    orientation: { wind_offshore_deg: 45, wind_offshore_tol_deg: 25, aspect_deg: 225 },
    hourlyForecastDay: "today",
    hourlyForecasts: [15, 18, 21].map((hour) => ({
      forecast_at: `${STAMP}T${hour}:00:00Z`, wave_height: "3.9 ft", wind_speed: "4 mph", wind_direction: "NE",
      swell_1_height: null, swell_1_period: null, swell_1_direction: null,
      swell_2_height: null, swell_2_period: null, swell_2_direction: null,
      wind_wave_height: null, wind_wave_period: null, wind_wave_direction: null,
      tide_height: null, tide_status: null, confidence_score: null,
    })),
  },
};

async function renderCity(citySlug = slug): Promise<Document> {
  const page = await LocationPage({ params: Promise.resolve({ country: "usa", state: "ca", city: citySlug }) });
  return new JSDOM(renderToStaticMarkup(page)).window.document;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getLocationPageData).mockResolvedValue({
    success: true,
    data: {
      location: { city, state: "CA", country: "USA" },
      stats: { totalBeaches: beaches.length, averageRating: 4.8, totalReviews: 1 },
      beaches: [...beaches].reverse(),
    },
  } as Awaited<ReturnType<typeof getLocationPageData>>);
  jest.mocked(getCityEditorialPhoto).mockResolvedValue(null);
  jest.mocked(getCitySurfReport).mockResolvedValue(report);
  jest.mocked(getCityEditorialContent).mockResolvedValue(null);
  jest.mocked(getCoastDetails).mockResolvedValue({ tide: null, water: null, cam: null });
});

it("gates the coast layout on the exact city entry and preserves both legacy paths", async () => {
  expect(getCityCoastConfig("usa", "ca", slug)?.breaks.map(({ slug }) => slug)).toEqual(SLUGS);
  expect(getCityCoastConfig("usa", "ny", slug)).toBeUndefined();
  expect(getCityCoastConfig("mexico", "ca", slug)).toBeUndefined();
  expect((await renderCity("newport-beach")).querySelector("[data-standard-layout]")).not.toBeNull();
  jest.mocked(getCityEditorialContent).mockResolvedValue(mockSanDiegoEditorial);
  expect((await renderCity("newport-beach")).querySelector("[data-editorial-layout]")).not.toBeNull();
  const doc = await renderCity();
  expect(doc.querySelector("[data-standard-layout], [data-editorial-layout]")).toBeNull();
  expect(doc.querySelector("h1")?.textContent).toBe("Huntington Beach surf today");
  expect(doc.querySelector("header small a")?.textContent).toContain("Derek Key, CC BY 2.0");
  expect(doc.querySelector("[data-sticky-ask]")).not.toBeNull();
  expect(getCoastDetails).toHaveBeenCalledTimes(1);
  expect(getCityEditorialPhoto).toHaveBeenCalledTimes(2);
});

it("prints report values and links in source order before client code runs", async () => {
  const doc = await renderCity();
  const shore = doc.querySelector('[aria-labelledby="coast-heading"]')!;
  const desktop = shore.querySelector('[aria-label="Coast from the water, north on the left"]')!;
  const phone = shore.querySelector('[aria-label="Coast from above, north at the top"]')!;
  for (const projection of [desktop, phone]) {
    const links = [...projection.querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual(SLUGS.map((slug) => `${HREF}/${slug}`));
    expect(links[0].getAttribute("aria-label")).toBe("Bolsa Chica, no data");
    expect(links[2].getAttribute("aria-label")).toBe("Goldenwest, 10-15 ft, FAIR");
  }
  expect(shore.querySelector("ul a")?.getAttribute("href")).toBe(`${HREF}/extra`);
  expect(doc.querySelector("canvas")).toBeNull();
  expect(doc.querySelector('[aria-labelledby="coast-best"]')?.textContent).toContain("3-4 ftMEH from 10:00 AM to 12:30 PM");
  expect(doc.querySelector('svg[role="img"] desc')?.textContent).toContain("10 AM, 3.9 ft, 4 mph offshore");
  expect(doc.querySelector("details summary")).not.toBeNull();
  expect(doc.body.textContent).not.toContain("4.8/5");
  expect(doc.body.textContent).not.toContain("Not used");
  expect(doc.body.textContent).not.toContain("Watch the");
  const schemas = [...doc.querySelectorAll('script[type="application/ld+json"]')].map((script) => JSON.parse(script.textContent!));
  expect(schemas.map((schema) => schema["@type"])).toEqual(expect.arrayContaining(["Place", "ItemList", "WebPage", "BreadcrumbList", "FAQPage"]));
});

it("links the same water and tide readings and the city cam when present", async () => {
  jest.mocked(getCoastDetails).mockResolvedValue({
    water: { currentTemp: 68.7, points: [], beachName: "Bolsa Chica" },
    tide: buildCityTideView({
      timeZone: TIMEZONE, renderedAtMs: Date.parse(`${STAMP}T18:00:00Z`), station: null,
      hourly: [], adjustmentFt: 0, extremes: [{ type: "high", ts: `${STAMP}T22:04:00Z`, heightM: 1.37 }],
    }),
    cam: { label: "Watch the pier cam", href: "https://example.com/pier" },
  });
  const doc = await renderCity();
  expect(doc.querySelector('[href="/water-temp/huntington-beach"] b')?.textContent).toBe("69°F");
  expect(doc.querySelector('[href="/tide/huntington-beach"] b')?.textContent).toBe("4.5 ft at 2:04 PM");
  expect(doc.querySelector('[href="/best-time-to-surf/huntington-beach"]')?.textContent).toContain("Best months");
  expect(doc.querySelector('[href="https://example.com/pier"]')?.textContent).toBe("Watch the pier cam");
  expect(doc.querySelectorAll('[href="/ca/newport-beach"]')).toHaveLength(1);
  expect(doc.querySelector('[href="/ca/san-clemente"]')?.textContent).toBe("San Clemente");
  expect(doc.querySelector('details [href="/ca/san-diego"]')?.textContent).toBe("San Diego");
});

it("keeps every break link when there is no report and hides absent facts", async () => {
  jest.mocked(getCitySurfReport).mockResolvedValue(null);
  const doc = await renderCity();
  expect(doc.body.textContent).toContain("Today's surf isn't in yet.");
  expect(doc.querySelector('svg[role="img"]')).toBeNull();
  expect(doc.querySelector('[href="/tide/huntington-beach"], [href="/water-temp/huntington-beach"]')).toBeNull();
  expect([...doc.querySelectorAll('svg a')].map((link) => link.getAttribute("href"))).toEqual(
    [...SLUGS, ...SLUGS].map((slug) => `${HREF}/${slug}`),
  );
});

it.each([
  [{ isNow: true, isTomorrow: false }, "today", "MEH now"],
  [{ isNow: false, isTomorrow: true }, "tomorrow", "MEH tomorrow at 10:00 AM"],
])("uses the right day and no invented end for %o", async (flags, day, label) => {
  jest.mocked(getCitySurfReport).mockResolvedValue({
    ...report, bestBeach: { ...best, ...flags },
    bestForecast: { ...report.bestForecast!, window: { start: null, end: null } },
  });
  const doc = await renderCity();
  expect(doc.querySelector("h1")?.textContent).toBe(`Huntington Beach surf ${day}`);
  expect(doc.querySelector('[aria-labelledby="coast-best"]')?.textContent).toContain(label);
  expect(doc.querySelector('[aria-labelledby="coast-best"]')?.textContent).not.toContain("12:30 PM");
});

it("falls back to the old layout when the entry is removed", async () => {
  jest.mocked(getCityCoastConfig).mockReturnValueOnce(undefined);
  const doc = await renderCity();
  expect(doc.querySelector("[data-standard-layout]")).not.toBeNull();
  expect(doc.querySelector("#coast-heading")).toBeNull();
  expect(getCoastDetails).not.toHaveBeenCalled();
});

it("moves the coast ahead of the report without a hero photo", async () => {
  const config = getCityCoastConfig("usa", "ca", slug)!;
  jest.mocked(getCityCoastConfig).mockReturnValueOnce({ ...config, hero: undefined, waterPhoto: undefined });
  const doc = await renderCity();
  expect(doc.querySelector("img")).toBeNull();
  const sections = [...doc.querySelectorAll("h1, #coast-heading, #coast-best")];
  expect(sections.map((el) => el.textContent)).toEqual([
    "Huntington Beach surf today", "Down the beach, north to south", "HB Cliffs",
  ]);
});

it("keeps the closed coast link and omits the best card and alert when all breaks are closed", async () => {
  jest.mocked(getCitySurfReport).mockResolvedValue({
    bestBeach: null, updatedAt: null, beaches: beaches.map((beach) => ({
      ...best, beachId: beach.id, beachSlug: beach.slug, isClosed: true, waveHeight: null, callLabel: null,
    })),
  });
  const doc = await renderCity();
  expect(doc.querySelector('[aria-label="HB Cliffs, closed"]')?.getAttribute("href")).toBe("/ca/huntington-beach/hb-cliffs");
  expect(doc.querySelector("#coast-best")).toBeNull();
  expect(doc.body.textContent).toContain("Every break here is closed for water quality.");
  expect(doc.body.textContent).not.toMatch(/Alert for|isn.t in yet/);
});

it("does not call every break closed when only one is and the open breaks have no forecast", async () => {
  jest.mocked(getCitySurfReport).mockResolvedValue({
    bestBeach: null, updatedAt: null, beaches: [{ ...best, isClosed: true, waveHeight: null, callLabel: null }],
  });
  const doc = await renderCity();
  expect(doc.body.textContent).toContain("Today's surf isn't in yet.");
  expect(doc.body.textContent).not.toContain("Every break here");
});

it.each(["standard", "editorial"])("renders the closed report in the %s layout without a best card or alert", async (layout) => {
  const component = layout === "standard" ? StandardLayout : EditorialLayout;
  if (layout === "standard") {
    const actual = jest.requireActual<typeof import("@/app/beaches/[country]/[state]/[city]/standard-layout")>(
      "@/app/beaches/[country]/[state]/[city]/standard-layout",
    );
    jest.mocked(StandardLayout).mockImplementationOnce(actual.StandardLayout);
  } else {
    const actual = jest.requireActual<typeof import("@/app/beaches/[country]/[state]/[city]/editorial-layout")>(
      "@/app/beaches/[country]/[state]/[city]/editorial-layout",
    );
    jest.mocked(EditorialLayout).mockImplementationOnce(actual.EditorialLayout);
    jest.mocked(getCityEditorialContent).mockResolvedValue(mockSanDiegoEditorial);
  }
  jest.mocked(getCitySurfReport).mockResolvedValue({
    bestBeach: null, updatedAt: null, beaches: [{ ...best, isClosed: true, waveHeight: null, callLabel: null }],
  });

  const doc = await renderCity("newport-beach");
  const row = doc.querySelector('table tbody tr');
  expect(component).toHaveBeenCalledTimes(1);
  expect(row?.querySelector("a")?.getAttribute("href")).toBe("/ca/huntington-beach/hb-cliffs");
  expect(row?.textContent).toBe("HB Cliffsclosed");
  const cards = [...doc.querySelectorAll('[data-testid="beach-card"]')];
  const lastCard = cards.at(-1);
  expect(lastCard?.getAttribute("data-beach-slug")).toBe(layout === "standard" ? "hb-cliffs" : undefined);
  expect(lastCard?.textContent?.includes("closed")).toBe(layout === "standard" ? true : undefined);
  expect(doc.querySelector("[data-testid=city-hub-best-call]")).toBeNull();
  expect(doc.body.textContent).not.toContain("Alert for");
});
