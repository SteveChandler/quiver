import { render, screen } from "@testing-library/react";
import type { CityWaterTempExpanded } from "@/actions/forecast/intent-forecast-actions";
import { WaterTempSummaryHero } from "@/components/beach-detail/water-temp-summary-hero";
import { BeachTempComparison } from "@/components/intent/beach-temp-comparison";
import { WaterTempHeroSection } from "@/components/intent/water-temp-hero-section";
import { WaterTempOverviewSection } from "@/components/intent/water-temp-overview-section";
import { buildIntentPageContent } from "@/lib/seo/intent-content-templates";
import { generateIntentFAQ } from "@/lib/seo/intent-faq-generator";
import { formatWaterTempWetsuitAdvice } from "@/lib/utils/water-temp-source";
import { getWetsuitRecommendation } from "@/lib/utils/wetsuit-utils";
import type { WaterTempSource } from "@/types/forecast";

const cityName = "San Diego";
const beachName = "Big Jetty";
const baseData: CityWaterTempExpanded = {
  currentTemp: 73,
  beachName,
  points: [],
  wetsuitRecommendation: getWetsuitRecommendation(73),
  beachTemps: [],
  monthlyAverages: null,
};
const beachProps = { beachName, seasonalTrendsLocation: cityName };
const sources = [
  ["ioos", "Measured", "From a water sensor near Big Jetty"],
  ["coops", "Nearby station", "From a NOAA station near San Diego"],
  ["ndbc", "Nearby station", "From a NOAA buoy near San Diego"],
  ["latitude", "Estimate", "Seasonal estimate, no sensor nearby"],
  [undefined, "Source unknown", "Source not on record"],
] as const;

describe.each(["city hero", "city overview", "beach hero"] as const)("%s source", (surface) => {
  function renderSurface(source: WaterTempSource | undefined) {
    const data = { ...baseData, source };
    if (surface === "city hero") return render(<WaterTempHeroSection data={data} cityName={cityName} />);
    if (surface === "city overview") return render(<WaterTempOverviewSection data={data} cityName={cityName} />);
    const waterTempData = { tempF: 73, wetsuitRec: "Boardshorts", source };
    return render(<WaterTempSummaryHero {...beachProps} waterTempData={waterTempData} />);
  }

  it.each(sources)("labels %s with the exact source", (source, eyebrow, line) => {
    const { container } = renderSurface(source);
    expect(container).not.toHaveTextContent(/updated hourly|refreshed hourly|data from|observed station/i);
    expect(container.querySelector("time")).toBeNull();
    expect(screen.getByText(eyebrow, { exact: true })).toBeVisible();
    expect(screen.getByText(line, { exact: true })).toBeVisible();
  });

  it("renders a dashed stamp with no wetsuit pick when the value is missing", () => {
    if (surface === "city hero") render(<WaterTempHeroSection data={null} cityName={cityName} />);
    if (surface === "city overview") render(<WaterTempOverviewSection data={null} cityName={cityName} />);
    if (surface === "beach hero") render(
      <WaterTempSummaryHero {...beachProps} waterTempData={{ tempF: null, wetsuitRec: null }} />,
    );

    expect(screen.getByText("no data").parentElement).toHaveClass("border-dashed");
    expect(screen.getByText("—", { exact: true })).toBeVisible();
    expect(screen.getByText(surface === "beach hero"
      ? "No water reading near this break right now."
      : "No water reading near San Diego right now. Check back for the next update.")).toBeVisible();
    expect(screen.queryByText(/boardshorts|recommended wetsuit/i)).toBeNull();
  });

  it.each([
    ["coops", "73°F from a NOAA station near San Diego. Warm enough for boardshorts or a bikini."],
    ["ioos", "73°F from a water sensor near Big Jetty. Warm enough for boardshorts or a bikini."],
    ["ndbc", "73°F from a NOAA buoy near San Diego. Warm enough for boardshorts or a bikini."],
    ["latitude", "About 73°F is a seasonal estimate here; no sensor nearby to confirm. Warm enough for boardshorts or a bikini."],
  ] as const)("ties wetsuit advice to the shown value and %s source", (source, line) => {
    renderSurface(source);
    expect(screen.getByText(line)).toBeVisible();
    const qualifier = source === "latitude" ? "for 73°F on a seasonal estimate" : "for 73°F";
    expect(screen.queryAllByText(qualifier)).toHaveLength(surface === "beach hero" ? 1 : 0);
  });
});

it.each([
  [73, "Warm"],
  [65, "Cool"],
  [57, "Cold"],
] as const)("uses the same feel label at %i°F on the city FAQ and beach chip", (tempF, feel) => {
  const wetsuitRec = getWetsuitRecommendation(tempF).thickness;
  render(<WaterTempSummaryHero {...beachProps} waterTempData={{ tempF, wetsuitRec }} />);

  expect(screen.getByText(feel, { exact: true })).toBeVisible();
  expect(generateIntentFAQ("water-temp", cityName, [], "ca", tempF)[0].answer)
    .toContain(`which is ${feel.toLowerCase()} for most people`);
});

describe.each(["coops", "latitude"] as const)("%s wetsuit advice punctuation", (source) => {
  it.each([72, 66, 62, 58, 54, 48, 47])("ends with one period at %i°F", (tempF) => {
    const { description } = getWetsuitRecommendation(tempF);
    const advice = formatWaterTempWetsuitAdvice(tempF, { source, cityName, beachName }, description);

    expect(advice).toMatch(/\.$/);
    expect(advice).not.toContain("..");
    expect(description).not.toMatch(/\p{P}$/u);
  });
});

describe("city beach grid", () => {
  it.each([
    [[72.6, 73.4], "All 2 breaks share one reading."],
    [[72, 73], "Readings come from the nearest station to each break, not from the break itself."],
  ])("explains the grid when the displayed values are %j", (temps, intro) => {
    render(<BeachTempComparison cityName={cityName} citySlug="san-diego" stateSlug="ca" beachTemps={temps.map((tempF, index) => ({
      beachName: `Beach ${index}`,
      beachSlug: null,
      tempF,
      wetsuitThickness: "Boardshorts",
    }))} />);
    expect(screen.getByText(`${intro} Water at each break can run a degree or two off.`)).toBeVisible();
  });
});

it("omits misleading cadence and beach attribution from city metadata", () => {
  const content = buildIntentPageContent("water-temp", {
    cityName, state: "CA", stateName: "California", totalBeaches: 1, beginnerCount: 1,
    intermediateCount: 0, advancedCount: 0, beaches: [], centerLat: 32.7, centerLon: -117.2,
  }, { waterTempData: { currentTemp: 73, source: "coops" } });

  expect(content.metaDescription).toContain("From a nearby NOAA station.");
  expect(Object.values(content).join(" ")).not.toMatch(/updated hourly|refreshed hourly|data from|observed station/i);
});
