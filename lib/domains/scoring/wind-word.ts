import { resolveWindOrientation, type WindOrientationSource } from "@/lib/domains/shared/wind-orientation";
import { getDirectionDegrees } from "@/lib/utils/number-parsing";
import { classifyDirection, isLightWindTier } from "./scorers/wind-quality-scorer";
import { strongWind } from "./strong-wind";

/** At or below this the wind is calm whatever its direction or the beach's orientation. */
const CALM_WIND_MPH = 3;
/** Light wind this slow leaves the face clean from any side. */
const CLEAN_ANY_DIRECTION_MPH = 6;

export type WindWord = "clean" | "manageable" | "textured" | "strong offshore" | "blown out";

/**
 * The one word for what the wind does to the waves. It follows the same limits as the rating, so
 * an hour held to a skip by strong wind always reads "blown out", and no other hour does. Above a
 * calm it needs the wind direction and the beach orientation: null beats a guess.
 * The app prints this word and must not work out its own.
 */
export function windWord(
  speedMph: number | null | undefined,
  directionDeg: number | null | undefined,
  beach: WindOrientationSource | null | undefined,
): WindWord | null {
  if (speedMph == null || !Number.isFinite(speedMph)) return null;
  if (speedMph <= CALM_WIND_MPH) return "clean";
  const { offshoreDeg, toleranceDeg } = resolveWindOrientation(beach);
  if (strongWind(speedMph, directionDeg, offshoreDeg, toleranceDeg)) return "blown out";
  if (directionDeg == null || !Number.isFinite(directionDeg) || offshoreDeg === null) return null;
  const direction = classifyDirection(directionDeg, offshoreDeg, toleranceDeg);
  if (direction === "offshore") return isLightWindTier(speedMph, direction) ? "clean" : "strong offshore";
  if (speedMph <= CLEAN_ANY_DIRECTION_MPH) return "clean";
  return isLightWindTier(speedMph, direction) ? "manageable" : "textured";
}

/** The word for a stored forecast row. A range ("5-10 mph") is judged on its top speed. */
export function forecastWindWord(
  row: { wind_speed?: unknown; wind_direction_deg?: number | string | null; wind_direction?: string | null } | null | undefined,
  beach: WindOrientationSource | null | undefined,
): WindWord | null {
  const speeds = String(row?.wind_speed ?? "").match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  return windWord(
    speeds.length > 0 ? Math.max(...speeds) : null,
    getDirectionDegrees(row?.wind_direction_deg ?? null, row?.wind_direction ?? null),
    beach,
  );
}
