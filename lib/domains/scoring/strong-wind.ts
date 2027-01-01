import { resolveWindOrientation, type WindOrientationSource } from "@/lib/domains/shared/wind-orientation";
import type { ScoringDecisionEffect } from "./types";
import { classifyDirection, isChoppyWindTier, type WindDirectionClass } from "./scorers/wind-quality-scorer";

/** Top of MEH, so the label reads "Skip it" and the canonical decision reads "no". */
export const STRONG_WIND_SCORE_CEILING = 39;
export const STRONG_WIND_EFFECT_CODE = "strong_wind";


const DIRECTION_WORD: Record<WindDirectionClass, string> = {
  offshore: "offshore",
  sideshore: "side-shore",
  onshore: "onshore",
};

interface StrongWind {
  /** Null when the wind cannot be judged against the beach. */
  direction: WindDirectionClass | null;
}

/**
 * The one rule for wind strong enough to skip the surf: 15 mph or more onshore or side-shore,
 * 22 mph or more offshore. Wind whose direction is unknown is never guessed: it is a skip only
 * from 22 mph, where every direction is one. Every rating, on the website and in the app, comes
 * from here (Steven, 2027-01-01). The app must never repeat it.
 */
export function strongWind(
  speedMph: number | null | undefined,
  directionDeg: number | null | undefined,
  offshoreDeg: number | null,
  toleranceDeg: number,
): StrongWind | null {
  if (speedMph == null || !Number.isFinite(speedMph)) return null;
  if (directionDeg == null || !Number.isFinite(directionDeg) || offshoreDeg === null) {
    return isChoppyWindTier(speedMph, "offshore") ? { direction: null } : null;
  }
  const direction = classifyDirection(directionDeg, offshoreDeg, toleranceDeg);
  return isChoppyWindTier(speedMph, direction) ? { direction } : null;
}

export function isStrongWind(
  speedMph: number | null | undefined,
  directionDeg: number | null | undefined,
  beach: WindOrientationSource | null | undefined,
): boolean {
  const { offshoreDeg, toleranceDeg } = resolveWindOrientation(beach);
  return strongWind(speedMph, directionDeg, offshoreDeg, toleranceDeg) !== null;
}

/** The same rule as a decision effect, so no personal history can lift the verdict back over it. */
export function strongWindEffect(
  wind: { speedMph: number | null; directionDeg: number | null },
  thresholds: { offshoreDeg: number | null; offshoreToleranceDeg: number },
): ScoringDecisionEffect | null {
  const strong = strongWind(
    wind.speedMph,
    wind.directionDeg,
    thresholds.offshoreDeg,
    thresholds.offshoreToleranceDeg,
  );
  if (!strong || wind.speedMph === null) return null;
  const word = strong.direction ? `${DIRECTION_WORD[strong.direction]} ` : "";
  return {
    code: STRONG_WIND_EFFECT_CODE,
    severity: "severe",
    verdictCeiling: STRONG_WIND_SCORE_CEILING,
    // Floor, not round, as the chop sentence does: 14.6 mph must not print as 15.
    message: `Too much ${word}wind at ${Math.floor(wind.speedMph)} mph`,
  };
}
