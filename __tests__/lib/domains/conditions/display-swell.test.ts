import fixture from "@/__tests__/fixtures/display-swell-parity.json";
import {
  beachDisplaySwellWindow,
  displaySwellPeriodSeconds,
  formatDisplaySwellPeriod,
  resolveDisplaySwell,
} from "@/lib/domains/conditions/display-swell";

describe("formatDisplaySwellPeriod", () => {
  it.each([
    [null, null],
    [Number.NaN, null],
    [Number.POSITIVE_INFINITY, null],
    [0, null],
    [-1, null],
    [9, "9s"],
    [6.9, "6.9s"],
    [6.85, "6.9s"],
  ])("formats %p as %p", (periodSeconds, expected) => {
    expect(formatDisplaySwellPeriod(periodSeconds)).toBe(expected);
  });
});

describe("resolveDisplaySwell", () => {
  it.each(fixture.cases)("$name", ({ row, window, expected }) => {
    const result = resolveDisplaySwell(row, window);

    expect({
      ...result,
      heightFt:
        result.heightFt == null ? null : Number(result.heightFt.toFixed(3)),
    }).toEqual(expected);
  });
});

describe("displaySwellPeriodSeconds", () => {
  // La Jolla Shores, Sun Dec 6 07:00 PST: the peak column says 14s; the app shows the 9s WNW windswell.
  const ljs = {
    wave_height: "3.9 ft", wave_period: "14s", wave_direction: "W",
    swell_1_height: "2 ft", swell_1_period: "9s", swell_1_direction: "WNW",
  };
  const westWindow = { swell_window_center_deg: 270, swell_window_halfwidth_deg: 60 };

  it("names the display swell's period, not the raw wave_period", () => {
    expect(displaySwellPeriodSeconds(ljs, westWindow)).toBe(9);
  });

  it("still resolves for a beach with no swell window", () => {
    expect(beachDisplaySwellWindow({ swell_window_center_deg: null, swell_window_halfwidth_deg: 60 })).toBeNull();
    expect(beachDisplaySwellWindow({ swell_window_center_deg: Number.NaN, swell_window_halfwidth_deg: 60 })).toBeNull();
    expect(displaySwellPeriodSeconds(ljs, {})).toBe(9);
  });

  it("falls back to the raw wave_period when the row has no swell_1 fields", () => {
    expect(displaySwellPeriodSeconds({ wave_height: "3.9", wave_period: "14", wave_direction: "W" }, westWindow)).toBe(14);
  });
});
