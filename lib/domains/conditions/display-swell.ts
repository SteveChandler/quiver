import { METERS_TO_FEET } from "@/lib/utils/unit-conversions";
import { angleDifference } from "@/lib/domains/shared";
import { cardinalToDegrees } from "@/lib/services/forecast/forecast-transformer";
import { pickDominantSwell, rowSwellPartitions } from "./dominant-swell";


export type DisplaySwellRow = {
  data_source?: string | null;
  wave_height?: string | null;
  wave_period?: string | null;
  wave_direction?: string | null;
  wave_direction_om?: number | string | null;
  swell_1_height?: string | null;
  swell_1_period?: string | null;
  swell_1_direction?: string | null;
  swell_2_height?: string | null;
  swell_2_period?: string | null;
  swell_2_direction?: string | null;
  wind_wave_height?: string | null;
  wind_wave_period?: string | null;
  wind_wave_direction?: string | null;
  swell_height_om?: number | null;
  swell_period_om?: number | null;
  swell_direction_om?: number | null;
};

export interface DisplaySwellWindow {
  centerDeg: number;
  halfwidthDeg: number;
}

export interface DisplaySwell {
  periodSeconds: number | null;
  directionDeg: number | null;
  heightFt: number | null;
  source: "partition" | "offshore";
}

function parseNumber(value: string | number | null | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isInWindow(directionDeg: number | null, window: DisplaySwellWindow): boolean {
  return directionDeg !== null
    && angleDifference(directionDeg, window.centerDeg) <= window.halfwidthDeg;
}

/** The beach fields that hold its swell window. */
export interface DisplaySwellBeach {
  swell_window_center_deg?: number | null;
  swell_window_halfwidth_deg?: number | null;
}

/** The beach's swell window, or null when either field is not a finite number. */
export function beachDisplaySwellWindow(beach: DisplaySwellBeach): DisplaySwellWindow | null {
  const centerDeg = beach.swell_window_center_deg;
  const halfwidthDeg = beach.swell_window_halfwidth_deg;
  return typeof centerDeg === "number" && Number.isFinite(centerDeg)
    && typeof halfwidthDeg === "number" && Number.isFinite(halfwidthDeg)
    ? { centerDeg, halfwidthDeg }
    : null;
}

/**
 * The swell period (seconds) the app shows for a row at a beach: the display swell's period, or the
 * raw wave_period when that resolution has no period (the same fallback as Week Scout's swell fields).
 */
export function displaySwellPeriodSeconds(row: DisplaySwellRow, beach: DisplaySwellBeach): number | null {
  const display = resolveDisplaySwell(row, beachDisplaySwellWindow(beach));
  if (formatDisplaySwellPeriod(display.periodSeconds) !== null) return display.periodSeconds;
  return parseNumber(row.wave_period);
}

export function formatDisplaySwellPeriod(periodSeconds: number | null): string | null {
  if (periodSeconds === null || !Number.isFinite(periodSeconds) || periodSeconds <= 0) return null;
  return `${Math.round(periodSeconds * 10) / 10}s`;
}

export function resolveDisplaySwell(
  row: DisplaySwellRow | null,
  window: DisplaySwellWindow | null,
): DisplaySwell {
  // The named swell is the dominant partition, the one the score reads
  // (forecastToSnapshot). NOAA orders partitions by period, not energy, so
  // swell_1 can be a small groundswell under a bigger windswell (quiver#644).
  // Period, direction and height come from that one partition.
  const dominant = pickDominantSwell(rowSwellPartitions(row));
  const namedPeriod = dominant?.period ?? parseNumber(row?.swell_1_period ?? row?.wave_period);
  const namedDirection = dominant?.direction ?? cardinalToDegrees(
    row?.swell_1_direction ?? row?.wave_direction,
  );
  const namedHeight = dominant?.height ?? parseNumber(row?.swell_1_height ?? row?.wave_height);
  const waveDirectionOm = cardinalToDegrees(row?.wave_direction_om);
  const offshoreDirection = parseNumber(row?.swell_direction_om);
  const offshorePeriod = parseNumber(row?.swell_period_om);
  const offshoreIsDisplayCandidate = Boolean(
    window
    && offshoreDirection !== null
    && offshorePeriod !== null
    && isInWindow(offshoreDirection, window)
    && !isInWindow(namedDirection, window),
  );

  if (
    row?.data_source === "CDIP"
    && waveDirectionOm !== null
    && (
      namedDirection === null
      || angleDifference(waveDirectionOm, namedDirection) >= 45
    )
  ) {
    return {
      periodSeconds: namedPeriod,
      directionDeg: waveDirectionOm,
      heightFt: namedHeight,
      source: "partition",
    };
  }

  if (offshoreIsDisplayCandidate && offshoreDirection !== null && offshorePeriod !== null) {
    const offshoreHeightMeters = parseNumber(row?.swell_height_om);
    return {
      periodSeconds: offshorePeriod,
      directionDeg: offshoreDirection,
      heightFt:
        offshoreHeightMeters === null ? null : offshoreHeightMeters * METERS_TO_FEET,
      source: "offshore",
    };
  }

  return {
    periodSeconds: namedPeriod,
    directionDeg: namedDirection,
    heightFt: namedHeight,
    source: "partition",
  };
}
