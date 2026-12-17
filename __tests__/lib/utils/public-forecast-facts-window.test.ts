import { selectPublicDecisionWindow } from "@/lib/utils/public-forecast-facts";

const report = { bestWindowStart: "2026-12-01T16:00:00Z", bestWindowEnd: "2026-12-01T19:00:00Z" };

describe("selectPublicDecisionWindow", () => {
  it("returns the display pair when both ends exist", () => {
    expect(selectPublicDecisionWindow(
      { displayWindowStart: "2026-12-01T16:30:00Z", displayWindowEnd: "2026-12-01T18:30:00Z" },
      report,
    )).toEqual({ start: "2026-12-01T16:30:00Z", end: "2026-12-01T18:30:00Z" });
  });

  it("never pairs a display start with a raw end", () => {
    expect(selectPublicDecisionWindow(
      { displayWindowStart: "2026-12-01T16:30:00Z", displayWindowEnd: null },
      report,
    )).toEqual({ start: report.bestWindowStart, end: report.bestWindowEnd });
  });

  it("returns an empty pair with no context and no report", () => {
    expect(selectPublicDecisionWindow(null, null)).toEqual({ start: null, end: null });
  });
});
