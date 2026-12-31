import { classifyDirection, isChoppyOnshoreWind } from "@/lib/domains/scoring/scorers/wind-quality-scorer";
import { resolveWindOrientation, type WindOrientationSource } from "@/lib/domains/shared/wind-orientation";
import { getDirectionDegrees, parseWindSpeedOrNull } from "@/lib/utils/number-parsing";

interface WindReading {
  speed: string | number | null | undefined;
  directionDeg?: number | null;
  direction?: string | null;
}

/**
 * True when onshore or side-shore wind of 15 mph or more is chopping up the surf. The Daily Call
 * names no beach in this wind (Steven, 2026-12-31): size, period and tide alone can reach the go
 * score, so the score does not keep such a day silent. False when the speed, the direction or the
 * beach's orientation is unknown.
 */
export function isChoppyWind(wind: WindReading, beach: WindOrientationSource): boolean {
  const speedMph = parseWindSpeedOrNull(wind.speed);
  const directionDeg = getDirectionDegrees(wind.directionDeg, wind.direction);
  const { offshoreDeg, toleranceDeg } = resolveWindOrientation(beach);
  if (speedMph === null || directionDeg === null || offshoreDeg === null) return false;
  return isChoppyOnshoreWind(speedMph, classifyDirection(directionDeg, offshoreDeg, toleranceDeg));
}
