import fixture from "@/__tests__/fixtures/display-swell-parity.json";
import {
  beachDisplaySwellWindow,
  displaySwellPeriodSeconds,
  formatDisplaySwellPeriod,
  resolveDisplaySwell,
} from "@/lib/domains/conditions/display-swell";
import { forecastToSnapshot } from "@/lib/domains/scoring/discovery-adapter";
import type { EnhancedForecastEntity } from "@/types/forecast";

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

describe("display swell and score read one partition (quiver#644)", () => {
  // PB Point, Mon Aug 31 morning: NOAA orders partitions by period, so swell_1 is the
  // 2 ft 14 s SSW groundswell under the 3 ft 7 s WNW windswell that drives the surf.
  const pbPoint = {
    forecast_at: "2026-08-31T15:00:00Z",
    data_source: "NOAA_NWS",
    wave_height: "1.9 ft", wave_period: "7s", wave_direction: "WNW",
    swell_1_height: "2 ft", swell_1_period: "14s", swell_1_direction: "SSW",
    swell_2_height: "3 ft", swell_2_period: "7s", swell_2_direction: "WNW",
    wind_wave_height: "2 ft", wind_wave_period: "5s", wind_wave_direction: "W",
    wind_speed: "5 mph", wind_direction: "W", tide_height: "2.0", tide_status: "Rising",
    confidence_score: 70,
  };

  it("names the swell the score reads", () => {
    const display = resolveDisplaySwell(pbPoint, { centerDeg: 257.5, halfwidthDeg: 77.5 });
    const snapshot = forecastToSnapshot(pbPoint as unknown as EnhancedForecastEntity);
    expect(display.periodSeconds).toBe(7);
    expect(display.periodSeconds).toBe(snapshot.primarySwell?.periodS);
    expect(display.directionDeg).toBe(snapshot.waveDirection);
    expect(display.heightFt).toBe(3);
  });

  it("names the 7s period on every period surface", () => {
    expect(displaySwellPeriodSeconds(pbPoint, { swell_window_center_deg: 257.5, swell_window_halfwidth_deg: 77.5 })).toBe(7);
  });
});
