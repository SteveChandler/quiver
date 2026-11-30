import fs from "node:fs";
import path from "node:path";

import { isRecord } from "@/lib/utils/guards";

// The private copies that the shared guard replaced. Each return statement is
// byte for byte; only the function names change. Each variant on main is here once.
function legacyTypeofFirst(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function legacyNullFirst(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function legacyRawParam(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw);
}
function legacySingleQuote(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
type RecordValue = Record<string, unknown>;
function legacyRecordValueAlias(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
// Kept in lib/monitoring/sentry-config.ts and scripts/seo/gsc-refresh.ts.
function arrayAcceptingCopy(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const LEGACY_COPIES: ReadonlyArray<[string, (value: unknown) => boolean]> = [
  ["typeof-first", legacyTypeofFirst],
  ["null-first", legacyNullFirst],
  ["raw param", legacyRawParam],
  ["single quote", legacySingleQuote],
  ["RecordValue alias", legacyRecordValueAlias],
];

class Swell {
  heightFt = 4;
}

const SCALARS: unknown[] = [
  null,
  undefined,
  0,
  -0,
  1.5,
  NaN,
  Infinity,
  -Infinity,
  BigInt(10),
  "",
  "swell",
  true,
  false,
  Symbol("tide"),
  [],
  [1, { a: 1 }],
  new Array(3),
  {},
  { heightFt: 4 },
  Object.create(null),
  new Swell(),
  new Date("2026-11-30T12:00:00Z"),
  new Map([["k", 1]]),
  new Set([1]),
  /swell/,
  new Error("boom"),
  Promise.resolve(1),
  new Uint8Array(2),
  () => 1,
  function named() {},
  Swell,
  new Number(1),
  new String("s"),
  new Boolean(false),
  Object(Symbol("boxed")),
  new Proxy({ a: 1 }, {}),
  new Proxy([1], {}),
  JSON.parse('{"windKts":12,"direction":"offshore"}'),
  { conditions: { minHeightFt: 3, maxWindKts: 10 }, beachIds: ["b1"] },
];

const FIXTURES = [
  "__tests__/fixtures/current-forecast-contract-v1.json",
  "__tests__/fixtures/ndbc-wave-stations/buoy-pages/beach-buoy-response.json",
  "__tests__/fixtures/swell-watch-provisional-policy.json",
  "__tests__/fixtures/swell-watch-retained-20260913/hatteras-20260913T1200Z.json",
];

function collectNested(value: unknown, out: unknown[]): unknown[] {
  out.push(value);
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) collectNested(child, out);
  }
  return out;
}

const FIXTURE_VALUES = FIXTURES.flatMap((file) =>
  collectNested(
    JSON.parse(fs.readFileSync(path.join(process.cwd(), file), "utf8")),
    [],
  ),
);

const INPUTS = [...SCALARS, ...FIXTURE_VALUES];

describe("isRecord", () => {
  it("reads a wide set of real fixture values", () => {
    expect(FIXTURE_VALUES.some((value) => isRecord(value))).toBe(true);
    expect(FIXTURE_VALUES.some((value) => Array.isArray(value))).toBe(true);
    expect(FIXTURE_VALUES.some((value) => value === null)).toBe(true);
  });

  it.each(LEGACY_COPIES)(
    "gives the same result as the %s copy for every input",
    (_name, legacy) => {
      for (const input of INPUTS) {
        expect(isRecord(input)).toBe(legacy(input));
      }
    },
  );

  it("differs from the array-accepting copy only on arrays", () => {
    const arrays = INPUTS.filter((input) => Array.isArray(input));
    const others = INPUTS.filter((input) => !Array.isArray(input));
    expect(arrays.length).toBeGreaterThan(3);
    for (const input of arrays) {
      expect(isRecord(input)).toBe(false);
      expect(arrayAcceptingCopy(input)).toBe(true);
    }
    for (const input of others) {
      expect(isRecord(input)).toBe(arrayAcceptingCopy(input));
    }
  });
});
