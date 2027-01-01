import { isPublicWindowUnnamed, selectPublicDecisionWindow } from "@/lib/utils/public-forecast-facts";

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
      { bestWindowStart: "2026-12-01T16:00:00Z", bestWindowEnd: "2026-12-01T18:30:00Z" },
    )).toEqual({ start: "2026-12-01T16:00:00Z", end: "2026-12-01T18:30:00Z" });
  });

  it("gives no window when only raw bounds longer than a band exist: they can run to last light", () => {
    expect(selectPublicDecisionWindow({ displayWindowStart: null, displayWindowEnd: null }, report))
      .toEqual({ start: null, end: null });
  });

  it("returns an empty pair with no context and no report", () => {
    expect(selectPublicDecisionWindow(null, null)).toEqual({ start: null, end: null });
  });
});

it("leaves a skip window, and one below the present hour, unnamed", () => {
  const good = { verdict: "YES", score: 78 } as const;
  const fair = { verdict: "MAYBE", score: 58 } as const;
  const skip = { verdict: "NO", score: 30 } as const;
  expect(isPublicWindowUnnamed(skip)).toBe(true);
  expect(isPublicWindowUnnamed({ ...skip, present: skip })).toBe(true);
  expect(isPublicWindowUnnamed({ ...fair, present: good })).toBe(true);
  expect(isPublicWindowUnnamed({ ...good, present: fair })).toBe(false);
  expect(isPublicWindowUnnamed(good)).toBe(false);
});
