import {
  buildTodayWindowLine,
  isBoundedWindow,
  isWindowOutranked,
  ratingExpired,
  reasonForLine,
  windowReason,
  windowTiming,
  type TodayWindowInput,
} from "@/lib/utils/today-window-line";

// December 2026 is PST (UTC-8): the window is 11:15 AM-1:45 PM.
const base: TodayWindowInput = {
  windowStart: "2026-12-23T19:15:00Z",
  windowEnd: "2026-12-23T21:45:00Z",
  windowLabel: "FAIR",
  presentLabel: "FAIR",
  timezone: "America/Los_Angeles",
  nowMs: Date.parse("2026-12-23T18:00:00Z"),
};
const text = (overrides: Partial<TodayWindowInput>): string | null => buildTodayWindowLine({ ...base, ...overrides })?.text ?? null;
const at = (iso: string): number => Date.parse(iso);

describe("the rating cutoff", () => {
  const windowStart = "2026-12-24T20:15:00Z";
  const windowEnd = "2026-12-24T21:30:00Z";
  const currentConditionsEnd = "2026-12-24T21:40:00.501Z";

  it("refreshes at the displayed end and expires at the unrounded tide exit only", () => {
    const timing = windowTiming({ windowStart, windowEnd, displayEndReason: "tide", currentConditionsEnd });
    expect(timing.end).toBe(at(windowEnd));
    expect(timing.cutoff).toBe(at(currentConditionsEnd));
    expect(ratingExpired(timing, at(currentConditionsEnd) - 1, windowStart)).toBe(false);
    expect(ratingExpired(timing, at(currentConditionsEnd), windowStart)).toBe(true);
    expect(ratingExpired(timing, at(currentConditionsEnd), windowStart, true)).toBe(false);
  });

  it("keeps the display limit for wind and an unknown tide exit", () => {
    const wind = windowTiming({ windowStart, windowEnd, displayEndReason: "wind", currentConditionsEnd });
    expect(wind.cutoff).toBe(at(windowEnd));
    expect(wind.cause).toBe("wind");
    const tide = windowTiming({ windowStart, windowEnd, displayEndReason: "tide" });
    expect(tide.cutoff).toBe(at(windowEnd));
    expect(tide.cause).toBe("tide");
  });

  it("does not erase a later daily window when a present tide pass closes", () => {
    const timing = windowTiming({ windowStart: "2026-12-24T22:00:00Z", windowEnd: "2026-12-24T23:30:00Z", currentConditionsEnd });
    expect(ratingExpired(timing, at(currentConditionsEnd), windowStart)).toBe(false);
  });
});

describe("buildTodayWindowLine", () => {
  it("names the window before it opens, with its own rating only when that differs", () => {
    expect(text({})).toBe("BEST 11:15 AM–1:45 PM");
    expect(text({ windowLabel: "GOOD" })).toBe("BEST 11:15 AM–1:45 PM · GOOD");
    expect(text({ presentLabel: null })).toBe("BEST 11:15 AM–1:45 PM");
  });

  it("counts down inside the window, and stops at its end", () => {
    expect(text({ nowMs: at("2026-12-23T19:15:00Z") })).toBe("Now until 1:45 PM · 2 h 30 min left");
    expect(text({ nowMs: at("2026-12-23T19:45:00Z") })).toBe("Now until 1:45 PM · 2 h left");
    expect(text({ nowMs: at("2026-12-23T21:44:50Z") })).toBe("Now until 1:45 PM · 1 min left");
    expect(text({ nowMs: at("2026-12-23T21:45:00Z") })).toBe("Now");
  });

  it("gives an approximate end for a stale source only while the window is open", () => {
    const stale = { isSourceStale: true, displayEndReason: "wind" } as const;
    expect(text(stale)).toBe("BEST 11:15 AM–1:45 PM");
    expect(text({ ...stale, nowMs: at("2026-12-23T19:45:00Z") })).toBe("Now until about 1:45 PM");
    expect(text({ ...stale, nowMs: at("2026-12-23T21:45:00Z") })).toBe("Now");
  });

  it("gives an approximate end at the 3 PM forecast handoff, with no minute countdown", () => {
    const line = text({
      windowStart: "2026-12-24T21:00:00Z", windowEnd: "2026-12-24T23:00:00Z",
      displayEndReason: "forecast", nowMs: at("2026-12-24T22:37:00Z"),
    });
    expect(line).toBe("Now until about 3:00 PM");
  });

  it("counts nothing down on a skip", () => {
    expect(text({ isSkip: true, nowMs: at("2026-12-23T20:00:00Z") })).toBe("Now");
  });

  it("never names a skip window", () => {
    expect(text({ isWindowSkip: true })).toBe("Now");
    expect(text({ isWindowSkip: true, nowMs: at("2026-12-23T20:00:00Z") })).toBe("Now");
    expect(text({ isWindowSkip: true, isTomorrow: true })).toBeNull();
  });

  it("does not name a window that rates below the present hour, or that has no rating to compare", () => {
    expect(text({ presentLabel: "GOOD" })).toBe("Now");
    expect(text({ windowLabel: null })).toBe("Now");
    expect(isWindowOutranked("GOOD", "FAIR")).toBe(false);
  });

  it("does not print a raw window, which can run to last light", () => {
    // Pipes on 2026-12-23: 7:15 AM to last light, 5:08 PM.
    const raw = { windowStart: "2026-12-23T15:15:00Z", windowEnd: "2026-12-24T01:08:00Z" };
    expect(text(raw)).toBe("Now");
    expect(text({ ...raw, nowMs: at("2026-12-23T18:00:00Z") })).toBe("Now");
    expect(isBoundedWindow(raw.windowStart, raw.windowEnd)).toBe(false);
    expect(isBoundedWindow(base.windowStart, base.windowEnd)).toBe(true);
  });

  it.each([
    [{ windowStart: null }], [{ windowEnd: null }], [{ windowStart: "x" }], [{ windowEnd: base.windowStart }],
    [{ windowStart: "2026-12-24T19:15:00Z", windowEnd: "2026-12-24T21:45:00Z" }],
  ])("says Now alone with no usable window today: %o", (overrides) => {
    expect(text(overrides)).toBe("Now");
  });

  it("names tomorrow's window, and never says Now on a tomorrow call", () => {
    const tomorrow = { isTomorrow: true, windowStart: "2026-12-24T19:15:00Z", windowEnd: "2026-12-24T21:45:00Z" };
    expect(text(tomorrow)).toBe("BEST 11:15 AM–1:45 PM");
    expect(text({ isTomorrow: true, windowStart: null })).toBeNull();
  });
});

describe("windowReason", () => {
  it.each([
    ["Size is there, but onshore wind hurts shape.", "Size is there, but onshore wind hurts shape."],
    ["Clean offshore + rising tide with 3.4 ft swell energy.", "Clean offshore + rising tide."],
    ["Rideable 2-3 ft surf — keep an eye on conditions.", "Rideable — keep an eye on conditions."],
    ["Clean near St. Augustine. More after.", "Clean near St. Augustine."],
    ["Not enough rated sessions at this kind of break yet. Rate one here and this gets personal.", null],
    ["We know what you tend to avoid. Rate a few good sessions to sharpen your match. Clean offshore.", "Clean offshore."],
    ["", null],
    [null, null],
  ])("keeps one conditions sentence from %p", (sentence, expected) => {
    expect(windowReason(sentence)).toBe(expected);
  });

  it("explains a named window or a skip, never a bare Now", () => {
    const now = { phase: "now", text: "Now" } as const;
    expect(reasonForLine({ phase: "best", text: "BEST" }, "Clean offshore.", false)).toBe("Clean offshore.");
    expect(reasonForLine(now, "Clean offshore.", false)).toBeNull();
    expect(reasonForLine(now, "Above the beginner limit of 3 ft.", true)).toBe("Above the beginner limit of 3 ft.");
  });
});
