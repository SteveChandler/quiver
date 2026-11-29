/**
 * Break shape: does the hour's surf peel or close out?
 *
 * One rule for every surface (scored API, surf call text, Conditions Scene). The two existing closeout rules win
 * first, so this never says "peeling" when the score already calls a closeout. Then break type: points and reefs
 * have fixed bottoms that peel. Beach breaks depend on the sandbars, which we cannot see, so the only signal is the
 * wave angle at the break: a swell square to the beach closes out, an angled one peels.
 *
 * The angle at the break comes from Snell's law (sin θ / c is constant along a ray over parallel contours), refracted
 * from the CDIP MOP angle at ~10 m depth when the beach has a MOP point and the hour is in the MOP forecast. MOP
 * includes the island shadowing and the shelf refraction that the offshore angle misses. The offshore-angle fallback
 * (offshore swell against the beach aspect) is off; see OFFSHORE_ANGLE_FALLBACK_ENABLED.
 *
 * Not calibrated against observed peel/closeout (no labels exist yet). It shapes the scene and copy only; it adds no
 * score ceiling.
 */

import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";
import { angleDifference } from "@/lib/domains/shared";
import { breakTypeFamilies } from "@/lib/scoring/break-family";
import { closeoutSizeEffect } from "./closeout-size";
import { detectSetupRisk } from "./scorers/setup-risk-scorer";
import { beachToSpotProfile, forecastToSnapshot } from "./discovery-adapter";

export type BreakShapeLabel = "peeling" | "mixed" | "closing_out";
export type BreakShapeBasis = "closeout_size" | "low_tide_heavy" | "break_type" | "mop_angle" | "offshore_angle";

export interface BreakShape {
  /** 0 = the whole wave closes out at once, 1 = a clean peel. */
  peel: number;
  label: BreakShapeLabel;
  basis: BreakShapeBasis;
  /** Wave angle to the shore normal at the break, degrees; null when the break type decided. */
  breakAngleDeg: number | null;
}

export interface BreakAngleInput {
  directionDeg: number;
  shoreNormalDeg: number;
  periodS: number;
  /** Depth of the given direction; null = deep water (offshore swell). */
  referenceDepthM: number | null;
}

export interface BreakShapeInput {
  breakType: string | null | undefined;
  faceHeightFt: number | null | undefined;
  closeoutSize: boolean;
  lowTideHeavy: boolean;
  /** Null when no direction, normal or period is known. */
  mopAngle: BreakAngleInput | null;
  offshoreAngle: BreakAngleInput | null;
}

const G = 9.81;
const FT_TO_M = 0.3048;
/** McCowan breaker index: waves break at a depth of about H / 0.78. */
const BREAKER_INDEX = 0.78;
const MIN_BREAKER_DEPTH_M = 0.5;
/** Under this face height there is no shape to call. */
const MIN_FACE_FT = 1;
/** Further than this from the shore normal the swell runs along or away from the beach. */
const MAX_INCIDENCE_DEG = 85;
/** At or above this angle at the break, a beach break peels fully. */
const FULL_PEEL_BREAK_ANGLE_DEG = 10;
const CLOSEOUT_PEEL = 0.1;
const BREAK_TYPE_PEEL: Record<string, number> = { point: 0.85, reef: 0.7 };
const LABEL_CUTS = { closingOutBelow: 0.35, mixedBelow: 0.65 } as const;

/** Linear-dispersion wavelength (Fenton & McKee 1990, within 1.7% everywhere). */
function celerity(periodS: number, depthM: number | null): number {
  const deepLength = (G * periodS * periodS) / (2 * Math.PI);
  if (depthM === null) return deepLength / periodS;
  const length = deepLength * Math.pow(Math.tanh(Math.pow((2 * Math.PI * depthM) / deepLength, 0.75)), 2 / 3);
  return length / periodS;
}

/** The wave angle to the shore normal at the break, or null when the swell does not reach this shore. */
export function breakAngleDeg(angle: BreakAngleInput, faceHeightFt: number): number | null {
  if (![angle.directionDeg, angle.shoreNormalDeg, angle.periodS, faceHeightFt].every(Number.isFinite)) return null;
  if (angle.periodS <= 0) return null;
  const incidence = angleDifference(angle.directionDeg, angle.shoreNormalDeg);
  if (incidence > MAX_INCIDENCE_DEG) return null;
  const breakerDepth = Math.max(MIN_BREAKER_DEPTH_M, (faceHeightFt * FT_TO_M) / BREAKER_INDEX);
  const ratio = celerity(angle.periodS, breakerDepth) / celerity(angle.periodS, angle.referenceDepthM);
  const sinBreak = Math.min(1, Math.sin((incidence * Math.PI) / 180) * Math.min(1, ratio));
  return (Math.asin(sinBreak) * 180) / Math.PI;
}

export function breakShapeLabel(peel: number): BreakShapeLabel {
  if (peel < LABEL_CUTS.closingOutBelow) return "closing_out";
  if (peel < LABEL_CUTS.mixedBelow) return "mixed";
  return "peeling";
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

function shape(peel: number, basis: BreakShapeBasis, angle: number | null): BreakShape {
  const rounded = round2(Math.max(0, Math.min(1, peel)));
  return { peel: rounded, label: breakShapeLabel(rounded), basis, breakAngleDeg: angle === null ? null : round2(angle) };
}

/** Null when there is no surf or no signal: the scene then draws its neutral wave. */
export function resolveBreakShape(input: BreakShapeInput): BreakShape | null {
  const face = input.faceHeightFt;
  if (face == null || !Number.isFinite(face) || face < MIN_FACE_FT) return null;
  if (input.closeoutSize) return shape(CLOSEOUT_PEEL, "closeout_size", null);
  if (input.lowTideHeavy) return shape(CLOSEOUT_PEEL, "low_tide_heavy", null);

  const families = breakTypeFamilies(input.breakType) ?? [];
  const fixedBottom = Math.max(-1, ...families.map((family) => BREAK_TYPE_PEEL[family] ?? -1));
  if (fixedBottom >= 0) return shape(fixedBottom, "break_type", null);

  const sources: Array<[BreakAngleInput | null, BreakShapeBasis]> = [
    [input.mopAngle, "mop_angle"],
    [input.offshoreAngle, "offshore_angle"],
  ];
  for (const [angle, basis] of sources) {
    if (!angle) continue;
    const atBreak = breakAngleDeg(angle, face);
    if (atBreak === null) continue;
    return shape(atBreak / FULL_PEEL_BREAK_ANGLE_DEG, basis, atBreak);
  }
  return null;
}

export interface MopStepForShape {
  at: string;
  tpS: number;
  dpDeg: number;
}

/** A MOP step stands for the forecast hour only within half its 3 h spacing. */
const MOP_MATCH_WINDOW_MS = 90 * 60 * 1000;
const MOP_REFERENCE_DEPTH_M = 10;
/**
 * Off: at the 120 MOP-mapped California beaches the offshore-angle label agreed with the MOP label on 40% of hours
 * (4,799 hours, 2026-11-29), and the MOP label did not change with the offshore angle. The stored offshore direction
 * is a 16-point compass word and sits a median 28° from the MOP direction. A wrong peel is worse than none, so
 * beaches without MOP get null (the scene's neutral wave). `scripts/measure-break-shape.ts` re-measures it.
 */
export const OFFSHORE_ANGLE_FALLBACK_ENABLED = false;

function nearestMopStep(steps: readonly MopStepForShape[], atIso: string): MopStepForShape | null {
  const at = Date.parse(atIso);
  if (!Number.isFinite(at)) return null;
  let best: MopStepForShape | null = null;
  let bestGap = Infinity;
  for (const step of steps) {
    const gap = Math.abs(Date.parse(step.at) - at);
    if (gap < bestGap) {
      best = step;
      bestGap = gap;
    }
  }
  return bestGap <= MOP_MATCH_WINDOW_MS ? best : null;
}

function finiteOrNull(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : null;
}

/** The break shape for one scored hour, from the same snapshot and closeout rules the score uses. */
export function breakShapeForForecast(
  forecast: EnhancedForecastEntity,
  beach: Beach,
  mopSteps: readonly MopStepForShape[] | null,
  { offshoreFallback = OFFSHORE_ANGLE_FALLBACK_ENABLED }: { offshoreFallback?: boolean } = {},
): BreakShape | null {
  const snapshot = forecastToSnapshot(forecast);
  const profile = beachToSpotProfile(beach);
  const face = snapshot.waveHeightKnown ? snapshot.waveHeight : null;
  const mop = mopSteps && beach.mop_shore_normal_deg != null ? nearestMopStep(mopSteps, forecast.forecast_at) : null;
  // The dominant train, the same one the swell-alignment scorer reads.
  const offshoreDirection = finiteOrNull(snapshot.waveDirection);
  const offshorePeriod = snapshot.wavePeriod > 0 ? snapshot.wavePeriod : null;
  return resolveBreakShape({
    breakType: beach.break_type,
    faceHeightFt: face,
    closeoutSize: closeoutSizeEffect(beach.id, face) !== null,
    lowTideHeavy: detectSetupRisk({ profile, snapshot, window: null, preferences: null }) !== null,
    mopAngle: mop
      ? { directionDeg: mop.dpDeg, shoreNormalDeg: beach.mop_shore_normal_deg as number, periodS: mop.tpS, referenceDepthM: MOP_REFERENCE_DEPTH_M }
      : null,
    offshoreAngle:
      offshoreFallback && beach.aspect_deg != null && offshoreDirection != null && offshorePeriod != null
        ? { directionDeg: offshoreDirection, shoreNormalDeg: beach.aspect_deg, periodS: offshorePeriod, referenceDepthM: null }
        : null,
  });
}
