/** @jest-environment node */

import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import LocationPage from "@/app/beaches/[country]/[state]/[city]/page";
import { StandardLayout } from "@/app/beaches/[country]/[state]/[city]/standard-layout";
import { EditorialLayout } from "@/app/beaches/[country]/[state]/[city]/editorial-layout";
import { CityMapView } from "@/components/city/city-map-view";
import { getCoastDetails } from "@/app/beaches/[country]/[state]/[city]/coast-details";
import { getLocationPageData } from "@/actions/beach/beach-location-list-actions";
import { getCityEditorialContent } from "@/actions/city/city-editorial-actions";
import { getCitySurfReport, type CityBeachCondition, type CitySurfReportSummary } from "@/actions/city/city-conditions-actions";
import { CoastGraphic } from "@/components/city/coast/coast-graphic";
import { getCityCoastConfig } from "@/lib/data/city-coast-pages";
import { getCityEditorialPhoto } from "@/lib/data/server/city-editorial-photo";
import { buildCityTideView } from "@/lib/tides/city-tide-view";
import { getBestTimeToSurfUrl } from "@/lib/utils/best-time-to-surf-utils";
import { mockSanDiegoEditorial } from "@/__tests__/fixtures/city-editorial";

jest.mock("@/components/app-store/content-page-app-handoff-cta", () => ({ ContentPageAppHandoffCta: () => null }));
jest.mock("@/components/city/city-map-view", () => ({ CityMapView: jest.fn(() => null) }));
jest.mock("@/app/beaches/[country]/[state]/[city]/location-map-client", () => ({ LocationMapClient: () => null }));
jest.mock("@/components/city/coast/coast-graphic", () => {
  const actual = jest.requireActual("@/components/city/coast/coast-graphic");
  return { CoastGraphic: jest.fn(actual.CoastGraphic) };
});
// The accordion keeps closed answers out of the server markup.
jest.mock("@/components/seo/faq-section", () => ({
  FAQSection: ({ items }: { items: { answer: string }[] }) => <div data-faq>{items.map(({ answer }) => answer).join(" ")}</div>,
}));
jest.mock("canvas", () => ({}));
jest.mock("next/image", () => ({
  __esModule: true,
  default: ({ src, alt, className }: { src: string; alt: string; className?: string }) => {
    // Keep the rendered image semantics without Next's image optimizer.
    return <img src={src} alt={alt} className={className} />;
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
  expect(getCityCoastConfig("usa", "ca", slug)?.breaks?.map(({ slug }) => slug)).toEqual(SLUGS);
  expect(getCityCoastConfig("usa", "ny", slug)).toBeUndefined();
  expect(getCityCoastConfig("mexico", "ca", slug)).toBeUndefined();
  expect((await renderCity("newport-beach")).querySelector("[data-standard-layout]")).not.toBeNull();
  jest.mocked(getCityEditorialContent).mockResolvedValue(mockSanDiegoEditorial);
  expect((await renderCity("newport-beach")).querySelector("[data-editorial-layout]")).not.toBeNull();
  const doc = await renderCity();
  expect(doc.querySelector("[data-standard-layout], [data-editorial-layout]")).toBeNull();
  expect(doc.querySelector("h1")?.textContent).toBe("Huntington Beach surf today");
  expect(doc.querySelector("header img")?.classList.contains("colorHero")).toBe(false);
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

it.each([
  ["only the closed beach is left out", ["3"], ["goldenwest", "hb-cliffs"]],
  ["every beginner beach is closed", ["1", "2", "3"], []],
])("keeps closed beaches out of the editorial guides, spot link and answers when %s", async (_case, closed, open) => {
  const actual = jest.requireActual<typeof import("@/app/beaches/[country]/[state]/[city]/editorial-layout")>(
    "@/app/beaches/[country]/[state]/[city]/editorial-layout",
  );
  jest.mocked(EditorialLayout).mockImplementationOnce(actual.EditorialLayout);
  jest.mocked(getCityEditorialContent).mockResolvedValue(mockSanDiegoEditorial);
  // Beach 3 ranks first, so every list would lead with it.
  const ranked = ["3", "2", "1"].map((id) => ({ ...beaches[Number(id)], skill_level: "beginner", crowd_level: "light" }));
  jest.mocked(getLocationPageData).mockResolvedValue({
    success: true,
    data: {
      location: { city, state: "CA", country: "USA" },
      stats: { totalBeaches: ranked.length, averageRating: 4.8, totalReviews: 1 },
      beaches: ranked,
    },
  } as Awaited<ReturnType<typeof getLocationPageData>>);
  jest.mocked(getCitySurfReport).mockResolvedValue({
    ...report,
    bestBeach: closed.includes("1") ? null : best,
    beaches: ranked.map(({ id, slug }) => ({
      ...best, beachId: id, beachSlug: slug, beachName: slug, isClosed: closed.includes(id),
    })),
  });

  const doc = await renderCity("newport-beach");
  const guides = [...doc.querySelectorAll("section")].find((el) => el.querySelector("h2")?.textContent === "Guides by Intent")!;
  const lists = [...guides.querySelectorAll("ul")].map((ul) => [...ul.querySelectorAll("a")].map((a) => a.textContent));
  expect(guides.querySelectorAll("h3")).toHaveLength(4);
  expect(lists).toEqual(open.length > 0 ? [open, open, open, open] : []);

  const answers = doc.querySelector("[data-faq]")!.textContent;
  expect(answers).toContain("3 beginner-friendly spots");
  for (const id of closed) expect(answers).not.toContain(beaches[Number(id)].slug);
  for (const slug of open) expect(answers).toContain(slug);

  const map = jest.mocked(CityMapView).mock.calls[0][0];
  expect(map.closedBeachIds).toEqual(closed.length === 1 ? closed : ["3", "2", "1"]);
  expect(map.spots.map(({ id }) => id)).toEqual(closed.length === 1 ? ["2", "1", "3"] : ["3", "2", "1"]);
});

it("does not name a closed top-ranked beach in the coast answers or the standard summary", async () => {
  jest.mocked(getCitySurfReport).mockResolvedValue({
    ...report, beaches: [...report.beaches, { ...best, beachId: "8", beachSlug: "extra", isClosed: true }],
  });
  const answers = [...(await renderCity()).querySelectorAll("details")].map((el) => el.textContent).join(" ");
  expect(answers).toContain("The top-ranked open surf spots in Huntington Beach are: 1. huntington-state-beach");
  expect(answers).not.toContain("Another break");

  const actual = jest.requireActual<typeof import("@/app/beaches/[country]/[state]/[city]/standard-layout")>(
    "@/app/beaches/[country]/[state]/[city]/standard-layout",
  );
  jest.mocked(StandardLayout).mockImplementationOnce(actual.StandardLayout);
  expect((await renderCity("newport-beach")).body.textContent).toContain("The top-rated open spot is huntington-state-beach");
});

it.each([
  ["today", false, { goldenwest: "tomorrow", "hb-cliffs": null }],
  ["tomorrow", true, { goldenwest: "today", "hb-cliffs": "tomorrow" }],
])("names the day of each coast height that a %s page would not make clear", async (_day, isTomorrow, days) => {
  jest.mocked(getCitySurfReport).mockResolvedValue({
    ...report, bestBeach: { ...best, isTomorrow },
    beaches: [{ ...best, isTomorrow }, { ...report.beaches[1], isTomorrow: !isTomorrow }],
  });
  const doc = await renderCity();
  for (const projection of doc.querySelectorAll('[aria-labelledby="coast-heading"] svg[role="group"]')) {
    for (const [slug, day] of Object.entries(days)) {
      const link = projection.querySelector(`a[href="${HREF}/${slug}"]`)!;
      expect(link.textContent?.match(/today|tomorrow/)?.[0] ?? null).toBe(day);
      expect(link.getAttribute("aria-label")?.match(/today|tomorrow/)?.[0] ?? null).toBe(day);
    }
    expect(projection.querySelector(`a[href="${HREF}/hb-cliffs"]`)?.textContent).toContain("3-4 ft");
  }
});


// Slugs and cities from the approved metro data, independent of the page configuration.
const SAN_DIEGO_BEACHES = [
  ["north-torrey-pines", "North Torrey Pines", "San Diego"],
  ["torrey-pines-state-beach", "Torrey Pines State Beach", "San Diego"],
  ["blacks", "Blacks Beach", "San Diego"],
  ["north-scripps", "North Scripps", "La Jolla"],
  ["scripps", "Scripps", "La Jolla"],
  ["la-jolla-shores", "La Jolla Shores", "La Jolla"],
  ["marine-street-beach", "Marine Street Beach", "San Diego"],
  ["little-point", "Little Point", "La Jolla"],
  ["windansea", "Windansea", "La Jolla"],
  ["horseshoe", "Horseshoe", "La Jolla"],
  ["big-rock-la-jolla-ca", "Big Rock", "La Jolla"],
  ["birdrock", "Birdrock", "La Jolla"],
  ["pb-point", "PB Point", "San Diego"],
  ["tourmaline-surf-park", "Tourmaline Surf Park", "San Diego"],
  ["tourmaline", "Tourmaline Beach", "San Diego"],
  ["law-street", "Law Street", "San Diego"],
  ["diamond-street", "Diamond Street", "San Diego"],
  ["pacific-beach", "Pacific Beach", "San Diego"],
  ["crystal-pier", "Crystal Pier", "San Diego"],
  ["mission-beach", "Mission Beach", "San Diego"],
  ["mission-beach-central", "Mission Beach (Central)", "San Diego"],
  ["big-jetty", "Big Jetty", "San Diego"],
  ["ocean-beach", "Ocean Beach", "San Diego"],
  ["ocean-beach-pier", "Ocean Beach Pier", "San Diego"],
  ["osprey-point", "Osprey Point", "San Diego"],
  ["sunset-cliffs-luscombs-san-diego-ca", "Sunset Cliffs – Luscombs", "San Diego"],
  ["sunset-cliffs-garbage-san-diego-ca", "Sunset Cliffs – Garbage", "San Diego"],
  ["sunset-cliffs-garbage", "Sunset Cliffs North (Garbage)", "San Diego"],
  ["new-break-nubes", "New Break (Nubes)", "San Diego"],
  ["hotel-del-coronado", "Hotel Del Coronado", "San Diego"],
  ["coronado-north-jetty", "Coronado North Jetty", "San Diego"],
  ["silver-strand-state-beach", "Silver Strand State Beach", "San Diego"],
  ["tijuana-sloughs", "Tijuana Sloughs", "San Diego"],
].map(([slug, name, city], index) => ({
  id: `sd-${index}`, slug, name, city, state: "CA", country: "USA",
  lat: 32.8, lon: -117.25, skill_level: "intermediate",
}));

function serveSanDiego(extra = false): void {
  const sdBeaches = extra ? [...SAN_DIEGO_BEACHES, {
    ...SAN_DIEGO_BEACHES[0], slug: "extra", id: "extra", name: "Another break",
  }] : SAN_DIEGO_BEACHES;
  jest.mocked(getLocationPageData).mockResolvedValue({
    success: true,
    data: {
      location: { city: "San Diego", state: "CA", country: "USA" },
      stats: { totalBeaches: sdBeaches.length, averageRating: 0, totalReviews: 0 },
      beaches: sdBeaches,
    },
  } as Awaited<ReturnType<typeof getLocationPageData>>);
}

function sanDiegoCondition(slug: string, facts: Partial<CityBeachCondition> = {}): CityBeachCondition {
  const beach = SAN_DIEGO_BEACHES.find((item) => item.slug === slug)!;
  return {
    ...best, beachId: beach.id, beachSlug: beach.slug, beachName: beach.name, citySlug: beach.city,
    ...facts,
  };
}

it("configures every metro break once, in the eight approved groups", () => {
  const config = getCityCoastConfig("usa", "ca", "san-diego");
  expect(config?.areas?.map(({ name, breaks }) => [name, breaks.length])).toEqual([
    ["Torrey Pines", 3], ["Scripps", 3], ["La Jolla", 6], ["Pacific Beach", 7],
    ["Mission Beach", 3], ["Ocean Beach", 2], ["Sunset Cliffs", 5], ["Coronado", 4],
  ]);
  expect(config?.areas?.flatMap(({ breaks }) => breaks.map(({ slug }) => slug)))
    .toEqual(SAN_DIEGO_BEACHES.map(({ slug }) => slug));
});

it("renders the San Diego metro groups as server links and draws one ranked open pick per area", async () => {
  serveSanDiego();
  const picks = [
    sanDiegoCondition("north-torrey-pines"), sanDiegoCondition("scripps", { waveHeight: "6-7 ft", callLabel: "FAIR" }),
    sanDiegoCondition("windansea"), sanDiegoCondition("tourmaline-surf-park"),
    sanDiegoCondition("big-jetty"), sanDiegoCondition("ocean-beach"),
    sanDiegoCondition("new-break-nubes"), sanDiegoCondition("hotel-del-coronado"),
  ];
  const closed = sanDiegoCondition("tijuana-sloughs", { isClosed: true, waveHeight: "10 ft", callLabel: "GOOD" });
  jest.mocked(getCitySurfReport).mockResolvedValue({
    ...report, bestBeach: picks[3], beaches: [closed, ...picks, sanDiegoCondition("north-scripps", { waveHeight: "9 ft" })],
  });

  const doc = await renderCity("san-diego");

  expect(getCitySurfReport).toHaveBeenCalledWith("San Diego", "ca", undefined, undefined, {
    pageBeachIds: SAN_DIEGO_BEACHES.map(({ id }) => id), includeAllPageBeaches: true,
  });
  expect(doc.querySelector("h1")?.textContent).toBe("San Diego surf today");
  expect(doc.querySelector("#coast-heading")?.textContent).toBe("Torrey Pines to the border");
  expect(doc.body.textContent).toContain("The best break in each stretch today.");
  const list = doc.querySelector('[aria-labelledby="coast-directory"]')!;
  expect(list.querySelector("h2")?.textContent).toBe("All 33 breaks");
  expect([...list.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(
    SAN_DIEGO_BEACHES.map(({ city, slug }) => `/ca/${city.toLowerCase().replace(/ /g, "-")}/${slug}`),
  );
  expect(list.querySelector('a[href="/ca/la-jolla/scripps"]')?.textContent).toBe("Scripps6-7 ftFAIR");
  expect(list.querySelector('a[href="/ca/san-diego/tijuana-sloughs"]')?.textContent).toBe("Tijuana Sloughsclosed");
  expect(list.querySelector("p")?.textContent).toBe("Tijuana Sloughs is closed for water quality.");
  const projections = doc.querySelectorAll('[aria-labelledby="coast-heading"] svg[role="group"]');
  expect(projections).toHaveLength(2);
  for (const projection of projections) {
    const labels = [...projection.querySelectorAll("a")];
    expect(labels).toHaveLength(8);
    expect(labels.map((a) => a.getAttribute("href"))).toEqual(
      [...list.querySelectorAll("[id^='coast-area-']")].map((group) => `#${group.id}`),
    );
    expect(labels[1].getAttribute("aria-label")).toBe("Scripps, 6-7 ft, FAIR");
    expect(labels[7].getAttribute("aria-label")).toBe("Coronado, Hotel Del Coronado, 3-4 ft, MEH");
    // The area height must not read as the height of a break with the area's name.
    expect(labels[0].textContent).toContain("Torrey PinesNorth Torrey Pines3-4 ft");
    expect(labels[1].textContent).toBe("Scripps6-7 ftFAIR");
    expect(labels[6].getAttribute("aria-label")).toBe("Sunset Cliffs, New Break, 3-4 ft, MEH");
  }
  expect(jest.mocked(CoastGraphic).mock.calls[0][0].heights.map((value) => value?.toFixed(1)))
    .toEqual(["3.5", "6.5", "3.5", "3.5", "3.5", "3.5", "3.5", "3.5"]);
  expect(doc.querySelector("#coast-best")?.textContent).toBe("Tourmaline Surf Park");
  expect(doc.body.textContent).toContain("Alert for Tourmaline Surf Park");
  expect(doc.querySelector("header img")?.getAttribute("src")).toBe("/images/cities/san-diego/surfer-at-scripps-pier.jpg");
  expect(doc.querySelector("header img")?.classList.contains("colorHero")).toBe(true);
  expect(doc.querySelector('figure img')?.getAttribute("src")).toBe("/images/cities/san-diego/blacks-beach.jpg");
});

it("keeps ungrouped links, draws no peak for an all-closed area, and omits today's line for mixed picks", async () => {
  serveSanDiego(true);
  const torrey = sanDiegoCondition("north-torrey-pines");
  const laJolla = sanDiegoCondition("windansea", { isTomorrow: true });
  const closed = ["north-scripps", "scripps", "la-jolla-shores"]
    .map((slug) => sanDiegoCondition(slug, { isClosed: true, waveHeight: "9 ft", callLabel: "GOOD" }));
  const rest = ["law-street", "big-jetty", "ocean-beach", "new-break-nubes", "silver-strand-state-beach"]
    .map((slug) => sanDiegoCondition(slug));
  jest.mocked(getCitySurfReport).mockResolvedValue({ ...report, bestBeach: torrey, beaches: [torrey, laJolla, ...rest, ...closed] });

  const doc = await renderCity("san-diego");

  expect(doc.querySelector("#coast-directory")?.textContent).toBe("All 34 breaks");
  expect(doc.querySelector("#coast-area-more-breaks a")?.getAttribute("href")).toBe("/ca/san-diego/extra");
  expect(doc.querySelector('a[href="#coast-area-scripps"]')?.getAttribute("aria-label")).toBe("Scripps, closed");
  expect(jest.mocked(CoastGraphic).mock.calls[0][0].heights[1]).toBeNull();
  expect(doc.body.textContent).not.toContain("The best break in each stretch today.");
  expect(doc.querySelector('a[href="#coast-area-la-jolla"]')?.getAttribute("aria-label"))
    .toBe("La Jolla, Windansea, 3-4 ft, tomorrow, MEH");
  expect(doc.querySelector('#coast-directory')?.closest("section")
    ?.querySelector('a[href="/ca/la-jolla/windansea"]')?.textContent).toBe("Windansea3-4 ft tomorrowMEH");
  expect(doc.querySelector('#coast-directory')?.closest("section")
    ?.querySelector('a[href="/ca/san-diego/north-torrey-pines"]')?.textContent).toBe("North Torrey Pines3-4 ftMEH");
});

it("preserves San Diego guide links, structured data and the gated lodging disclosure", async () => {
  serveSanDiego();
  const tide = buildCityTideView({
    renderedAtMs: Date.parse(`${STAMP}T17:00:00Z`), timeZone: TIMEZONE, station: null, adjustmentFt: 0,
    hourly: [], extremes: [{ ts: `${STAMP}T21:00:00Z`, type: "high", heightM: 1.55 }],
  });
  jest.mocked(getCoastDetails).mockResolvedValue({
    tide, water: { currentTemp: 68, source: "ioos" }, cam: null,
  } as Awaited<ReturnType<typeof getCoastDetails>>);
  jest.mocked(getCityEditorialContent).mockResolvedValue(mockSanDiegoEditorial);
  jest.mocked(getBestTimeToSurfUrl).mockResolvedValueOnce("/best-time-to-surf/san-diego").mockResolvedValueOnce("/best-time-to-surf/san-diego");
  jest.mocked(getCitySurfReport).mockResolvedValue(null);
  const previous = process.env.STAY22_SAN_DIEGO_PILOT_ENABLED;
  try {
    delete process.env.STAY22_SAN_DIEGO_PILOT_ENABLED;
    expect((await renderCity("san-diego")).querySelector('a[rel~="sponsored"]')).toBeNull();
    process.env.STAY22_SAN_DIEGO_PILOT_ENABLED = "true";
    const doc = await renderCity("san-diego");
    expect(doc.querySelector('a[rel~="sponsored"]')?.textContent?.trim()).toBe("Find stays in San Diego");
    expect(doc.body.textContent).toContain("Quiver may earn a commission");
    expect(doc.querySelector('a[href="/water-temp/san-diego"]')?.textContent).toBe("Water 68°F");
    expect(doc.querySelector('a[href="/tide/san-diego"]')?.textContent).toBe("High tide 5.1 ft at 1:00 PM");
    expect(doc.querySelector('a[href="/best-time-to-surf/san-diego"]')?.textContent).toContain("Best months");
    expect(doc.querySelector('a[href="/ca/la-jolla"]')?.textContent).toBe("La Jolla");
    const schemas = [...doc.querySelectorAll('script[type="application/ld+json"]')].map((script) => JSON.parse(script.textContent!));
    expect(schemas.map((schema) => schema["@type"])).toEqual(expect.arrayContaining([
      "Place", "ItemList", "WebPage", "BreadcrumbList", "FAQPage",
    ]));
  } finally {
    if (previous === undefined) delete process.env.STAY22_SAN_DIEGO_PILOT_ENABLED;
    else process.env.STAY22_SAN_DIEGO_PILOT_ENABLED = previous;
  }
});
