import { circularAngleDiff } from '@/lib/services/magic-hour/direction-utils';
import { resolveWindOrientation, type WindOrientationSource } from '@/lib/domains/shared/wind-orientation';

/** Below this, wind leaves the surf clean from any direction. */
const PENALTY_START_MPH = 5;
const PENALTY_POINTS_PER_MPH = 2;
const PENALTY_MAX_POINTS = 30;
/** This far from offshore the wind counts as fully onshore; side-shore takes a share. */
const FULLY_ONSHORE_DEG = 120;

/**
 * Points the displayed score loses to onshore wind (Steven, 2026-12-31). The wind term it
 * comes on top of reads speed alone, so 10 mph onshore used to rate the same as 10 mph
 * offshore. Grows with speed, and with the angle beyond the beach's offshore cone. Zero when
 * the speed, the direction or the beach's orientation is unknown.
 */
export function onshoreWindPenaltyPoints(
  windSpeedMph: number | null,
  windDirectionDeg: number | null,
  beach: WindOrientationSource | null | undefined,
): number {
  if (windSpeedMph == null || windDirectionDeg == null || windSpeedMph <= PENALTY_START_MPH) return 0;
  const { offshoreDeg, toleranceDeg } = resolveWindOrientation(beach);
  if (offshoreDeg == null) return 0;

  const beyondCone = circularAngleDiff(windDirectionDeg, offshoreDeg) - toleranceDeg;
  if (beyondCone <= 0) return 0;
  const onshoreShare = Math.min(1, beyondCone / Math.max(FULLY_ONSHORE_DEG - toleranceDeg, 1));
  const points = Math.min(PENALTY_MAX_POINTS, PENALTY_POINTS_PER_MPH * (windSpeedMph - PENALTY_START_MPH));
  return points * onshoreShare;
}

/** Offshore wind up to this speed grooms the surf in full; the plus then fades out. */
const OFFSHORE_FULL_PLUS_MPH = 10;
const OFFSHORE_PLUS_ENDS_MPH = 15;

/**
 * How much of the light-offshore plus this wind earns, 0 to 1 (Steven, 2026-12-31). Full near
 * the beach's ideal offshore direction, falling to 0 at the edge of its offshore cone, where
 * the onshore penalty takes over, and falling to 0 as the wind gets strong. Zero when the
 * speed, the direction or the beach's orientation is unknown.
 */
export function lightOffshoreShare(
  windSpeedMph: number | null,
  windDirectionDeg: number | null,
  beach: WindOrientationSource | null | undefined,
): number {
  if (windSpeedMph == null || windDirectionDeg == null || windSpeedMph <= 0) return 0;
  const { offshoreDeg, toleranceDeg } = resolveWindOrientation(beach);
  if (offshoreDeg == null || toleranceDeg <= 0) return 0;

  const angle = circularAngleDiff(windDirectionDeg, offshoreDeg);
  const angleShare = Math.max(0, Math.min(1, 2 * (1 - angle / toleranceDeg)));
  const speedShare = Math.max(0, Math.min(
    1,
    (OFFSHORE_PLUS_ENDS_MPH - windSpeedMph) / (OFFSHORE_PLUS_ENDS_MPH - OFFSHORE_FULL_PLUS_MPH),
  ));
  return angleShare * speedShare;
}
