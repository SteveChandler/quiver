import { getForecastRegion } from "@/lib/data/forecast-regions";

describe("forecast region titles", () => {
  it("uses surf report in the Santa Cruz SEO title", () => {
    expect(getForecastRegion("santa-cruz")?.title).toBe(
      "Santa Cruz Surf Report & 7-Day Forecast"
    );
  });

  it("uses surf report in the Puerto Rico SEO title", () => {
    expect(getForecastRegion("puerto-rico")?.title).toBe(
      "Puerto Rico Surf Report & 7-Day Forecast"
    );
  });
});
