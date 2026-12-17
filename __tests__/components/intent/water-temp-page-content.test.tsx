import { getWaterTempSourceLabel } from "@/lib/utils/water-temp-source";

describe("water temperature source copy", () => {
  it.each([
    ["ndbc", "From a NOAA buoy near San Diego"],
    ["ioos", "From a water sensor near Big Jetty"],
    ["coops", "From a NOAA station near San Diego"],
    ["latitude", "Seasonal estimate, no sensor nearby"],
    [null, "Source not on record"],
  ] as const)("describes %s accurately", (source, expected) => {
    expect(getWaterTempSourceLabel({ source, cityName: "San Diego", beachName: "Big Jetty" }).line).toBe(expected);
  });
});
