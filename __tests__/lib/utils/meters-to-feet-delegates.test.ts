import { metersToFeetRounded } from "@/lib/buoy-pages/format";
import { metersToFeetString } from "@/lib/formatters/surf-data";

// Pins the outputs of the pre-dedupe formulas so a change to the shared helper cannot shift them.
const LEGACY_FACTOR = 3.28084;
const legacyRounded = (meters: number): number => Math.round(meters * LEGACY_FACTOR * 10) / 10;

const SAMPLES: number[] = [
  0, -0, 0.01, 0.015, 0.0152, 0.15, 0.3048, 0.5, 1, 1.23456, 2.5, 3.048, 9.99,
  -0.5, -1.2345, 1e-9, 123.456, Number.NaN, Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
];

describe("metersToFeet delegates keep their legacy outputs", () => {
  it.each(SAMPLES)("metersToFeetRounded(%p)", (meters) => {
    expect(Object.is(metersToFeetRounded(meters), legacyRounded(meters))).toBe(true);
  });

  it.each(SAMPLES)("metersToFeetString(%p)", (meters) => {
    expect(metersToFeetString(meters)).toBe(`${legacyRounded(meters)} ft`);
  });

  it("matches the legacy formula across a dense sweep", () => {
    for (let centimeters = -500; centimeters <= 1500; centimeters += 1) {
      const meters = centimeters / 100;
      expect(Object.is(metersToFeetRounded(meters), legacyRounded(meters))).toBe(true);
      expect(metersToFeetString(meters)).toBe(`${legacyRounded(meters)} ft`);
    }
  });
});
