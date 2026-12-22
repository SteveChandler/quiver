import { weekendVerdictForScore } from "@/app/api/og/weekend-wave-check/verdict";
import { scoreLabel } from "@/lib/utils/score-color-utils";

describe("weekend wave check verdict", () => {
  it.each([
    [39, "Skip"],
    [40, "Maybe"],
    [54, "Maybe"],
    [55, "Maybe"],
    [65, "Maybe"],
    [69, "Maybe"],
    [70, "Go"],
    [85, "Go"],
  ] as const)("score %d reads %s", (score, verdict) => {
    expect(weekendVerdictForScore(score)).toBe(verdict);
  });

  it("reads Go exactly where the shared score label reads GOOD", () => {
    for (let score = 0; score <= 100; score += 1) {
      const good = scoreLabel(score) === "GOOD" || scoreLabel(score) === "EPIC";
      expect(weekendVerdictForScore(score) === "Go").toBe(good);
    }
  });
});
