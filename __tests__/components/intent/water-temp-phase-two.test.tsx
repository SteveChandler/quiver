import { render, screen, within } from "@testing-library/react";
import type { BeachWaterTemp, CityWaterTempExpanded } from "@/actions/forecast/intent-forecast-actions";
import { WaterTempSummaryHero } from "@/components/beach-detail/water-temp-summary-hero";
import { BeachTempComparison } from "@/components/intent/beach-temp-comparison";
import { WaterTempHeroSection } from "@/components/intent/water-temp-hero-section";
import { WaterTempOverviewSection } from "@/components/intent/water-temp-overview-section";
import { getWaterTempComparisonDisplay, type WaterTempStationRow } from "@/lib/utils/water-temp-source";
import { getWetsuitRecommendation } from "@/lib/utils/wetsuit-utils";

const cityName = "San Diego";
const beachName = "La Jolla Shores";
const now = new Date("2026-12-01T12:45:00Z");
const timeZone = "America/Los_Angeles";
const observedAt = "2026-12-01T12:30:00Z";
const station: WaterTempStationRow = {
  water_temp_station_id: "9410230",
  water_temp_station_name: "La Jolla (Scripps Institution Wharf), CA",
  water_temp_station_km: "2.2",
  water_temp_station_bearing: "NW",
  water_temp_observed_at: observedAt,
};

const cityData: CityWaterTempExpanded = {
  beachName,
  points: [],
  currentTemp: 73,
  source: "coops",
  station,
  timeZone,
  wetsuitRecommendation: getWetsuitRecommendation(73),
  beachTemps: [],
  monthlyAverages: null,
};

const beachProps = { beachName, seasonalTrendsLocation: cityName, timeZone, now };
const beachData = { tempF: 73, wetsuitRec: "Boardshorts", source: "coops", station } as const;

const gridBeaches: BeachWaterTemp[] = [
  { beachName, beachSlug: "la-jolla-shores", tempF: 73, source: "coops", station, wetsuitThickness: "Boardshorts" },
  {
    beachName: "Windansea",
    beachSlug: "windansea",
    tempF: 72,
    source: "coops",
    station: { ...station, water_temp_observed_at: "2026-12-01T12:00:00Z" },
    wetsuitThickness: "Boardshorts",
  },
];

const sharedGrid: BeachWaterTemp[] = gridBeaches.map((beach) => ({ ...beach, station }));

function renderGrid(beachTemps: BeachWaterTemp[]): ReturnType<typeof render> {
  return render(<BeachTempComparison
    beachTemps={beachTemps}
    citySlug="san-diego"
    stateSlug="ca"
    cityName={cityName}
    display={getWaterTempComparisonDisplay(beachTemps, now, timeZone)}
  />);
}

it("renders ordered live provenance and a machine-readable time on the beach hero", () => {
  render(<WaterTempSummaryHero {...beachProps} waterTempData={beachData} />);

  expect(screen.getByText("Measured")).toHaveClass("text-ink");
  expect(screen.getByText("La Jolla (Scripps Institution Wharf)")).toHaveClass("font-bold");
  const time = screen.getByText("read Tue 4:30 AM");
  expect(time.tagName).toBe("TIME");
  expect(time).toHaveAttribute("datetime", observedAt);
  expect(time.parentElement?.textContent).toBe("NOAA 9410230 · 1.4 mi from La Jolla Shores · read Tue 4:30 AM");
  expect(screen.getByText("for 73°F at La Jolla")).toBeVisible();
});

it("shows the beach-specific caveat and orange tone for a nearby station", () => {
  render(<WaterTempSummaryHero
    {...beachProps}
    waterTempData={{ ...beachData, station: { ...station, water_temp_station_km: "38.6" } }}
  />);

  expect(screen.getByText("Nearby station")).toHaveClass("text-[#AA4918]");
  expect(screen.getByText("La Jolla (Scripps Institution Wharf) · 24 mi northwest")).toBeVisible();
  expect(screen.getByText("read Tue 4:30 AM").parentElement?.textContent).toBe(
    "NOAA 9410230 · read Tue 4:30 AM · not a reading at La Jolla Shores",
  );
});

it("uses a dashed stamp and a muted number for an old reading", () => {
  render(<WaterTempSummaryHero
    {...beachProps}
    waterTempData={{ ...beachData, station: { ...station, water_temp_observed_at: "2026-11-29T05:30:00Z" } }}
  />);

  expect(screen.getByText("Old reading · 2 d")).toHaveClass("text-[#B91C1C]");
  const numeral = screen.getByText("73°F", { exact: true });
  expect(numeral).toHaveClass("text-[#6B6252]");
  expect(numeral.parentElement).toHaveClass("border-dashed");
  expect(screen.getByText("last read Sat 9:30 PM")).toHaveAttribute("datetime", "2026-11-29T05:30:00Z");
  expect(screen.getByText("for Saturday's 73°F")).toBeVisible();
});

it("marks the estimate on the city hero numeral and beach stamp only", () => {
  const estimate = { ...cityData, currentTemp: 75, source: "latitude" as const };
  render(<>
    <WaterTempHeroSection data={estimate} cityName={cityName} now={now} />
    <WaterTempOverviewSection data={estimate} cityName={cityName} now={now} />
    <WaterTempSummaryHero {...beachProps} waterTempData={{ ...beachData, tempF: 75, source: "latitude" }} />
  </>);

  expect(within(screen.getByTestId("water-temp-hero")).getByText("~75")).toHaveClass("text-[#6B6252]");
  const cityNumerals = screen.getAllByText("~75");
  expect(cityNumerals).toHaveLength(2);
  for (const numeral of cityNumerals) expect(numeral).toHaveClass("text-[#6B6252]");
  const stamp = screen.getByText("~75°F");
  expect(stamp).toHaveClass("text-[#6B6252]");
  expect(stamp.parentElement).toHaveClass("border-dashed");
  expect(screen.getByText("~24°C")).toBeVisible();
  expect(screen.getByText("75°F / 24°C")).toBeVisible();
  expect(screen.getByText("for 75°F on a seasonal estimate")).toBeVisible();
  expect(screen.getByRole("group", { name: "Current water temperature at La Jolla Shores" })).toBeVisible();
});

it("prints the same station attribution in the overview when the grid has a shared id", () => {
  const { sharedStationId } = getWaterTempComparisonDisplay(sharedGrid, now, timeZone);
  render(<WaterTempOverviewSection data={cityData} cityName={cityName} now={now} sharedStationId={sharedStationId} />);

  expect(screen.getByText("read Tue 4:30 AM").parentElement?.textContent).toBe(
    "NOAA 9410230 · 1.4 mi from La Jolla Shores · read Tue 4:30 AM · one station for all San Diego breaks",
  );
});

it("names the one station and its newest reading when the cards were read at different times", () => {
  const display = getWaterTempComparisonDisplay([...gridBeaches].reverse(), now, timeZone);
  renderGrid([...gridBeaches].reverse());

  expect(display.sharedStationId).toBe("9410230");
  const reading = screen.getByText("Tue 4:30 AM", { selector: "time" });
  expect(reading).toHaveAttribute("datetime", observedAt);
  expect(reading.parentElement?.textContent).toBe(
    "All 2 breaks use one station: La Jolla (Scripps Institution Wharf), last read Tue 4:30 AM. Water at each break can run a degree or two off.",
  );
  expect(screen.getAllByText("LA JOLLA STATION")).toHaveLength(2);
});

it("names the one station in the grid intro and tags every card", () => {
  renderGrid(sharedGrid);

  const reading = screen.getByText("Tue 4:30 AM", { selector: "time" });
  expect(reading).toHaveAttribute("datetime", observedAt);
  expect(reading.parentElement?.textContent).toBe(
    "All 2 breaks use one station: La Jolla (Scripps Institution Wharf), last read Tue 4:30 AM. Water at each break can run a degree or two off.",
  );
  for (const beach of gridBeaches) {
    const card = screen.getByRole("link", { name: new RegExp(beach.beachName) });
    expect(within(card).getByText("LA JOLLA STATION")).toHaveClass("font-mono", "truncate");
  }
});

it("preserves the Phase 1 intro and gives mixed-station cards their own names", () => {
  renderGrid([
    gridBeaches[0],
    {
      ...gridBeaches[1],
      station: {
        ...station,
        water_temp_station_id: "9410170",
        water_temp_station_name: "San Diego (Broadway), CA",
      },
    },
  ]);

  expect(screen.getByText("Each value comes from the nearest station or sensor on record, or a seasonal estimate where none is in range. Water at each break can run a degree or two off.")).toBeVisible();
  expect(screen.queryByText("Tue 4:30 AM")).toBeNull();
  expect(within(screen.getByRole("link", { name: /La Jolla Shores/ })).getByText("LA JOLLA STATION")).toBeVisible();
  expect(within(screen.getByRole("link", { name: /Windansea/ })).getByText("SAN DIEGO STATION")).toBeVisible();
});

it.each([
  { source: "latitude" as const },
  { station: { ...station, water_temp_observed_at: undefined } },
  { station: { ...station, water_temp_station_id: undefined } },
])("requires every card to have a usable shared id (%j)", (override) => {
  renderGrid([gridBeaches[0], { ...gridBeaches[1], ...override }]);

  expect(screen.queryByText(/breaks use one station/)).toBeNull();
  const otherCard = screen.getByRole("link", { name: /Windansea/ });
  expect(within(otherCard).queryByText("LA JOLLA STATION") !== null).toBe(
    override.station?.water_temp_observed_at !== undefined,
  );
  expect(within(otherCard).getByText("72°F")).toBeVisible();
});
