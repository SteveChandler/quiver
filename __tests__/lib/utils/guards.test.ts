import fs from "node:fs";
import path from "node:path";

import { asRecord, finiteNumberOrNull, isFiniteNumber, isRecord } from "@/lib/utils/guards";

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
  "__tests__/fixtures/tide-swing-20261027.json",
  "__tests__/fixtures/tide-swing-20261027-tides.json",
  "__tests__/fixtures/ponto-now-20260923.json",
  "__tests__/fixtures/grandview-crossing-swells-20260911.json",
  "__tests__/fixtures/display-swell-parity.json",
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

// The private finite-number copies that the shared guards replaced (2026-12-07).
// Each body is byte for byte; only the names change. Each variant on main is here once.
function legacyFiniteTernary(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function legacyFiniteTernarySingleQuote(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function legacyFiniteEarlyReturn(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}
function legacyFinitePredicate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
const legacyFiniteArrow = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const NUMERIC_EDGES: unknown[] = [
  0.1 + 0.2,
  Number.MIN_VALUE,
  -Number.MIN_VALUE,
  Number.MAX_VALUE,
  Number.MAX_SAFE_INTEGER + 2,
  Number.EPSILON,
  "3ft",
  "4.2",
  " 5 ",
  "NaN",
  "Infinity",
  [5],
  { valueOf: () => 3 },
];

describe("finite-number guards", () => {
  const inputs = [...INPUTS, ...NUMERIC_EDGES];

  it("reads many real finite numbers from the fixtures", () => {
    const finiteValues = FIXTURE_VALUES.filter((value) => typeof value === "number" && Number.isFinite(value));
    expect(finiteValues.length).toBeGreaterThan(200);
    expect(finiteValues.some((value) => !Number.isInteger(value))).toBe(true);
    expect(finiteValues.some((value) => (value as number) < 0)).toBe(true);
  });

  it.each([
    ["ternary", legacyFiniteTernary],
    ["ternary, single quote", (value: unknown) => legacyFiniteTernarySingleQuote(value as number | null | undefined)],
    ["early return", legacyFiniteEarlyReturn],
  ] as const)("finiteNumberOrNull returns the same value as the %s copy for every input", (_name, legacy) => {
    for (const input of inputs) {
      expect(Object.is(finiteNumberOrNull(input), legacy(input))).toBe(true);
    }
  });

  it.each([
    ["function", legacyFinitePredicate],
    ["arrow", legacyFiniteArrow],
  ] as const)("isFiniteNumber gives the same result as the %s copy for every input", (_name, legacy) => {
    for (const input of inputs) {
      expect(isFiniteNumber(input)).toBe(legacy(input));
    }
  });

  it("keeps -0 as -0 and does not parse strings", () => {
    expect(Object.is(finiteNumberOrNull(-0), -0)).toBe(true);
    expect(finiteNumberOrNull("4.2")).toBeNull();
    expect(isFiniteNumber("4.2")).toBe(false);
  });
});

function oldPreferenceRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  return value as Record<string, unknown>;
}

function oldSignupRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function oldNullableRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

describe("asRecord", () => {
  it.each([oldPreferenceRecord, oldSignupRecord])("matches %p for record identity", (oldRecord) => {
    for (const input of INPUTS) {
      const actual = asRecord(input);
      const expected = oldRecord(input);
      expect(actual === input).toBe(expected === input);
    }
  });

  it.each([oldPreferenceRecord, oldSignupRecord])("matches %p for fallback objects", (oldRecord) => {
    const rejected = INPUTS.filter((input) => oldRecord(input) !== input);
    for (const input of rejected) {
      const actual = asRecord(input);
      const expected = oldRecord(input);
      expect(Object.getPrototypeOf(actual)).toBe(Object.getPrototypeOf(expected));
      expect(Reflect.ownKeys(actual).length).toBe(Reflect.ownKeys(expected).length);
      expect(asRecord(input)).not.toBe(actual);
    }
  });

  it("matches both old nullable guards by identity", () => {
    for (const input of INPUTS) {
      expect(isRecord(input) ? input : null).toBe(oldNullableRecord(input));
    }
  });
});
