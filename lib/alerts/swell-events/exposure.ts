import { angleDifference } from "@/lib/domains/shared/angle-utils";
import { FALLBACK_FORECAST_DATA_SOURCE } from "@/lib/utils/forecast-row-source";

export const SWELL_EVENT_DETECTOR_VERSION = "swell-events.v1";
/** Storm-class events (STORM_EVENT_THRESHOLDS) that the Home Swell Watch card shows; stored apart so swell readers never see them. */
export const SWELL_STORM_EVENT_DETECTOR_VERSION = "swell-events-storm.v1";

/** Slots no wave model covers yet; never a forecast of the sea. */
export const SYNTHETIC_FORECAST_DATA_SOURCE = FALLBACK_FORECAST_DATA_SOURCE;

export const SWELL_EVENT_THRESHOLDS = {
  minPeakFaceHeightFt: 3,
  minPeriodS: 11,
  minFaceRiseFt: 2,
  minEnergyRatio: 2.5,
  exposureTaperDeg: 20,
  trackDirectionDeg: 45,
  trackPeriodS: 3,
  trackSizeRatio: 1.5,
  daylightStartHour: 6,
  daylightEndHour: 19,
  maxHorizonDays: 9,
  crossingMinPeriodS: 7,
  crossingMinAngleDeg: 60,
  crossingMinEnergyShare: 0.35,
} as const;

/** Opt-in class for big short-period (wind/storm) swell below SWELL_EVENT_THRESHOLDS.minPeriodS. */
export const STORM_EVENT_THRESHOLDS = {
  // Detection runs on stored Open-Meteo partitions, whose periods read well under buoy peak period:
  // the Nov 2026 San Diego storm is 5-6 ft at 6 s there. The 6.5 s buoy-tuned floor missed it.
  // Stored-forecast replay: docs/forecast/storm-class-backtest.md.
  minPeriodS: 5,
  minPeakFaceHeightFt: 5,
  minFaceRiseFt: 3,
  minEnergyRatio: 2.5,
} as const;

export interface SwellWindow {
  centerDeg: number;
  halfWidthDeg: number;
}

/** 1 inside the window; cos² taper to 0 over exposureTaperDeg outside it; null when the beach has no window. */
export function exposureFactor(
  directionDeg: number,
  window: SwellWindow | null,
): number | null {
  if (
    !window ||
    !Number.isFinite(window.centerDeg) ||
    !Number.isFinite(window.halfWidthDeg) ||
    window.halfWidthDeg <= 0
  ) {
    return null;
  }
  if (!Number.isFinite(directionDeg)) return 0;

  const distance = angleDifference(directionDeg, window.centerDeg);
  if (distance <= window.halfWidthDeg) return 1;

  const beyond = distance - window.halfWidthDeg;
  const taper = SWELL_EVENT_THRESHOLDS.exposureTaperDeg;
  if (beyond >= taper) return 0;

  const cos = Math.cos(((beyond / taper) * Math.PI) / 2);
  return cos * cos;
}

/**
 * The direction a beach's swell window reads for a region event: the direction that beach saw (or the
 * near-beach lead's), not the open-ocean direction that names the event. Beach windows are drawn in near-beach terms (Imperial
 * Beach's window is 140–236°, yet a 306° open-ocean swell reaches it at 8 ft).
 */
export function exposureDirectionOf(
  event: { directionDeg: number | null; exposureDirectionDeg?: number | null; memberDirections?: Record<string, number> },
  beachId?: string,
): number | null {
  return (beachId === undefined ? undefined : event.memberDirections?.[beachId]) ?? event.exposureDirectionDeg ?? event.directionDeg;
}

export function exposureLabel(factor: number): "open" | "partial" | "shadowed" {
  if (factor >= 0.75) return "open";
  if (factor >= 0.25) return "partial";
  return "shadowed";
}

export function swellWindowForBeach(beach: {
  swell_window_center_deg?: number | null;
  swell_window_halfwidth_deg?: number | null;
}): SwellWindow | null {
  const centerDeg = beach.swell_window_center_deg;
  const halfWidthDeg = beach.swell_window_halfwidth_deg;
  if (
    typeof centerDeg !== "number" ||
    typeof halfWidthDeg !== "number" ||
    !Number.isFinite(centerDeg) ||
    !Number.isFinite(halfWidthDeg) ||
    halfWidthDeg <= 0
  ) {
    return null;
  }
  return { centerDeg, halfWidthDeg };
}
