import { forecastWaveHeightRangeLabel } from "@/lib/formatters/forecast-wave-height-range";

describe("forecastWaveHeightRangeLabel", () => {
  it.each([
    ["3.7 ft", "3-4 ft"],
    ["3.7", "3-4 ft"],
    [3.7, "3-4 ft"],
    ["5.1 ft", "5-6 ft"],
    ["3 ft", "2-3 ft"],
    ["0", "0-1 ft"],
  ])("brackets %p as %p", (value, label) => {
    expect(forecastWaveHeightRangeLabel(value)).toBe(label);
  });

  it.each(["1-2ft", "4 - 6 ft", "Unknown", "Flat", "", null, undefined, Number.NaN])("gives null for %p", (value) => {
    expect(forecastWaveHeightRangeLabel(value)).toBeNull();
  });
});
