import { getExpiredForecastWindow } from "@/lib/utils/forecast-window-param";

const now = Date.parse("2026-11-30T18:00:00Z");
const timezone = "America/Los_Angeles";
const past = "2026-11-29T00:00:00Z";
const earlierToday = "2026-11-30T16:00:00Z";

describe("expired forecast window parameters", () => {
  it.each([
    ["2026-11-29T20:00:00Z", "2026-11-29T22:00:00Z", 20],
    [earlierToday, "2026-11-30T17:00:00Z", 1],
    [past, undefined, 42],
  ])("recovers %s through %s using the server snapshot", (window, windowEnd, hoursPast) => {
    expect(getExpiredForecastWindow({ window, windowEnd }, timezone, now)).toEqual({
      start: window,
      end: windowEnd ?? null,
      today: "2026-11-30",
      timezone,
      hoursPast,
    });
  });

  it.each([
    ["an earlier start today", { window: earlierToday }],
    ["an end at the snapshot", { window: earlierToday, windowEnd: "2026-11-30T18:00:00Z" }],
    ["a window still open", { window: earlierToday, windowEnd: "2026-11-30T20:00:00Z" }],
    ["a future window", { window: "2026-12-01T18:00:00Z", windowEnd: "2026-12-01T20:00:00Z" }],
    ["an explicit day pick", { date: "2026-11-28", window: past }],
    ["a malformed start", { window: "bad", windowEnd: "2026-11-29T02:00:00Z" }],
    ["a malformed end", { window: past, windowEnd: "bad" }],
    ["a reversed interval", { window: past, windowEnd: "2026-11-28T23:00:00Z" }],
    ["an equal interval", { window: past, windowEnd: past }],
  ])("keeps existing navigation for %s", (_name, params) => {
    expect(getExpiredForecastWindow(params, timezone, now)).toBeNull();
  });

  it.each([
    ["America/Los_Angeles", "2026-11-30T08:30:00Z", "2026-11-30T07:30:00Z", "2026-11-30"],
    ["Pacific/Auckland", "2026-11-29T11:30:00Z", "2026-11-29T10:30:00Z", "2026-11-30"],
  ])("uses the local day across UTC rollover in %s", (zone, snapshot, start, today) => {
    expect(getExpiredForecastWindow({ window: start }, zone, Date.parse(snapshot)))
      .toMatchObject({ today, hoursPast: 1 });
  });
});
