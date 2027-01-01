import type { ComponentProps } from "react";
import { render, screen } from "@testing-library/react";
import { WaterTempPageContent } from "@/components/intent/water-temp-page-content";
import { getWetsuitRecommendation } from "@/lib/utils/wetsuit-utils";

jest.mock("@/components/city/city-map-view", () => ({ CityMapView: () => null }));
jest.mock("@/components/app-store/sticky-install-ask", () => ({ StickyInstallAsk: () => null }));
jest.mock("@/components/intent/intent-app-handoff-cta", () => ({ IntentAppHandoffCta: () => null }));
jest.mock("@/components/intent/monthly-averages-chart", () => ({ MonthlyAveragesChart: () => null }));

function renderCity(cityName: string, citySlug: string, stateSlug: string) {
  const props = {
    cityName,
    citySlug,
    stateSlug,
    stateName: "State",
    regionLabel: cityName,
    pageContent: { heading: `${cityName} water temperature today`, intro: "Intro." },
    waterTempData: {
      currentTemp: 65,
      beachName: cityName,
      points: [],
      wetsuitRecommendation: getWetsuitRecommendation(65),
      beachTemps: [],
      monthlyAverages: null,
    },
    now: new Date("2026-12-24T08:00:00Z"),
    spots: [],
    baseUrl: "https://www.quiversurf.app",
  } as unknown as ComponentProps<typeof WaterTempPageContent>;
  return render(<WaterTempPageContent {...props} />);
}

describe("water-temp surf cam link", () => {
  it("links San Diego to its surf cam page", () => {
    renderCity("San Diego", "san-diego", "ca");
    expect(screen.getByRole("link", { name: "Watch San Diego surf cams" }))
      .toHaveAttribute("href", "/surf-cams/san-diego");
  });

  it("adds no link for a city without its own cam page", () => {
    renderCity("Corolla", "corolla", "nc");
    expect(screen.queryByRole("link", { name: /surf cams/i })).toBeNull();
  });
});
