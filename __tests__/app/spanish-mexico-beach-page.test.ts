/**
 * @jest-environment node
 */

import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import SpanishMexicoBeachPage, {
  generateMetadata as spanishMetadata,
} from "@/app/es/mexico/[region]/[city]/[beachSlug]/page";
import { generateMetadata as englishMetadata } from "@/app/mexico/[region]/[city]/[beachSlug]/page";
import { SITE_URL } from "@/lib/constants/seo";
import { getCachedForecastIndexabilitySnapshots } from "@/lib/seo/forecast-indexability-cache";
import { getSpotSurfReportPublic } from "@/lib/services/spot-surf-report-service";
import { getBeachBySlugOrId } from "@/lib/utils/beach-lookup-utils";

jest.mock("@/lib/utils/beach-lookup-utils", () => ({ getBeachBySlugOrId: jest.fn() }));
jest.mock("@/lib/services/spot-surf-report-service", () => ({ getSpotSurfReportPublic: jest.fn() }));
jest.mock("@/lib/seo/forecast-indexability-cache", () => ({
  getCachedForecastIndexabilitySnapshots: jest.fn(),
}));
jest.mock("@/lib/seo/water-temp-meta-data", () => ({
  getWaterTempMetaData: jest.fn().mockResolvedValue({ tempF: 82, wetsuitRec: null }),
}));

const ENGLISH_PATH = "/mexico/oaxaca/puerto-escondido/zicatela-puerto-escondido";
const props = {
  params: Promise.resolve({
    region: "oaxaca",
    city: "puerto-escondido",
    beachSlug: "zicatela-puerto-escondido",
  }),
};
const beach = {
  id: "zicatela-id",
  name: "Zicatela (Puerto Escondido)",
  slug: "zicatela-puerto-escondido",
  city: "Puerto Escondido",
  state: "Oaxaca",
  country: "Mexico",
  timezone: "America/Mexico_City",
  skill_level: "advanced",
  break_type: "beach",
};
const surfReport = {
  isTomorrow: false,
  report: {
    verdict: "YES",
    score: 74,
    waveHeight: "3-4 ft",
    windSpeed: null,
    windCompass: null,
    tidePhase: "falling",
    tideHeight: "2.0 ft",
    nextTideType: "low",
    bestWindowStart: "2026-12-24T21:00:00Z",
    bestWindowEnd: "2026-12-24T23:30:00Z",
    recommendationAvailability: { state: "available", holdEpoch: "x" },
  },
  forecastContext: {
    waveHeightRangeLabel: "3-4 ft",
    selectedRowTime: "2026-12-24T21:00:00Z",
    primarySwellHeight: "2.3 ft",
    swellPeriod: "11s",
    swellDirection: "SSW",
    windSpeed: null,
    windDirection: null,
    sourceDataUpdatedAt: new Date().toISOString(),
    primaryDataSource: "NOAA_NWS",
  },
  hourlyForecasts: [
    {
      forecast_at: "2026-12-24T21:00:00Z",
      wave_height: "3.4 ft",
      swell_1_height: "2.3 ft",
      swell_1_period: "11s",
      swell_1_direction: "SSW",
      wind_speed: null,
      wind_direction: null,
      tide_height: "2.0 ft",
      tide_status: "Falling",
    },
  ],
};

async function renderText(): Promise<{ document: Document; text: string }> {
  const html = renderToStaticMarkup(await SpanishMexicoBeachPage(props));
  const { document } = new JSDOM(html).window;
  document.querySelectorAll("script").forEach((node) => node.remove());
  return { document, text: document.body.textContent ?? "" };
}

function mockCoverage(fresh: boolean) {
  (getCachedForecastIndexabilitySnapshots as jest.Mock).mockResolvedValue(
    new Map([
      [
        beach.id,
        { forecastAvailable: true, selectedStateComplete: true, forecastFresh: fresh, isStale: !fresh },
      ],
    ]),
  );
}

describe("Spanish Mexico beach page", () => {
  beforeEach(() => {
    (getBeachBySlugOrId as jest.Mock).mockResolvedValue(beach);
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValue(surfReport);
    mockCoverage(true);
  });

  it("prints the live forecast in Spanish with metric units", async () => {
    const { document, text } = await renderText();

    expect(document.querySelector("[lang='es-MX'] h1")?.textContent).toBe("Reporte de surf en Zicatela");
    expect(text).toContain("3–4 pies (0.9–1.2 m)");
    expect(text).toContain("Bueno");
    expect(text).toContain("2.3 pies (0.7 m) · 11 s · SSO");
    expect(text).toContain("Bajando · 0.6 m · sigue la bajamar");
    expect(text).toContain("28 °C");
    expect(text).not.toMatch(/\bft\b|\bmph\b|Falling|undefined|null/);
  });

  it("says wind is missing instead of showing a value or an empty column", async () => {
    const { document, text } = await renderText();

    expect(text).toContain("No tenemos datos de viento");
    expect([...document.querySelectorAll("thead th")].map((th) => th.textContent)).toEqual([
      "Hora",
      "Olas",
      "Swell",
      "Marea",
    ]);
  });

  it("withdraws the call and window while a safety hold is active", async () => {
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValue({
      ...surfReport,
      forecastContext: null,
      report: {
        ...surfReport.report,
        verdict: "NO",
        score: null,
        bestWindowStart: null,
        bestWindowEnd: null,
        recommendationAvailability: { state: "none", reasonCode: "hold_state_unavailable" },
      },
    });
    const { text } = await renderText();

    expect(text).toContain("Por ahora no damos una recomendación");
    expect(text).not.toContain("Pronóstico general");
    expect(text).not.toContain("Mejor horario");
  });

  it("states that there is no forecast when the report is empty", async () => {
    (getSpotSurfReportPublic as jest.Mock).mockResolvedValue(null);
    expect((await renderText()).text).toContain("No tenemos pronóstico de olas");
  });

  it("gives both language versions the same hreflang set, each with its own canonical", async () => {
    const [spanish, english] = await Promise.all([spanishMetadata(props), englishMetadata(props)]);

    expect(spanish.alternates?.languages).toEqual({
      en: `${SITE_URL}${ENGLISH_PATH}`,
      es: `${SITE_URL}/es${ENGLISH_PATH}`,
      "x-default": `${SITE_URL}${ENGLISH_PATH}`,
    });
    expect(english.alternates?.languages).toEqual(spanish.alternates?.languages);
    expect(String(spanish.alternates?.canonical)).toMatch(new RegExp(`/es${ENGLISH_PATH}$`));
    expect(String(english.alternates?.canonical)).toMatch(new RegExp(`[^s]${ENGLISH_PATH}$`));
    expect(`${spanish.title} | Quiver`.length).toBeLessThanOrEqual(60);
  });

  it("is noindex when the English page is", async () => {
    mockCoverage(false);
    const [spanish, english] = await Promise.all([spanishMetadata(props), englishMetadata(props)]);

    expect(spanish.robots).toMatchObject({ index: false });
    expect(spanish.robots).toEqual(english.robots);
  });

  it("returns 404 for a beach with no Spanish page", async () => {
    await expect(
      SpanishMexicoBeachPage({
        params: Promise.resolve({ region: "sinaloa", city: "mazatlan", beachSlug: "playa-bruja" }),
      }),
    ).rejects.toMatchObject({ digest: "NEXT_NOT_FOUND" });
  });
});
