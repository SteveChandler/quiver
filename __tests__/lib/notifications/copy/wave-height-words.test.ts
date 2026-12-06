import fixture from "@/__tests__/fixtures/wave-height-words.fixture.json";
import { heightWordForFt, heightWordForRange } from "@/lib/notifications/copy/daily-call-body";
import { formatWaveHeightRange } from "@/lib/formatters/surf-data";

// The same fixture runs in quiver-native (src/lib/__tests__/wave-height-words.test.ts), so the push
// and the screen it opens name one band.
describe("shared wave height words", () => {
  it.each(fixture.byFt)("$ft ft reads $range, $word", ({ ft, range, word }) => {
    const shown = formatWaveHeightRange(ft).replace("-", "–").replace(/ft$/, " ft");
    expect(shown).toBe(range);
    expect(heightWordForFt(ft)).toBe(word);
  });

  it.each(fixture.byRange)("$range reads $word", ({ range, ft, word }) => {
    expect(heightWordForRange(range, ft)).toBe(word);
  });
});
