import fs from "fs";
import path from "path";
import { classifyWindDirection } from "@/app/embed/surf-terminal/[slug]/data-transform";
import { angularDistance as alertsAngularDistance } from "@/lib/alerts/degree-utils";
import { angularDistance as climatologyAngularDistance, classifyWind } from "@/lib/climatology/stats";
import { angleDifference, CARDINAL_TO_DEGREES } from "@/lib/domains/shared/angle-utils";
import type { HourInputs } from "@/lib/surf/scoring";

// Frozen copies of the local shortest-arc bodies that now call angleDifference.
// Rounding may differ in the last bits; no decision at a caller threshold may change
// for the inputs that each caller can receive.

const norm = (deg: number): number => ((deg % 360) + 360) % 360;

/** lib/alerts/degree-utils angularDistance (same body as angleDifference). */
function legacyAlerts(a: number, b: number): number {
  const diff = Math.abs(norm(a) - norm(b));
  return diff > 180 ? 360 - diff : diff;
}

/** lib/services/discovery/break-behavior-score angularDistance. */
function legacyBreakBehavior(a: number, b: number): number {
  const diff = Math.abs(norm(a) - norm(b));
  return Math.min(diff, 360 - diff);
}

/** lib/climatology/stats angularDistance. */
function legacyClimatology(a: number, b: number): number {
  const diff = (((a - b) % 360) + 360) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/** lib/services/forecast/hourly-bridge angularDistance. */
function legacyHourlyBridge(a: number, b: number): number {
  const delta = Math.abs((((a - b) % 360) + 360) % 360);
  return Math.min(delta, 360 - delta);
}

/** lib/surf/scoring angularDistance. */
function legacySurfScoring(aDeg: number, bDeg: number): number {
  const a = norm(aDeg);
  const b = norm(bDeg);
  return Math.abs(((a - b + 540) % 360) - 180);
}

/** app/embed/surf-terminal/[slug]/data-transform angleDifference. */
function legacyEmbed(a: number, b: number): number {
  let diff = Math.abs(a - b) % 360;
  if (diff > 180) diff = 360 - diff;
  return diff;
}

/** Old climatology classifyWind, with its old angle. */
function legacyClassifyWind(dirDeg: number, shoreNormalDeg: number): "onshore" | "offshore" | "cross" {
  const fromNormal = legacyClimatology(dirDeg, shoreNormalDeg);
  if (fromNormal <= 67.5) return "onshore";
  if (fromNormal >= 180 - 67.5) return "offshore";
  return "cross";
}

/** Old embed classifyWindDirection, with its old angle. */
function legacyClassifyWindDirection(windDeg: number, offshoreDeg: number, tolerance: number): string {
  if (legacyEmbed(windDeg, offshoreDeg) <= tolerance) return "offshore";
  if (legacyEmbed(windDeg, (offshoreDeg + 180) % 360) <= tolerance) return "onshore";
  return "cross-shore";
}

/**
 * True when a multiple of 0.5 lies between the two results. Every caller threshold
 * (45, 67.5, 112.5, integer tolerances, half-integer window edges) is such a multiple,
 * so any `<`, `<=`, `>` or `>=` decision can change only when this is true.
 */
function crossesHalfDegree(x: number, y: number): boolean {
  if (x === y) return false;
  const lo = Math.min(x, y);
  const hi = Math.max(x, y);
  return Math.floor(2 * hi) >= 2 * lo;
}

// ---------------------------------------------------------------------------
// Real direction values from committed fixtures
// ---------------------------------------------------------------------------

const ROOT = process.cwd();
const DIRECTION_KEYS = new Set([
  "directionDeg",
  "centerDeg",
  "aspect_deg",
  "swell_window_min_deg",
  "swell_window_max_deg",
  "swell_window_center_deg",
  "swellWindowCenterDeg",
  "wind_offshore_deg",
  "wind_direction_deg",
  "wave_direction",
  "wave_direction_om",
  "swell_direction_om",
  "swell_wave_direction",
  "secondary_swell_wave_direction",
  "wind_wave_direction",
  "meanWaveDirectionDeg",
  "swellDirectionDeg",
  "windWaveDirectionDeg",
  "shoreNormalDeg",
]);
const JSON_FIXTURES = [
  "__tests__/fixtures/display-swell-parity.json",
  "__tests__/fixtures/grandview-crossing-swells-20260911.json",
  "__tests__/fixtures/ndbc-wave-stations/buoy-pages/beach-buoy-response.json",
  "__tests__/fixtures/ndbc-wave-stations/buoy-pages/open-meteo-46086.json",
  "__tests__/fixtures/ndbc-wave-stations/buoy-pages/open-meteo-46225.json",
  "__tests__/fixtures/ponto-now-20260923.json",
  "__tests__/fixtures/swell-watch-retained-20260913/hatteras-20260913T1200Z.json",
  "__tests__/fixtures/swell-watch-retained-20260913/waikiki-20260913T1200Z.json",
  "__tests__/fixtures/swell-watch-retained-20260916/hatteras-20260916T00Z.json",
  "__tests__/fixtures/swell-watch-retained-20260917/hatteras-20260917T12Z.json",
  "__tests__/fixtures/tide-swing-20261027.json",
  "__tests__/fixtures/wave-source-weekend-2026-09-03.json",
  "__tests__/fixtures/week-scout-contract-v1.json",
  "__tests__/lib/utils/__fixtures__/ecmwf-hybrid-replay-golden.json",
  "lib/data/surf-climatology/cocoa-beach.json",
  "lib/data/surf-climatology/newport-beach.json",
  "scripts/__fixtures__/model-seam-fixtures.json",
  "scripts/__fixtures__/shoaling-regression-fixtures.json",
];
/** NDBC realtime files: WDIR and MWD columns (degrees true). */
const NDBC_FIXTURES = [
  "__tests__/fixtures/ndbc-wave-stations/46086.txt",
  "__tests__/fixtures/ndbc-wave-stations/46146.txt",
  "__tests__/fixtures/ndbc-wave-stations/buoy-pages/46086.txt",
  "__tests__/fixtures/ndbc-wave-stations/buoy-pages/46225.txt",
  "__tests__/fixtures/ndbc-wave-stations/46086.spec",
  "__tests__/fixtures/ndbc-wave-stations/46225.spec",
];

function collectJson(value: unknown, key: string | null, out: Set<number>): void {
  if (Array.isArray(value)) {
    value.forEach((item) => collectJson(item, key, out));
    return;
  }
  if (value && typeof value === "object") {
    Object.entries(value).forEach(([childKey, child]) => collectJson(child, childKey, out));
    return;
  }
  if (typeof value === "number" && key !== null && DIRECTION_KEYS.has(key) && Number.isFinite(value)) out.add(value);
}

function collectNdbc(text: string, out: Set<number>): void {
  const lines = text.split("\n");
  const header = lines[0].replace(/^#/, "").trim().split(/\s+/);
  const columns = ["WDIR", "MWD"].map((name) => header.indexOf(name)).filter((index) => index >= 0);
  for (const line of lines.slice(2)) {
    const cells = line.trim().split(/\s+/);
    for (const index of columns) {
      const value = Number(cells[index]);
      if (cells[index] !== undefined && cells[index] !== "MM" && Number.isFinite(value)) out.add(value);
    }
  }
}

function realDirections(): number[] {
  const out = new Set<number>(Object.values(CARDINAL_TO_DEGREES));
  for (const file of JSON_FIXTURES) collectJson(JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8")), null, out);
  for (const file of NDBC_FIXTURES) collectNdbc(fs.readFileSync(path.join(ROOT, file), "utf8"), out);
  return [...out].sort((a, b) => a - b);
}

const REAL = realDirections();
const INTEGERS = Array.from({ length: 360 }, (_, index) => index);
const COMPASS = Object.values(CARDINAL_TO_DEGREES);

function steps(from: number, to: number, step: number): number[] {
  const count = Math.round((to - from) / step);
  return Array.from({ length: count }, (_, index) => Number((from + index * step).toFixed(6)));
}

/** Seeded atan2-style floats, like the climatology mean direction. */
function seededFloats(count: number): number[] {
  let seed = 7;
  return Array.from({ length: count }, () => {
    seed = (seed * 16807) % 2147483647;
    return ((Math.atan2(Math.sin(seed), Math.cos(seed)) * 180) / Math.PI + 360) % 360;
  });
}

interface Tally {
  pairs: number;
  changed: number;
  maxAbsDiff: number;
  decisionChanges: number;
}

function tally(legacy: (a: number, b: number) => number, left: number[], right: number[]): Tally {
  const result: Tally = { pairs: 0, changed: 0, maxAbsDiff: 0, decisionChanges: 0 };
  for (const a of left) {
    for (const b of right) {
      const before = legacy(a, b);
      const after = angleDifference(a, b);
      result.pairs += 1;
      if (Object.is(before, after)) continue;
      result.changed += 1;
      result.maxAbsDiff = Math.max(result.maxAbsDiff, Math.abs(before - after));
      if (crossesHalfDegree(before, after)) result.decisionChanges += 1;
    }
  }
  return result;
}

const LEGACY_COPIES: Array<[string, (a: number, b: number) => number]> = [
  ["alerts degree-utils", legacyAlerts],
  ["break-behavior-score", legacyBreakBehavior],
  ["climatology stats", legacyClimatology],
  ["hourly-bridge", legacyHourlyBridge],
  ["surf scoring", legacySurfScoring],
  ["embed data-transform", legacyEmbed],
];

describe("angleDifference replaces the local shortest-arc copies", () => {
  it("collects real directions from the committed fixtures", () => {
    expect(REAL.length).toBeGreaterThan(250);
  });

  it.each(LEGACY_COPIES)("%s: no decision changes on every pair of real fixture directions", (_name, legacy) => {
    const result = tally(legacy, REAL, REAL);
    expect(result.decisionChanges).toBe(0);
    expect(result.maxAbsDiff).toBeLessThanOrEqual(1.2e-13);
  });

  it("the alerts and break-behavior copies are bit-identical, special values included", () => {
    const specials = [Number.NaN, Infinity, -Infinity, -0, 0, 5e-324, -5e-324, 1e300, -1e300];
    const left = [...REAL, ...specials, ...steps(-720, 720, 0.1)];
    const right = [...REAL, ...specials, ...INTEGERS];
    for (const a of left) {
      for (const b of right) {
        const after = angleDifference(a, b);
        if (!Object.is(legacyAlerts(a, b), after) || !Object.is(legacyBreakBehavior(a, b), after)) {
          throw new Error(`bit difference at (${a}, ${b})`);
        }
      }
    }
    expect(alertsAngularDistance).toBe(angleDifference);
  });

  it("hourly-bridge: compass and whole-degree directions give bit-identical angles, so pairing cost is unchanged", () => {
    // Stored partition directions are compass text (getWaveDirectionText) or whole degrees.
    const domain = [...COMPASS, ...INTEGERS];
    let identical = 0;
    for (const a of domain) {
      for (const b of domain) {
        if (Object.is(legacyHourlyBridge(a, b), angleDifference(a, b))) identical += 1;
      }
    }
    expect(identical).toBe(domain.length ** 2);
  });

  it("climatology: classifyWind gives the same class against whole-degree shore normals", () => {
    expect(climatologyAngularDistance).toBe(angleDifference);
    // Wind is whole degrees (NDBC, ASOS) or an atan2 mean; the shore normal is Math.round()ed.
    const winds = [...steps(-360, 720, 1), ...steps(0, 360, 0.01), ...seededFloats(20_000)];
    for (const normal of INTEGERS) {
      for (const wind of winds) {
        if (legacyClassifyWind(wind, normal) !== classifyWind(wind, 10, normal)) {
          throw new Error(`class changed at wind ${wind}, normal ${normal}`);
        }
      }
    }
  });

  it("embed data-transform: classifyWindDirection is unchanged for whole-degree offshore and tolerance", () => {
    // Offshore and tolerance come from smallint beach columns through resolveWindOrientation.
    const winds = steps(0, 360, 0.1);
    const tolerances = [0, 22, 30, 45, 60, 90];
    for (let offshore = 0; offshore < 360; offshore += 3) {
      for (const tolerance of tolerances) {
        for (const wind of winds) {
          if (legacyClassifyWindDirection(wind, offshore, tolerance) !== classifyWindDirection(wind, offshore, tolerance)) {
            throw new Error(`class changed at wind ${wind}, offshore ${offshore}, tolerance ${tolerance}`);
          }
        }
      }
    }
    const result = tally(legacyEmbed, steps(-360, 720, 0.1), INTEGERS);
    expect(result.decisionChanges).toBe(0);
  });

  it("decimal directions against whole degrees never cross a half-degree threshold", () => {
    const decimals = [...steps(-360, 720, 0.1), ...steps(0, 90, 0.01)];
    for (const [name, legacy] of LEGACY_COPIES) {
      const result = tally(legacy, decimals, INTEGERS);
      if (result.decisionChanges !== 0) throw new Error(`${name}: ${result.decisionChanges} decision changes`);
      expect(result.maxAbsDiff).toBeLessThanOrEqual(1.2e-13);
    }
  });

  it("surf scoring: computeHourScoreBreakdown gives the same total and scores within 1e-15", () => {
    const load = (angle: (a: number, b: number) => number): typeof import("@/lib/surf/scoring") => {
      let loaded: typeof import("@/lib/surf/scoring") | undefined;
      jest.isolateModules(() => {
        jest.doMock("@/lib/domains/shared/angle-utils", () => ({
          ...jest.requireActual("@/lib/domains/shared/angle-utils"),
          angleDifference: angle,
        }));
        loaded = require("@/lib/surf/scoring");
      });
      jest.dontMock("@/lib/domains/shared/angle-utils");
      return loaded!;
    };
    const before = load(legacySurfScoring).computeHourScoreBreakdown;
    const after = load(angleDifference).computeHourScoreBreakdown;
    const windows: Array<[number, number]> = [[135, 10], [115, 325], [145, 335], [75, 315], [150, 20], [180, 270], [200, 200]];
    let compared = 0;
    for (let offshore = 0; offshore < 360; offshore += 5) {
      for (const [min, max] of windows) {
        for (let tenth = 0; tenth < 3600; tenth += 7) {
          const direction = tenth / 10;
          const input: HourInputs = {
            waveDirectionDeg: direction,
            wavePeriodS: 12,
            windDirectionDeg: direction,
            windSpeedMs: 4,
            tideHeightM: 0.6,
            params: {
              windOffshoreDeg: offshore,
              windCrossOkKts: 15,
              swellWindowMinDeg: min,
              swellWindowMaxDeg: max,
              tidePreferredFtMin: 0.5,
              tidePreferredFtMax: 3.5,
            },
          };
          const old = before(input);
          const next = after(input);
          compared += 1;
          if (old.total0to100 !== next.total0to100) throw new Error(`total changed at ${JSON.stringify(input)}`);
          if (Math.abs(old.windScore - next.windScore) > 1e-15 || Math.abs(old.swellDirScore - next.swellDirScore) > 1e-15) {
            throw new Error(`score moved at ${JSON.stringify(input)}`);
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(70_000);
  });

  it("two decimal directions can still tie-break differently (out of every moved caller's input domain)", () => {
    // Pins the residual: both operands non-dyadic decimals, e.g. (0.3, 315.3) at 45 degrees.
    expect(legacyHourlyBridge(0.3, 315.3)).toBe(45);
    expect(angleDifference(0.3, 315.3)).toBeGreaterThan(45);
    const result = tally(legacyClimatology, steps(0, 36, 0.1), steps(0, 360, 0.1));
    expect(result.decisionChanges).toBeGreaterThan(0);
  });
});
