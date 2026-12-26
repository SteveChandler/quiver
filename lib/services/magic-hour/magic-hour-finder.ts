/**
 * Magic Hour Finder - Main Orchestration
 *
 * Finds the "Magic Hour" - optimal surf window for a beach within forecast period.
 * Orchestrates the complete analysis pipeline including:
 * - Forecast slot conversion from EnhancedForecastEntity
 * - Time window filtering (next 48 hours by default)
 * - Multi-metric weighted peak finding
 * - Optional interpolation for exact peak time
 *
 * @module magic-hour/magic-hour-finder
 */

import { getLocalHour } from "@/lib/utils/timezone-utils";
import { parseWindSpeedOrNull } from "@/lib/utils/number-parsing";
import type {
  ForecastSlot,
  BeachMetadata,
  EnhancedForecastEntity,
  MagicHourResult,
  WeightConfig,
} from "./types";
import {
  DIRECTION_MAP,
  DEFAULT_TIMEZONE,
  DEFAULT_SEARCH_WINDOW_MS,
  DAYLIGHT_START_HOUR,
  DAYLIGHT_END_HOUR,
  WINDOW_HALF_SIZE_MS,
} from "./constants";
import { findWeightedPeak } from "./scoring";
import { formatTime } from "./interpolation";
import {
  usableLightIntervalForDate,
  type BeachSunTimes,
} from "@/lib/services/discovery/daylight-eligibility";
import { getLocalDateStr } from "@/lib/services/discovery/window-selector/time-slot-utils";

const END_MARK_MS = 15 * 60 * 1000;

/**
 * Replaces the fixed 6 AM-8 PM band with Discovery's usable-light rule
 * (sunrise -30 min to sunset +20 min; 06:00-18:00 local without sun data).
 */
interface UsableLightRule {
  timezone: string;
  sunTimes?: BeachSunTimes;
}

interface FindMagicHourOptions {
  weights?: WeightConfig;
  targetDate?: Date;
  /** Exclusive end of the search; defaults to targetDate + 48 h. */
  searchEnd?: Date;
  usableLight?: UsableLightRule;
}

/**
 * Finds the "Magic Hour" - optimal surf window for a beach within forecast period.
 *
 * This is the main entry point that orchestrates:
 * 1. Forecast slot conversion from EnhancedForecastEntity
 * 2. Time window filtering (next 48 hours by default)
 * 3. Multi-metric weighted peak finding
 * 4. Optional interpolation for exact peak time
 *
 * @param forecasts - Array of enhanced forecast entities
 * @param beach - Beach metadata with surf preferences
 * @param options - Optional configuration (weights, target date)
 * @returns Magic Hour result with peak time and quality assessment
 *
 * @example
 * import { decimalToConfidence } from '@/lib/services/forecast/confidence-scorer';
 *
 * const result = findMagicHour(forecasts, beach);
 * if (result.found) {
 *   console.log(`Magic Hour: ${result.windowStart} - ${result.windowEnd}`);
 *   console.log(`Confidence: ${decimalToConfidence(result.confidence)}%`);
 *   console.log(`Swell match: ${result.swellMatch}`);
 *   console.log(`Wind quality: ${result.windQuality}`);
 * } else {
 *   console.log('No optimal surf window found');
 * }
 */
export function findMagicHour(
  forecasts: EnhancedForecastEntity[],
  beach: BeachMetadata,
  options: FindMagicHourOptions = {}
): MagicHourResult {
  // Convert to forecast slots
  const slots = convertToSlots(forecasts);

  if (slots.length === 0) {
    return nullResult();
  }

  // Filter to next 48 hours (or target date window)
  const now = options.targetDate ?? new Date();
  const searchEnd = options.searchEnd;
  const windowEnd = new Date(now.getTime() + DEFAULT_SEARCH_WINDOW_MS);

  const windowedSlots = slots.filter((slot) =>
    slot.local_time >= now &&
    (searchEnd ? slot.local_time < searchEnd : slot.local_time <= windowEnd)
  );

  if (windowedSlots.length === 0) {
    return nullResult();
  }

  if (options.usableLight) {
    return findLitMagicHour(windowedSlots, beach, options.usableLight, options.weights);
  }

  // Filter to daylight hours only (6 AM - 8 PM) in the beach's local timezone
  // Peak surf times should only be during reasonable daylight hours
  const beachTimezone = beach.timezone || DEFAULT_TIMEZONE;
  const daylightSlots = windowedSlots.filter((slot) => {
    // Use timezone-aware hour conversion for accurate daylight filtering
    const localHour = getLocalHour(slot.local_time, beachTimezone);
    return localHour >= DAYLIGHT_START_HOUR && localHour < DAYLIGHT_END_HOUR;
  });

  if (daylightSlots.length === 0) {
    return nullResult();
  }

  // Find weighted peak from daylight-filtered slots
  const peak = findWeightedPeak(daylightSlots, beach, options.weights);

  if (!peak) {
    return nullResult();
  }

  return {
    found: true,
    peakTime: peak.peakTime,
    windowStart: peak.windowStart,
    windowEnd: peak.windowEnd,
    confidence: peak.confidence,
    swellMatch: peak.swellMatch,
    windQuality: peak.windQuality,
    tideInRange: peak.tideInRange,
  };
}

/**
 * Only slots inside usable light can rank, so a stronger dark slot never wins;
 * the winner's ±30 min window is then clipped to that light and labelled in the
 * beach zone.
 */
function findLitMagicHour(
  slots: ForecastSlot[],
  beach: BeachMetadata,
  rule: UsableLightRule,
  weights?: WeightConfig
): MagicHourResult {
  const lightOf = (at: Date): { start: Date; end: Date } =>
    usableLightIntervalForDate(getLocalDateStr(at, rule.timezone), rule.timezone, rule.sunTimes);

  // Last light is not the end of a surf window: a cut window stops at the 15-minute mark before it.
  const lastMarkOf = (light: { end: Date }): number =>
    Math.floor((light.end.getTime() - 1) / END_MARK_MS) * END_MARK_MS;

  // A slot after that mark cannot be the peak of a window that ends there.
  const litSlots = slots.filter((slot) => {
    const light = lightOf(slot.local_time);
    return slot.local_time >= light.start && slot.local_time.getTime() <= lastMarkOf(light);
  });

  const peak = findWeightedPeak(litSlots, beach, weights);
  if (!peak) return nullResult();

  const light = lightOf(peak.peakTime);
  const startMs = Math.max(peak.peakTime.getTime() - WINDOW_HALF_SIZE_MS, light.start.getTime());
  const halfEndMs = peak.peakTime.getTime() + WINDOW_HALF_SIZE_MS;
  const endMs = halfEndMs < light.end.getTime() ? halfEndMs : lastMarkOf(light);
  const windowStartAt = new Date(startMs);
  const windowEndAt = new Date(endMs);

  return {
    found: true,
    peakTime: peak.peakTime,
    windowStart: formatTime(windowStartAt, rule.timezone),
    windowEnd: formatTime(windowEndAt, rule.timezone),
    windowStartAt,
    windowEndAt,
    confidence: peak.confidence,
    swellMatch: peak.swellMatch,
    windQuality: peak.windQuality,
    tideInRange: peak.tideInRange,
  };
}

/**
 * Converts EnhancedForecastEntity array to ForecastSlot array.
 */
function convertToSlots(forecasts: EnhancedForecastEntity[]): ForecastSlot[] {
  const slots: ForecastSlot[] = [];
  for (const f of forecasts) {
    try {
      slots.push({
        forecast_at: f.forecast_at,
        forecast_date: f.forecast_date,
        forecast_time: f.forecast_time,
        // forecast_at is already a UTC ISO 8601 timestamp — parse directly.
        local_time: new Date(f.forecast_at),
        tide_height_ft: parseFloat(f.tide_height ?? "0"),
        wind_speed_mph: parseWindSpeedOrNull(f.wind_speed),
        wind_direction_deg: f.wind_direction_deg ?? null,
        wave_height_ft: parseFloat(f.wave_height ?? "0"),
        wave_period_s: parseFloat(f.wave_period ?? "0"),
        wave_direction_deg: parseWindDirection(f.wave_direction ?? "N"),
      });
    } catch (error) {
      console.warn("Failed to convert forecast to slot:", error);
    }
  }
  return slots;
}

/**
 * Parses cardinal direction to degrees.
 */
function parseWindDirection(dir: string): number {
  return DIRECTION_MAP[dir.toUpperCase()] ?? 0;
}

/**
 * Returns null result when no Magic Hour is found.
 */
function nullResult(): MagicHourResult {
  return {
    found: false,
    peakTime: null,
    windowStart: null,
    windowEnd: null,
    confidence: 0,
    swellMatch: false,
    windQuality: null,
    tideInRange: false,
  };
}
