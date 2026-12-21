/** @jest-environment node */

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PostgrestClient } from "@supabase/postgrest-js";
import { ReferenceLine } from "recharts";
import { getCityWaterTempExpanded, getCityWaterTempHistory } from "@/actions/forecast/intent-forecast-actions";
import { WaterTempSummaryHero } from "@/components/beach-detail/water-temp-summary-hero";
import { WaterTempHeroSection } from "@/components/intent/water-temp-hero-section";
import { WaterTempPageContent } from "@/components/intent/water-temp-page-content";
import { WaterTempAreaChartBody } from "@/components/intent/water-temp-trend-recharts";
import { buildIntentPageContent } from "@/lib/seo/intent-content-templates";
import { getWaterTempMetaData } from "@/lib/seo/water-temp-meta-data";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import type { WaterTempStationRow } from "@/lib/utils/water-temp-source";
import { getWetsuitRecommendation } from "@/lib/utils/wetsuit-utils";

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(),
}));

jest.mock("@/lib/recommendations/selection", () => ({
  selectBeach: async (beach: unknown) => beach,
  rankBeaches: async (beaches: unknown[]) => beaches,
}));

jest.mock("@/lib/community-photos", () => ({
  getResolvedSpotPhotoMap: async () => new Map(),
  communityPhotoTargetKey: () => "",
}));

jest.mock("@/components/city/city-map-view", () => ({ CityMapView: () => null }));
jest.mock("@/components/app-store/sticky-install-ask", () => ({ StickyInstallAsk: () => null }));
jest.mock("@/components/intent/intent-app-handoff-cta", () => ({ IntentAppHandoffCta: () => null }));

jest.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
  AreaChart: ({ children }: { children: ReactNode }) => <svg>{children}</svg>,
  ReferenceLine: jest.fn(() => null),
  ReferenceArea: () => null,
  Area: () => null,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
}));

const cityName = "Corolla";
const state = "NC";
const beach = { id: "corolla-beach", name: cityName, slug: "corolla-corolla-nc", city: cityName, state, timezone: "America/New_York" };
const city = {
  cityName,
  state,
  stateName: "North Carolina",
  beginnerCount: 0,
  intermediateCount: 0,
  advancedCount: 0,
  totalBeaches: 1,
  centerLat: 36.38,
  centerLon: -75.83,
  beaches: [],
};
const now = new Date("2026-12-01T07:20:00.000Z");
const trendPoints = [{ date: "2026-11-30", tempF: 60 }, { date: "2026-12-01", tempF: 63 }];

function row(
  forecastAt: string,
  waterTemp: string | null,
  source: string | null,
  spot: typeof beach = beach,
  station?: WaterTempStationRow,
): WaterTempStationRow & {
  beach_id: string;
  forecast_date: string;
  forecast_at: string;
  water_temp: string | null;
  water_temp_source: string | null;
  beaches: typeof beach;
} {
  return {
    beach_id: spot.id,
    forecast_date: forecastAt.slice(0, 10),
    forecast_at: forecastAt,
    water_temp: waterTemp,
    water_temp_source: source,
    beaches: spot,
    ...station,
  };
}

const rows = [
  row("2026-11-30T00:00:00.000Z", "60°F", "coops"),
  row("2026-12-01T00:00:00.000Z", "63°F", "latitude"),
  row("2026-12-01T06:00:00.000Z", "62°F", "ioos"),
  row("2026-12-01T09:00:00.000Z", null, null),
  row("2026-12-02T00:00:00.000Z", "80°F", "latitude"),
];

function useForecasts(forecasts = rows, gridForecasts = forecasts) {
  const fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const query = url.searchParams;
    if (url.pathname.endsWith("/beaches")) {
      const objectRequested = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
      return Response.json(objectRequested ? beach : [beach]);
    }
    if (url.pathname.endsWith("/beach_photos")) return Response.json([]);
    if (!url.pathname.endsWith("/enhanced_forecasts")) {
      throw new Error(`Unexpected fixture table: ${url.pathname}`);
    }

    const [lower, upper] = query.getAll("forecast_at");
    const included = (query.get("select")?.includes("beaches!inner") ? gridForecasts : forecasts)
      .filter((forecast) =>
        (!lower || Date.parse(forecast.forecast_at) >= Date.parse(lower.slice(4))) &&
        (!upper || Date.parse(forecast.forecast_at) < Date.parse(upper.slice(3))) &&
        (!query.has("beach_id") || query.get("beach_id") === `eq.${forecast.beach_id}`) &&
        (query.get("water_temp") !== "not.is.null" || forecast.water_temp !== null),
      )
      .sort((a, b) => a.forecast_at.localeCompare(b.forecast_at));
    if (query.get("order") === "forecast_at.desc") included.reverse();
    const limit = query.get("limit");
    const selected = limit === null ? included : included.slice(0, Number(limit));
    const select = query.get("select") ?? "";
    return Response.json(selected.map((forecast) => Object.fromEntries(
      Object.entries(forecast).filter(([key]) =>
        !/^water_temp_(station|observed)/.test(key) || select.includes(`${key}:raw_forecast->>${key}`),
      ),
    )));
  });

  const mockClient = new PostgrestClient("https://unit-test.supabase.co/rest/v1", { fetch });
  jest.mocked(createSupabaseServiceRoleClient).mockReturnValue(
    mockClient as unknown as ReturnType<typeof createSupabaseServiceRoleClient>,
  );
  return fetch;
}

function cityPage(data: NonNullable<Awaited<ReturnType<typeof getCityWaterTempExpanded>>>): string {
  return renderToStaticMarkup(<WaterTempPageContent
    cityName={cityName}
    citySlug="corolla"
    stateSlug="nc"
    stateName={city.stateName}
    regionLabel="Corolla, North Carolina"
    pageContent={buildIntentPageContent("water-temp", city, { waterTempData: data })}
    waterTempData={data}
    now={now}
    spots={[]}
    baseUrl="https://www.quiversurf.app"
  />);
}

beforeEach(() => {
  jest.useFakeTimers({ now });
  jest.clearAllMocks();
});

afterEach(() => {
  jest.useRealTimers();
});

it("uses the newest representative row without changing the daily points or adding a forecast read", async () => {
  const fetch = useForecasts();

  const result = await getCityWaterTempHistory(cityName, state);

  expect(result).toMatchObject({ currentTemp: 62, source: "ioos", points: trendPoints });
  expect(fetch.mock.calls.filter(([input]) => String(input).includes("/enhanced_forecasts"))).toHaveLength(1);
});

it("renders the same current value on the city page, beach hero, and city metadata", async () => {
  useForecasts();
  const cityData = await getCityWaterTempExpanded(cityName, state);
  const beachData = await getWaterTempMetaData(beach.id);
  const metaReading = await getCityWaterTempHistory(cityName, state);
  if (!cityData || !metaReading) throw new Error("Expected city water data");

  const cityMarkup = cityPage(cityData);
  const beachMarkup = renderToStaticMarkup(
    <WaterTempSummaryHero beachName={beach.name} seasonalTrendsLocation={cityName} waterTempData={beachData} now={now} timeZone="America/New_York" />,
  );
  const advice = "62°F from a water sensor near Corolla. Standard fullsuit for cool water.";
  expect(beachMarkup).toContain(advice);
  expect(cityMarkup).toContain(advice);
  expect(cityMarkup).toContain("Corolla water temperature today is 62°F.");
  expect(cityMarkup).toContain("Corolla water is 62°F today, which is cool");
  expect(buildIntentPageContent("water-temp", city, { waterTempData: metaReading }).metaDescription)
    .toContain("Corolla water temperature today is 62°F");
});

it("matches the displayed headline with the representative beach grid card when the grid read sees a later write", async () => {
  useForecasts(rows, [...rows, row("2026-12-01T15:00:00.000Z", "61°F", "coops")]);
  const data = await getCityWaterTempExpanded(cityName, state);
  if (!data) throw new Error("Expected city water data");

  const gridCard = data.beachTemps.find(({ beachId }) => beachId === beach.id);
  expect(gridCard).toMatchObject({ tempF: 62, source: "ioos" });
  expect(cityPage(data)).toContain(`Corolla water temperature today is ${gridCard?.tempF}°F.`);
});

it("keeps all five station fields on the reading row for the beach, city and every grid card", async () => {
  const selected = {
    water_temp_station_id: "8651370",
    water_temp_station_name: "DUCK PIER, NC",
    water_temp_station_km: "2.2",
    water_temp_station_bearing: "S",
    water_temp_observed_at: "2026-12-01T06:05:00Z",
  };
  const laterWrite = {
    water_temp_station_id: "8652587",
    water_temp_station_name: "OREGON INLET MARINA, NC",
    water_temp_station_km: "38.6",
    water_temp_station_bearing: "SW",
    water_temp_observed_at: "2026-12-01T07:00:00Z",
  };
  const other = { ...beach, id: "other-break", name: "Other Break", slug: "other-break" };
  const history = [
    row("2026-12-01T00:00:00Z", "64°F", "coops", beach, laterWrite),
    row("2026-12-01T06:00:00Z", "62°F", "coops", beach, selected),
  ];
  useForecasts(history, [
    ...history,
    row("2026-12-01T07:00:00Z", "61°F", "coops", beach, laterWrite),
    row("2026-12-01T06:15:00Z", "63°F", "coops", other, selected),
  ]);

  expect(await getWaterTempMetaData(beach.id)).toMatchObject({ tempF: 62, source: "coops", station: selected });
  const data = await getCityWaterTempExpanded(cityName, state);
  if (!data) throw new Error("Expected city water data");
  expect(data).toMatchObject({
    currentTemp: 62,
    source: "coops",
    station: selected,
    beachName: beach.name,
    timeZone: "America/New_York",
    beachTemps: [
      { beachId: other.id, tempF: 63, source: "coops", station: selected },
      { beachId: beach.id, tempF: 62, source: "coops", station: selected },
    ],
  });

  const markup = cityPage(data);
  expect(markup).toContain("62°F at Duck Pier. Standard fullsuit for cool water.");
  expect(markup).toContain("1.4 mi from Corolla");
  expect(markup).toContain('<time dateTime="2026-12-01T06:05:00Z">read Tue 1:05 AM</time>');
  expect(markup).toContain('<time dateTime="2026-12-01T06:05:00Z">Tue 1:05 AM</time>');
  expect(markup).toContain("one station for all Corolla breaks");
  expect(markup).not.toContain("Oregon Inlet Marina");

  const mixed = { ...data, beachTemps: [
    { ...data.beachTemps[0], station: laterWrite },
    data.beachTemps[1],
  ] };
  expect(cityPage(mixed)).not.toContain("one station for all Corolla breaks");
  expect(cityPage(mixed)).toContain("OREGON INLET MARINA");
});

it("keeps a missing newest source unknown and derives the pick from that row's value", async () => {
  useForecasts([
    row("2026-12-01T00:00:00.000Z", "66°F", "coops"),
    row("2026-12-01T06:00:00.000Z", "62°F", null),
  ]);

  expect(await getCityWaterTempExpanded(cityName, state)).toMatchObject({
    currentTemp: 62,
    source: null,
    wetsuitRecommendation: { thickness: "3/2mm fullsuit" },
  });
});

it("matches yesterday's latest beach row when today is empty and falls back to history outside the beach window", async () => {
  useForecasts([
    row("2026-11-30T00:00:00.000Z", "63°F", "coops"),
    row("2026-11-30T21:00:00.000Z", "62°F", "ioos"),
  ]);
  expect(await getWaterTempMetaData(beach.id)).toMatchObject({ tempF: 62, source: "ioos" });
  expect(await getCityWaterTempHistory(cityName, state)).toMatchObject({
    currentTemp: 62,
    source: "ioos",
    points: [{ date: "2026-11-30", tempF: 63 }],
  });

  useForecasts([
    row("2026-11-28T00:00:00.000Z", "63°F", "coops"),
    row("2026-11-28T21:00:00.000Z", "61°F", "ioos"),
  ]);
  expect(await getWaterTempMetaData(beach.id)).toMatchObject({ tempF: null });
  expect(await getCityWaterTempHistory(cityName, state)).toMatchObject({
    currentTemp: 63,
    source: "coops",
  });
});

it("keeps the chart reference line and weekly arrow on the daily series", () => {
  const html = renderToStaticMarkup(<WaterTempHeroSection cityName={cityName} now={now} data={{
    beachName: beach.name,
    currentTemp: 62,
    source: "ioos",
    points: trendPoints,
    wetsuitRecommendation: getWetsuitRecommendation(62),
    beachTemps: [],
    monthlyAverages: null,
  }} />);

  expect(html).toContain("3° this week");
  // The hero lazy-loads its chart, so render the chart body with the points the hero passes it.
  renderToStaticMarkup(<WaterTempAreaChartBody points={trendPoints} />);
  expect(jest.mocked(ReferenceLine).mock.calls[0]?.[0]).toMatchObject({ y: 63 });
});
