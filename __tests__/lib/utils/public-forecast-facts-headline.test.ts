import { selectPublicHeadlineWaveHeight } from "@/lib/utils/public-forecast-facts";

describe("selectPublicHeadlineWaveHeight", () => {
  it("prints the context's range label first", () => {
    expect(selectPublicHeadlineWaveHeight(
      { waveHeightRangeLabel: "3-4 ft", waveHeight: "3.7 ft" },
      { waveHeight: "5.1 ft" },
    )).toBe("3-4 ft");
  });

  it("brackets the report height when there is no context", () => {
    expect(selectPublicHeadlineWaveHeight(null, { waveHeight: "5.1 ft" })).toBe("5-6 ft");
  });

  it("brackets the context height when the context has no range label", () => {
    expect(selectPublicHeadlineWaveHeight(
      { waveHeightRangeLabel: null, waveHeight: "4.2 ft" },
      { waveHeight: "5.1 ft" },
    )).toBe("4-5 ft");
  });

  it("keeps a height word it cannot bracket and a range that is already printed", () => {
    expect(selectPublicHeadlineWaveHeight(null, { waveHeight: "Flat" })).toBe("Flat");
    expect(selectPublicHeadlineWaveHeight(null, { waveHeight: "1-2ft" })).toBe("1-2ft");
  });

  it("gives null with no height anywhere", () => {
    expect(selectPublicHeadlineWaveHeight(null, null)).toBeNull();
    expect(selectPublicHeadlineWaveHeight({ waveHeightRangeLabel: null, waveHeight: null }, { waveHeight: null })).toBeNull();
  });
});
