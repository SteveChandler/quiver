import fixture from "@/__tests__/fixtures/wave-height-words.fixture.json";
import { heightWordForFt, heightWordForRange, rangeText } from "@/lib/notifications/copy/daily-call-body";

// The same fixture runs in quiver-native (src/lib/__tests__/wave-height-words.test.ts), so the push
// and the screen it opens name one band.
describe("shared wave height words", () => {
  it.each(fixture.byFt)("$ft ft reads $range, $word", ({ ft, range, word }) => {
    expect(rangeText(ft)).toBe(range);
    expect(heightWordForFt(ft)).toBe(word);
  });

  it.each(fixture.byRange)("$range reads $word", ({ range, ft, word }) => {
    expect(heightWordForRange(range, ft)).toBe(word);
  });

  it("reads Flat at or below zero", () => {
    expect(heightWordForFt(0)).toBe("Flat");
    expect(heightWordForFt(-1)).toBe("Flat");
  });

  it("takes the band from the range text the screen shows", () => {
    // A range that disagrees with the raw height still names the range's bands.
    expect(heightWordForRange("4–6 ft", 2)).toBe(heightWordForRange("4–6 ft", 5));
  });
});
