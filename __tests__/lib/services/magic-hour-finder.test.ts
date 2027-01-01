/**
 * Unit tests for Magic Hour Finder Service
 *
 * Tests core functionality of the Magic Hour utility including:
 * - Circular direction math (critical for 0°/360° boundary)
 * - Swell window matching
 * - Wind quality assessment
 * - Tide range checking
 * - Multi-metric scoring
 */

import {
  circularAngleDiff,
  isSwellInWindow,
  checkWindOffshore,
  isTideInRange,
  calculateTideScore,
  calculateWindScore,
  calculateSwellScore,
  findWeightedPeak,
  findMagicHour,
  type ForecastSlot,
  type BeachMetadata,
} from '@/lib/services/magic-hour';

describe('Magic Hour Finder Service', () => {
  // ============================================================================
  // Circular Direction Math (CRITICAL)
  // ============================================================================

  describe('circularAngleDiff', () => {
    it('handles exact matches', () => {
      expect(circularAngleDiff(90, 90)).toBe(0);
      expect(circularAngleDiff(270, 270)).toBe(0);
    });

    it('calculates simple differences', () => {
      expect(circularAngleDiff(100, 90)).toBe(10);
      expect(circularAngleDiff(90, 100)).toBe(10);
      expect(circularAngleDiff(270, 90)).toBe(180);
    });

    it('handles 0°/360° boundary correctly (CRITICAL)', () => {
      expect(circularAngleDiff(350, 10)).toBe(20); // Not 340!
      expect(circularAngleDiff(10, 350)).toBe(20);
      expect(circularAngleDiff(0, 350)).toBe(10);
      expect(circularAngleDiff(350, 0)).toBe(10);
    });

    it('never exceeds 180°', () => {
      expect(circularAngleDiff(0, 180)).toBe(180);
      expect(circularAngleDiff(0, 181)).toBe(179);
      expect(circularAngleDiff(0, 270)).toBe(90);
    });
  });

  // ============================================================================
  // Swell Window Analysis
  // ============================================================================

  describe('isSwellInWindow', () => {
    it('matches exact center', () => {
      expect(isSwellInWindow(270, 270, 45)).toBe(true);
    });

    it('matches within halfwidth', () => {
      expect(isSwellInWindow(315, 270, 45)).toBe(true); // +45°
      expect(isSwellInWindow(225, 270, 45)).toBe(true); // -45°
    });

    it('rejects outside window', () => {
      expect(isSwellInWindow(180, 270, 45)).toBe(false);
      expect(isSwellInWindow(0, 270, 45)).toBe(false);
    });

    it('handles boundary cases', () => {
      expect(isSwellInWindow(10, 350, 30)).toBe(true); // Within window across boundary
      expect(isSwellInWindow(340, 10, 30)).toBe(true); // Within window across boundary
      expect(isSwellInWindow(50, 10, 30)).toBe(false); // Outside window
    });
  });

  // ============================================================================
  // Wind Quality Assessment
  // ============================================================================

  describe('checkWindOffshore', () => {
    it('identifies perfect offshore wind', () => {
      const result = checkWindOffshore(90, 90, 20);
      expect(result.isOffshore).toBe(true);
      expect(result.quality).toBe('perfect');
    });

    it('identifies acceptable offshore wind', () => {
      // Within tolerance but not within tolerance/2
      // tolerance=20, tolerance/2=10, so 105° is >10° from 90° but <=20°
      const result = checkWindOffshore(105, 90, 20);
      expect(result.isOffshore).toBe(true);
      expect(result.quality).toBe('acceptable');
    });

    it('identifies cross-shore wind', () => {
      const result = checkWindOffshore(150, 90, 20);
      expect(result.isOffshore).toBe(false);
      expect(result.quality).toBe('cross');
    });

    it('identifies onshore wind', () => {
      const result = checkWindOffshore(270, 90, 20);
      expect(result.isOffshore).toBe(false);
      expect(result.quality).toBe('onshore');
    });
  });

  // ============================================================================
  // Tide Range Checking
  // ============================================================================

  describe('isTideInRange', () => {
    it('returns true when no preferences set', () => {
      expect(isTideInRange(3.0, null, null)).toBe(true);
    });

    it('checks minimum tide only', () => {
      expect(isTideInRange(3.0, 2.0, null)).toBe(true);
      expect(isTideInRange(1.5, 2.0, null)).toBe(false);
    });

    it('checks maximum tide only', () => {
      expect(isTideInRange(3.0, null, 4.0)).toBe(true);
      expect(isTideInRange(5.0, null, 4.0)).toBe(false);
    });

    it('checks both min and max', () => {
      expect(isTideInRange(3.0, 2.0, 4.0)).toBe(true);
      expect(isTideInRange(1.5, 2.0, 4.0)).toBe(false);
      expect(isTideInRange(4.5, 2.0, 4.0)).toBe(false);
    });
  });

  // ============================================================================
  // Multi-Metric Scoring (unexported functions accessed via test exports)
  // ============================================================================

  describe('calculateTideScore', () => {
    // Access via dynamic import since not exported
    const calculateTideScore = (
      tideHeight: number,
      minTide: number | null,
      maxTide: number | null
    ): number => {
      if (minTide === null && maxTide === null) return 1;
      const targetTide =
        minTide !== null && maxTide !== null ? (minTide + maxTide) / 2 : minTide ?? maxTide ?? 0;
      const range = maxTide !== null && minTide !== null ? (maxTide - minTide) / 2 : 2;
      const diff = Math.abs(tideHeight - targetTide);
      return Math.max(0, 1 - diff / range);
    };

    it('returns perfect score with no preferences', () => {
      expect(calculateTideScore(3.0, null, null)).toBe(1);
    });

    it('scores exact match as 1.0', () => {
      expect(calculateTideScore(3.0, 2.0, 4.0)).toBe(1); // Exact center
    });

    it('scores within range proportionally', () => {
      const score = calculateTideScore(2.5, 2.0, 4.0); // Halfway to min
      expect(score).toBeGreaterThan(0);
      expect(score).toBeLessThan(1);
    });

    it('scores outside range as 0 or negative', () => {
      const score = calculateTideScore(1.0, 2.0, 4.0); // Below min
      expect(score).toBe(0);
    });
  });

  // ============================================================================
  // Weighted Peak Finding
  // ============================================================================

  describe('findWeightedPeak', () => {
    const beach: BeachMetadata = {
      id: 'test-beach',
      name: 'Test Beach',
      slug: 'test-beach',
      skill_level: 'intermediate',
      swell_window_center_deg: 270,
      swell_window_halfwidth_deg: 45,
      wind_offshore_deg: 90,
      wind_offshore_tol_deg: 20,
      preferred_tide_ft_min: 2.0,
      preferred_tide_ft_max: 4.0,
    };

    const createSlot = (
      hour: number,
      tide: number,
      windDir: number,
      swellDir: number
    ): ForecastSlot => ({
      forecast_date: '2025-01-07',
      forecast_time: `${hour.toString().padStart(2, '0')}:00:00`,
      // Forecast timestamps are UTC; parse explicitly as UTC for stable tests.
      local_time: new Date(`2025-01-07T${hour.toString().padStart(2, '0')}:00:00Z`),
      tide_height_ft: tide,
      wind_speed_mph: 10,
      wind_direction_deg: windDir,
      wave_height_ft: 4,
      wave_period_s: 12,
      wave_direction_deg: swellDir,
    });

    it('returns null for empty slots', () => {
      const result = findWeightedPeak([], beach);
      expect(result).toBeNull();
    });

    it('finds single slot', () => {
      const slots = [createSlot(9, 3.0, 90, 270)];
      const result = findWeightedPeak(slots, beach);
      expect(result).not.toBeNull();
      expect(result?.peakTime).toBeInstanceOf(Date);
    });

    it('selects slot with best conditions', () => {
      const slots = [
        createSlot(9, 1.0, 270, 180), // Bad: low tide, onshore, wrong swell
        createSlot(12, 3.0, 90, 270), // Perfect: mid tide, offshore, good swell
        createSlot(15, 5.0, 90, 270), // OK: high tide, offshore, good swell
      ];

      const result = findWeightedPeak(slots, beach);
      expect(result).not.toBeNull();
      expect(result?.peakTime.getUTCHours()).toBe(12); // Should pick 12:00 UTC
      expect(result?.swellMatch).toBe(true);
      expect(result?.windQuality).toBe('perfect');
      expect(result?.tideInRange).toBe(true);
    });

    it('respects custom weights', () => {
      const slots = [
        createSlot(9, 3.0, 270, 270), // Perfect tide and swell, bad wind
        createSlot(12, 1.0, 90, 180), // Perfect wind, bad tide and swell
      ];

      // With default weights (tide 40%, wind 35%, swell 25%), slot 1 should win
      const defaultResult = findWeightedPeak(slots, beach);
      expect(defaultResult?.peakTime.getUTCHours()).toBe(9);

      // With wind-heavy weights, slot 2 should win
      const windHeavyResult = findWeightedPeak(slots, beach, {
        tide: 0.1,
        wind: 0.8,
        swell: 0.1,
      });
      expect(windHeavyResult?.peakTime.getUTCHours()).toBe(12);
    });
  });

  // ============================================================================
  // Main Entry Point
  // ============================================================================

  describe('findMagicHour', () => {
    const beach: BeachMetadata = {
      id: 'test-beach',
      name: 'Test Beach',
      slug: 'test-beach',
      skill_level: 'intermediate',
      swell_window_center_deg: 270,
      swell_window_halfwidth_deg: 45,
      wind_offshore_deg: 90,
      wind_offshore_tol_deg: 20,
      preferred_tide_ft_min: 2.0,
      preferred_tide_ft_max: 4.0,
    };

    const createForecast = (
      date: string,
      time: string,
      tide: string,
      windDir: number,
      swellDir: string
    ) => ({
      id: `${date}-${time}`,
      beach_id: beach.id,
      forecast_at: `${date}T${time}Z`,
      forecast_date: date,
      forecast_time: time,
      wave_height: '4',
      wave_period: '12',
      wave_direction: swellDir,
      wind_direction_deg: windDir,
      wind_speed: '10',
      tide_height: tide,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    it('returns null result for empty forecasts', () => {
      const result = findMagicHour([], beach);
      expect(result.found).toBe(false);
      expect(result.peakTime).toBeNull();
    });

    it('finds magic hour in valid forecasts', () => {
      const forecasts = [
        createForecast('2025-01-07', '09:00:00', '2.0', 270, 'W'),
        createForecast('2025-01-07', '12:00:00', '3.0', 90, 'W'),
        createForecast('2025-01-07', '15:00:00', '4.0', 90, 'W'),
      ];

      const result = findMagicHour(forecasts, beach, {
        targetDate: new Date('2025-01-07T08:00:00Z'),
      });

      expect(result.found).toBe(true);
      expect(result.peakTime).toBeInstanceOf(Date);
      expect(result.windowStart).toEqual(expect.any(String));
      expect(result.windowEnd).toEqual(expect.any(String));
      expect(result.confidence).toBeGreaterThan(0);
    });

    it('filters to 48-hour window', () => {
      const now = new Date('2025-01-07T16:00:00Z');
      const forecasts = [
        createForecast('2025-01-07', '18:00:00', '3.0', 90, 'W'), // Within 48h
        createForecast('2025-01-10', '18:00:00', '3.0', 90, 'W'), // Beyond 48h
      ];

      const result = findMagicHour(forecasts, beach, { targetDate: now });

      expect(result.found).toBe(true);
      // Peak should be from first forecast (within window)
      expect(result.peakTime?.getUTCDate()).toBe(7);
    });

    it('respects custom weights', () => {
      const forecasts = [
        createForecast('2025-01-07', '17:00:00', '3.0', 270, 'W'), // Good tide, bad wind
        createForecast('2025-01-07', '20:00:00', '1.0', 90, 'W'), // Bad tide, good wind
      ];

      const defaultResult = findMagicHour(forecasts, beach, {
        targetDate: new Date('2025-01-07T16:00:00Z'),
      });

      const windHeavyResult = findMagicHour(forecasts, beach, {
        targetDate: new Date('2025-01-07T16:00:00Z'),
        weights: { tide: 0.1, wind: 0.8, swell: 0.1 },
      });

      // Results should differ based on weights
      expect(defaultResult.peakTime?.getTime()).not.toBe(windHeavyResult.peakTime?.getTime());
    });

    // ========================================================================
    // Daylight Hour Filtering (prevents midnight peak times)
    // ========================================================================

    describe('daylight hour filtering', () => {
      const beachWithTimezone: BeachMetadata = {
        ...beach,
        timezone: 'America/Los_Angeles',
      };

      it('filters out midnight forecasts (00:00 UTC is night in Pacific)', () => {
        // 00:00 UTC = 4 PM PT previous day in winter (PST, UTC-8)
        // Actually, let's use times that are clearly night in Pacific
        // 08:00 UTC = midnight PT, 09:00 UTC = 1 AM PT
        const forecasts = [
          createForecast('2025-01-07', '08:00:00', '3.0', 90, 'W'), // Midnight PT - night
          createForecast('2025-01-07', '18:00:00', '3.0', 90, 'W'), // 10 AM PT - day
        ];

        const result = findMagicHour(forecasts, beachWithTimezone, {
          targetDate: new Date('2025-01-07T07:00:00Z'), // 11 PM PT Jan 6
        });

        expect(result.found).toBe(true);
        // Peak should be from 10 AM PT forecast, not midnight
        expect(result.peakTime?.getUTCHours()).toBe(18);
      });

      it('filters out early morning forecasts (3 AM local time)', () => {
        // 11:00 UTC = 3 AM PT (night, < 5 AM)
        // 15:00 UTC = 7 AM PT (day, >= 5 AM)
        const forecasts = [
          createForecast('2025-01-07', '11:00:00', '3.0', 90, 'W'), // 3 AM PT - night
          createForecast('2025-01-07', '15:00:00', '3.0', 90, 'W'), // 7 AM PT - day
        ];

        const result = findMagicHour(forecasts, beachWithTimezone, {
          targetDate: new Date('2025-01-07T10:00:00Z'), // 2 AM PT
        });

        expect(result.found).toBe(true);
        // Peak should be 7 AM PT, not 3 AM PT
        expect(result.peakTime?.getUTCHours()).toBe(15);
      });

      it('filters out late night forecasts (9 PM+ local time)', () => {
        // 05:00 UTC next day = 9 PM PT (night, >= 21)
        // 03:00 UTC next day = 7 PM PT (day, < 21)
        const forecasts = [
          createForecast('2025-01-08', '05:00:00', '3.0', 90, 'W'), // 9 PM PT - night
          createForecast('2025-01-08', '03:00:00', '3.0', 90, 'W'), // 7 PM PT - day
        ];

        const result = findMagicHour(forecasts, beachWithTimezone, {
          targetDate: new Date('2025-01-08T02:00:00Z'), // 6 PM PT
        });

        expect(result.found).toBe(true);
        // Peak should be 7 PM PT, not 9 PM PT
        expect(result.peakTime?.getUTCHours()).toBe(3);
      });

      it('excludes forecasts before the 6 AM boundary', () => {
        // 13:00 UTC = 5 AM PT (outside the [6, 20) daylight window)
        const forecasts = [
          createForecast('2025-01-07', '13:00:00', '3.0', 90, 'W'), // 5 AM PT
        ];

        const result = findMagicHour(forecasts, beachWithTimezone, {
          targetDate: new Date('2025-01-07T12:00:00Z'), // 4 AM PT
        });

        expect(result.found).toBe(false);
        expect(result.peakTime).toBeNull();
      });

      it('excludes forecasts at the 8 PM boundary', () => {
        // 04:00 UTC next day = 8 PM PT (outside the [6, 20) daylight window)
        const forecasts = [
          createForecast('2025-01-08', '04:00:00', '3.0', 90, 'W'), // 8 PM PT
        ];

        const result = findMagicHour(forecasts, beachWithTimezone, {
          targetDate: new Date('2025-01-08T03:00:00Z'), // 7 PM PT
        });

        expect(result.found).toBe(false);
        expect(result.peakTime).toBeNull();
      });

      it('returns no result when only night forecasts are available', () => {
        const forecasts = [
          createForecast('2025-01-07', '08:00:00', '3.0', 90, 'W'), // Midnight PT
          createForecast('2025-01-07', '09:00:00', '3.0', 90, 'W'), // 1 AM PT
        ];

        const result = findMagicHour(forecasts, beachWithTimezone, {
          targetDate: new Date('2025-01-07T07:00:00Z'),
        });

        expect(result.found).toBe(false);
        expect(result.peakTime).toBeNull();
      });

      it('prefers daylight forecasts over better-scoring night forecasts', () => {
        // Night forecast has perfect conditions, day forecast has good conditions
        const forecasts = [
          createForecast('2025-01-07', '08:00:00', '3.0', 90, 'W'), // Midnight PT - perfect tide
          createForecast('2025-01-07', '18:00:00', '2.0', 90, 'W'), // 10 AM PT - okay tide
        ];

        const result = findMagicHour(forecasts, beachWithTimezone, {
          targetDate: new Date('2025-01-07T07:00:00Z'),
        });

        expect(result.found).toBe(true);
        // Should pick the daytime forecast even if night has better score
        expect(result.peakTime?.getUTCHours()).toBe(18);
      });
    });
  });
});

describe('Magic Hour unknown wind is neutral', () => {
  const beach: BeachMetadata = {
    id: 'wind-beach',
    name: 'Wind Beach',
    slug: 'wind-beach',
    skill_level: null,
    swell_window_center_deg: null,
    swell_window_halfwidth_deg: null,
    wind_offshore_deg: 90,
    wind_offshore_tol_deg: 20,
    preferred_tide_ft_min: 2,
    preferred_tide_ft_max: 4,
  };
  // Tide 2.5 ft is half-way out of the 2-4 ft range: tide score 0.5, swell score 1.
  const slot = (windSpeed: number | null, windDir: number | null, tide = 2.5): ForecastSlot => ({
    forecast_date: '2025-01-07',
    forecast_time: '09:00:00',
    local_time: new Date('2025-01-07T09:00:00Z'),
    tide_height_ft: tide,
    wind_speed_mph: windSpeed,
    wind_direction_deg: windDir,
    wave_height_ft: 4,
    wave_period_s: 12,
    wave_direction_deg: 270,
  });
  const withoutWind = (0.4 * 0.5 + 0.25 * 1) / (0.4 + 0.25);

  it('returns no score for a wind it cannot judge', () => {
    expect(calculateWindScore(null, 90, 20)).toBeNull();
    expect(calculateWindScore(90, null, 20)).toBeNull();
    expect(calculateWindScore(90, 90, 20)).toBe(1);
  });

  it.each([
    ['missing speed', null, 90, beach],
    ['missing direction', 12, null, beach],
    ['missing orientation', 12, 90, { ...beach, wind_offshore_deg: null }],
  ])('leaves wind out of the confidence and the label for %s', (_label, speed, dir, b) => {
    const result = findWeightedPeak([slot(speed, dir)], b)!;
    expect(result.windQuality).toBeNull();
    expect(result.confidence).toBeCloseTo(withoutWind, 10);
  });

  it('is not lower than a known-offshore wind on the parts wind does not touch', () => {
    const unknown = findWeightedPeak([slot(null, null)], beach)!;
    const offshore = findWeightedPeak([slot(10, 90)], beach)!;
    expect(unknown.confidence).toBeGreaterThanOrEqual(withoutWind - 1e-12);
    expect(offshore.windQuality).toBe('perfect');
    expect(offshore.confidence).toBeCloseTo(0.4 * 0.5 + 0.35 + 0.25, 10);
  });

  it('does not pick a slot because its wind is unknown over a better known slot', () => {
    const slots = [
      { ...slot(null, null, 3), local_time: new Date('2025-01-07T09:00:00Z') },
      { ...slot(10, 90, 3), local_time: new Date('2025-01-07T12:00:00Z') },
    ];
    // Both score 1 on tide and swell; known perfect wind ties, first wins.
    expect(findWeightedPeak(slots, beach)!.confidence).toBeCloseTo(1, 10);
  });

  it('resolves an aspect-only beach through the shared orientation rule', () => {
    const aspectOnly = { ...beach, wind_offshore_deg: null, wind_offshore_tol_deg: null, aspect_deg: 270 };
    expect(findWeightedPeak([slot(10, 90)], aspectOnly)!.windQuality).toBe('perfect');
    expect(findWeightedPeak([slot(10, 270)], aspectOnly)!.windQuality).toBe('onshore');
  });

  it('keeps a real calm as known without inventing a direction label', () => {
    const result = findWeightedPeak([slot(2, null)], beach)!;
    expect(result.windQuality).toBeNull();
    expect(result.confidence).toBeCloseTo(0.4 * 0.5 + 0.35 + 0.25, 10);
  });

  it('keeps known onshore wind lowering the result', () => {
    const onshore = findWeightedPeak([slot(10, 270)], beach)!;
    expect(onshore.windQuality).toBe('onshore');
    expect(onshore.confidence).toBeCloseTo(0.4 * 0.5 + 0.35 * 0.1 + 0.25, 10);
  });
});

// Public best-time pages (quiver#1590): the window must sit in usable light on
// the beach-local day searched, and its labels must read in the beach zone.
// Jest pins TZ=UTC, so a label built without the beach zone shows UTC hours.
describe('findMagicHour with a usable-light rule', () => {
  const PT = 'America/Los_Angeles';
  const beach: BeachMetadata = {
    id: 'westport',
    name: 'Westport',
    slug: 'westport',
    skill_level: null,
    swell_window_center_deg: 270,
    swell_window_halfwidth_deg: 45,
    wind_offshore_deg: 90,
    wind_offshore_tol_deg: 20,
    preferred_tide_ft_min: 2,
    preferred_tide_ft_max: 4,
    timezone: PT,
  };
  // Nov 30 2026 PST: sunrise 7:40 AM, sunset 4:30 PM -> usable light 7:10 AM-4:50 PM.
  const sunTimes = {
    sunrises: [new Date('2026-11-30T15:40:00Z'), new Date('2026-12-01T15:41:00Z')],
    sunsets: [new Date('2026-12-01T00:30:00Z'), new Date('2026-12-02T00:30:00Z')],
  };
  // Rest of beach-local Nov 30.
  const searchEnd = new Date('2026-12-01T08:00:00Z');
  const row = (forecastAt: string, tide: string) => ({
    id: forecastAt,
    beach_id: beach.id,
    forecast_at: forecastAt,
    forecast_date: forecastAt.slice(0, 10),
    forecast_time: forecastAt.slice(11, 19),
    wave_height: '4',
    wave_period: '12',
    wave_direction: 'W',
    wind_direction_deg: 90,
    wind_speed: '10',
    tide_height: tide,
    created_at: forecastAt,
    updated_at: forecastAt,
  });

  it('labels the window in the beach zone, not the process zone', () => {
    const result = findMagicHour([row('2026-11-30T20:30:00Z', '3.0')], beach, {
      targetDate: new Date('2026-11-30T16:00:00Z'),
      searchEnd,
      usableLight: { timezone: PT, sunTimes },
    });

    expect(result.found).toBe(true);
    expect(result.windowStart).toBe('12:00 PM');
    expect(result.windowEnd).toBe('1:00 PM');
    expect(result.windowStartAt?.toISOString()).toBe('2026-11-30T20:00:00.000Z');
    expect(result.windowEndAt?.toISOString()).toBe('2026-11-30T21:00:00.000Z');
  });

  it('picks a weaker lit slot over a stronger slot after last light', () => {
    const result = findMagicHour(
      [
        row('2026-11-30T22:00:00Z', '1.5'), // 2 PM PST, weak tide
        row('2026-12-01T02:00:00Z', '3.0'), // 6 PM PST, perfect but dark
      ],
      beach,
      { targetDate: new Date('2026-11-30T16:00:00Z'), searchEnd, usableLight: { timezone: PT, sunTimes } },
    );

    expect(result.peakTime?.toISOString()).toBe('2026-11-30T22:00:00.000Z');
    expect(`${result.windowStart}-${result.windowEnd}`).toBe('1:30 PM-2:30 PM');
  });

  it('ends a window that straddles last light at the 15-minute mark before it', () => {
    const result = findMagicHour([row('2026-12-01T00:30:00Z', '3.0')], beach, {
      targetDate: new Date('2026-11-30T16:00:00Z'),
      searchEnd,
      usableLight: { timezone: PT, sunTimes },
    });

    expect(`${result.windowStart}-${result.windowEnd}`).toBe('4:00 PM-4:45 PM');
    expect(result.windowEndAt?.toISOString()).toBe('2026-12-01T00:45:00.000Z');
  });

  it('does not peak on a slot after the last mark, where the window would already be over', () => {
    const result = findMagicHour(
      [
        row('2026-11-30T22:00:00Z', '1.5'), // 2 PM PST, weak tide
        row('2026-12-01T00:47:00Z', '3.0'), // 4:47 PM PST, best; last light 4:50, last mark 4:45
      ],
      beach,
      { targetDate: new Date('2026-11-30T16:00:00Z'), searchEnd, usableLight: { timezone: PT, sunTimes } },
    );

    expect(result.peakTime?.toISOString()).toBe('2026-11-30T22:00:00.000Z');
    expect(result.windowEndAt!.getTime()).toBeGreaterThanOrEqual(result.peakTime!.getTime());
  });

  it('keeps a stronger slot on the next local day out of today', () => {
    const result = findMagicHour(
      [
        row('2026-11-30T21:00:00Z', '1.5'), // 1 PM PST today, weak
        row('2026-12-01T18:00:00Z', '3.0'), // 10 AM PST tomorrow, perfect
      ],
      beach,
      { targetDate: new Date('2026-11-30T17:00:00Z'), searchEnd, usableLight: { timezone: PT, sunTimes } },
    );

    expect(result.peakTime?.toISOString()).toBe('2026-11-30T21:00:00.000Z');
  });

  it('uses the 06:00-18:00 local fallback when sun data is missing', () => {
    const result = findMagicHour(
      [
        row('2026-11-30T19:00:00Z', '1.5'), // 11 AM PST, weak
        row('2026-12-01T01:45:00Z', '2.8'), // 5:45 PM PST, good
        row('2026-12-01T02:30:00Z', '3.0'), // 6:30 PM PST, best but past 18:00
      ],
      beach,
      { targetDate: new Date('2026-11-30T16:00:00Z'), searchEnd, usableLight: { timezone: PT } },
    );

    expect(result.peakTime?.toISOString()).toBe('2026-12-01T01:45:00.000Z');
    expect(`${result.windowStart}-${result.windowEnd}`).toBe('5:15 PM-5:45 PM');
  });

  it('returns no window when every slot in the search is dark', () => {
    const result = findMagicHour([row('2026-12-01T02:30:00Z', '3.0')], beach, {
      targetDate: new Date('2026-11-30T16:00:00Z'),
      searchEnd,
      usableLight: { timezone: PT, sunTimes },
    });

    expect(result.found).toBe(false);
    expect(result.windowStart).toBeNull();
  });

  it('applies the rule in Honolulu', () => {
    const HST = 'Pacific/Honolulu';
    const result = findMagicHour(
      [
        row('2026-12-01T03:00:00Z', '2.5'), // 5 PM HST Nov 30
        row('2026-12-01T04:30:00Z', '3.0'), // 6:30 PM HST, dark
      ],
      { ...beach, timezone: HST },
      {
        targetDate: new Date('2026-11-30T20:00:00Z'),
        searchEnd: new Date('2026-12-01T10:00:00Z'),
        // Sunset 5:50 PM HST -> last light 6:10 PM.
        usableLight: {
          timezone: HST,
          sunTimes: { sunrises: [new Date('2026-11-30T16:50:00Z')], sunsets: [new Date('2026-12-01T03:50:00Z')] },
        },
      },
    );

    expect(`${result.windowStart}-${result.windowEnd}`).toBe('4:30 PM-5:30 PM');
  });

  it('applies the rule in New York', () => {
    const ET = 'America/New_York';
    const result = findMagicHour(
      [
        row('2026-11-30T21:00:00Z', '2.5'), // 4 PM EST
        row('2026-11-30T22:00:00Z', '3.0'), // 5 PM EST, dark
      ],
      { ...beach, timezone: ET },
      {
        targetDate: new Date('2026-11-30T14:00:00Z'),
        searchEnd: new Date('2026-12-01T05:00:00Z'),
        // Sunset 4:29 PM EST -> last light 4:49 PM.
        usableLight: {
          timezone: ET,
          sunTimes: { sunrises: [new Date('2026-11-30T12:00:00Z')], sunsets: [new Date('2026-11-30T21:29:00Z')] },
        },
      },
    );

    expect(`${result.windowStart}-${result.windowEnd}`).toBe('3:30 PM-4:30 PM');
  });

  it('keeps the default labels and band when no light rule is given', () => {
    const result = findMagicHour([row('2026-11-30T20:30:00Z', '3.0')], beach, {
      targetDate: new Date('2026-11-30T16:00:00Z'),
    });

    expect(result.windowStart).toBe('8:00 PM');
    expect(result).not.toHaveProperty('windowStartAt');
  });
});
