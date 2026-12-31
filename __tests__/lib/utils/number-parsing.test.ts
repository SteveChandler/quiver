// __tests__/lib/utils/number-parsing.test.ts
import { parseFloatSafe, parseCoordinate, parseWaveHeightRange, parseWindSpeed, parseWavePeriod, parseFiniteNumberOrNull, parseNumber, parseNumericOrNull } from '@/lib/utils/number-parsing';

describe('number-parsing', () => {
  describe('parseFloatSafe', () => {
    it('should parse valid float strings', () => {
      expect(parseFloatSafe('3.14', 0)).toBe(3.14);
      expect(parseFloatSafe('42', 0)).toBe(42);
      expect(parseFloatSafe('-1.5', 0)).toBe(-1.5);
    });

    it('should return fallback for invalid inputs', () => {
      expect(parseFloatSafe('abc', 0)).toBe(0);
      expect(parseFloatSafe('', 5)).toBe(5);
      expect(parseFloatSafe(null, 10)).toBe(10);
      expect(parseFloatSafe(undefined, 10)).toBe(10);
      expect(parseFloatSafe(NaN, 0)).toBe(0);
    });

    it('should handle number inputs', () => {
      expect(parseFloatSafe(3.14, 0)).toBe(3.14);
      expect(parseFloatSafe(42, 0)).toBe(42);
    });
  });


  describe('parseCoordinate', () => {
    it('should parse valid coordinates', () => {
      expect(parseCoordinate('33.7701')).toBe(33.7701);
      expect(parseCoordinate('-118.1937')).toBe(-118.1937);
    });

    it('should return null for invalid coordinates', () => {
      expect(parseCoordinate('abc')).toBeNull();
      expect(parseCoordinate('')).toBeNull();
      expect(parseCoordinate(null)).toBeNull();
    });

    it('should reject out-of-range coordinates', () => {
      expect(parseCoordinate('91', 'lat')).toBeNull();
      expect(parseCoordinate('-181', 'lon')).toBeNull();
    });
  });

  describe('parseWaveHeightRange', () => {
    it('should parse wave height strings with units', () => {
      expect(parseWaveHeightRange('3-5 ft')).toEqual({ min: 3, max: 5 });
      expect(parseWaveHeightRange('4ft')).toEqual({ min: 4, max: 4 });
      expect(parseWaveHeightRange('2-3')).toEqual({ min: 2, max: 3 });
    });

    it('should return null for invalid formats', () => {
      expect(parseWaveHeightRange('flat')).toBeNull();
      expect(parseWaveHeightRange('')).toBeNull();
    });
  });

  describe('parseWindSpeed', () => {
    it('should parse wind speed strings', () => {
      expect(parseWindSpeed('10 mph')).toBe(10);
      expect(parseWindSpeed('15mph')).toBe(15);
      expect(parseWindSpeed('8')).toBe(8);
    });

    it('should return fallback for invalid inputs', () => {
      expect(parseWindSpeed('calm', 0)).toBe(0);
      expect(parseWindSpeed('', 5)).toBe(5);
    });
  });

  describe('parseWavePeriod', () => {
    it('should parse wave period strings with units', () => {
      expect(parseWavePeriod('12s')).toBe(12);
      expect(parseWavePeriod('8 sec')).toBe(8);
      expect(parseWavePeriod('10 seconds')).toBe(10);
      expect(parseWavePeriod('15')).toBe(15);
    });

    it('should return fallback for invalid inputs', () => {
      expect(parseWavePeriod('long', 0)).toBe(0);
      expect(parseWavePeriod('', 5)).toBe(5);
      expect(parseWavePeriod(null, 8)).toBe(8);
    });
  });
});

describe('parseFiniteNumberOrNull', () => {
  // Frozen copy of the five private `numberOf` / `numberValue` helpers that it replaced.
  function frozenNumberOf(value: unknown): number | null {
    const parsed = Number.parseFloat(String(value ?? ""));
    return Number.isFinite(parsed) ? parsed : null;
  }

  const inputs: unknown[] = [
    null, undefined, '', ' ', 0, -0, 3.2, '3.2', '4.5 ft', ' 12 ', '1e3', '0x10', '.5', '-1.25',
    'abc', 'NaN', 'Infinity', '-Infinity', NaN, Infinity, -Infinity, true, false, {}, [], [7], [1, 2],
    { valueOf: () => 9 }, Number.MAX_VALUE, Number.MIN_VALUE, '9007199254740993',
  ];

  it.each(inputs.map((value) => [String(value), value]))('equals the frozen copy for %s', (_label, value) => {
    expect(Object.is(parseFiniteNumberOrNull(value), frozenNumberOf(value))).toBe(true);
  });
});

function oldDisplayAndConditionsParse(value: string | number | null | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function oldOverlayParse(value: string | number | null | undefined): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function oldTideParse(value: number | string | null | undefined): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") return null;

  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

describe("parseNumber", () => {
  const inputs: Array<string | number | null | undefined> = [
    "3 ft", "9s", " 12.46 seconds", "0.82", "-1.25", 14.26, 281, 0.9,
    0, -0, "-0", "-0 ft", -0.82, "", " ", "bad", "NaN", "Infinity", "-Infinity",
    ".5", "1e3", "0x10", "-1e-999", null, undefined, NaN, Infinity, -Infinity,
    Number.MIN_VALUE, -Number.MIN_VALUE, Number.MAX_VALUE, "9007199254740993",
  ];

  it.each([
    oldDisplayAndConditionsParse, oldOverlayParse, oldTideParse,
  ])("matches %p for numbers, strings and missing values", (oldParse) => {
    for (const input of inputs) {
      expect(parseNumber(input)).toBe(oldParse(input));
    }
  });

  it("preserves the sign of numeric and string zero", () => {
    expect(parseNumber(-0)).toBe(-0);
    expect(parseNumber("-0")).toBe(-0);
    expect(parseNumber(0)).toBe(0);
  });
});

describe('parseNumericOrNull', () => {
  const frozen: Record<string, (value: unknown) => number | null> = {
    snapshots(value) {
      const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
      return Number.isFinite(parsed) ? parsed : null;
    },
    'swell-followup/state'(value) {
      const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
      return Number.isFinite(parsed) ? parsed : null;
    },
    'swell-share'(value) {
      const parsed =
        typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
      return Number.isFinite(parsed) ? parsed : null;
    },
  };

  const inputs: unknown[] = [
    270, 13.5, '6.25', '0.12345678901234567', ' 1.25 ', '4.5 ft',
    0, -0, '-0', '', ' \t\n', null, undefined, true, false, NaN, Infinity, -Infinity,
    'NaN', 'Infinity', '-Infinity', '1e3', '1e309', '0x10',
    Number.MAX_VALUE, Number.MIN_VALUE, {}, [7], { valueOf: () => 9 },
  ];

  describe.each(Object.entries(frozen))('%s', (_name, old) => {
    it.each(inputs.map((value) => [value] as const))('matches the frozen copy for %p', (value) => {
      expect(parseNumericOrNull(value)).toBe(old(value));
    });
  });
});
