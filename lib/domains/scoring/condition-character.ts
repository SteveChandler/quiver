/**
 * Condition Character Classifier (Domain Engine)
 *
 * Ports the legacy `getConditionCharacter()` decision tree from
 * `lib/scoring/surf-conditions-scorer.ts` onto the new domain-driven
 * inputs (ConditionsSnapshot, SpotProfile, CompositeScore).
 *
 * BEHAVIOUR-PRESERVING: same inputs MUST produce the same `category`
 * + `label` strings as the legacy classifier. The scoring numbers
 * change (legacy subscores are 0-25/0-20/0-20/0-15; new engine
 * subscores are 0-100), but the qualitative classification does not.
 *
 * THRESHOLD TRANSLATION (legacy → domain engine):
 *   - Legacy `subscores.windAlignment >= 14` (70% of MAX_WIND_ALIGNMENT=20)
 *     becomes `(composite.subscores.get('windQuality') ?? 0) >= 70`.
 *   - Legacy `subscores.tideFit >= 11` (~70% of MAX_TIDE_FIT=15)
 *     becomes `(composite.subscores.get('tideFit') ?? 0) >= 70`.
 *   - Legacy `subscores.windAlignment >= 12` (60% of MAX_WIND_ALIGNMENT=20,
 *     used for the large-clean branch) becomes `... >= 60`.
 *
 * WIND SKIP-GATE OWNERSHIP (PR 4):
 *   Wind skip semantics flow entirely through `windQualityScorer`'s tier
 *   table — when the scorer returns `skip = true` (Blown-out tier: ≥22 mph
 *   onshore-or-cross OR ≥30 mph offshore), the composite carries that
 *   skip reason and the classifier reads `skipReason` directly instead of
 *   re-deriving thresholds. The legacy 25/10 hard-coded constants from
 *   `lib/scoring/surf-conditions-scorer.ts` are intentionally NOT mirrored
 *   here — see PR 4 commit body for the consolidation rationale.
 *
 * Priority-ordered decision tree (first match wins):
 *   skip → flat → small (weak/quality/clean)
 *        → medium (clean/mixed/rough)
 *        → large (clean/rough)
 */

import type { ConditionsSnapshot } from '../conditions/types';
import type { SpotProfile } from '../spot-profile/types';
import type { CompositeScore } from './types';
import { angleDifference } from '../shared';
import {
  classifyDirection,
  isBlownOutWind,
  isWindQualityUnknown,
  type WindDirectionClass,
} from './scorers/wind-quality-scorer';
import { FLAT_CONDITIONS_SKIP_REASON } from './scorers/base-conditions-scorer';
import { LOW_TIDE_HEAVY_SWELL_WARNING } from './scorers/setup-risk-scorer';
import { STRONG_WIND_EFFECT_CODE } from './strong-wind';

/**
 * Condition character categories (mirrors legacy `lib/scoring/types.ts`).
 *
 * `medium-rough` was introduced in PR 4 — it sits between `medium-mixed` and
 * `skip` for 2-5 ft days where the wind-quality subscore has cratered the
 * recommendation but the swell is still rideable on paper. Used to gate
 * `recommendationLabel` so a 75-ish score in the excellent band can still
 * downgrade to `Maybe` when the wind is bad.
 */
export type ConditionCharacterCategory =
  | 'flat'
  | 'small-weak'
  | 'small-quality'
  | 'small-clean'
  | 'medium-clean'
  | 'medium-mixed'
  | 'medium-rough'
  | 'large-clean'
  | 'large-rough'
  | 'skip';

/**
 * Human-readable condition character with category and display label.
 * Re-export of the legacy shape so consumers can migrate one type at a time.
 */
export interface ConditionCharacter {
  /** Short descriptive label, e.g. "Small but powerful — long-period energy" */
  label: string;
  category: ConditionCharacterCategory;
}

/** Which small-weak branch the classifier took. */
export type SmallWeakReason = 'onshore-chop' | 'weak-swell' | 'marginal';

/**
 * The character plus the small-weak branch. The reason sits beside the
 * character, not on it, because callers serialize the whole character.
 */
interface ConditionCharacterDetails {
  character: ConditionCharacter;
  smallWeakReason: SmallWeakReason | null;
}

function withoutReason(character: ConditionCharacter): ConditionCharacterDetails {
  return { character, smallWeakReason: null };
}

/**
 * Subscore thresholds in the new 0-100 space (translated from legacy
 * 0-20/0-15 fractions — see file header for the full mapping).
 *
 * `WIND_QUALITY_ROUGH_THRESHOLD` is the PR 4 tier-rework gate that
 * separates `medium-mixed` from `medium-rough`. Tuned against the
 * Horseshoe (windQuality ~60 at 10mph cross / 13s / 2.3ft → still
 * `medium-mixed`) and OB Pier (windQuality ~22 at 12mph onshore / 6s /
 * 1.4ft → small bucket, never reaches medium classifier) scenarios.
 */
const WIND_QUALITY_GOOD_THRESHOLD = 70;
const WIND_QUALITY_CLEAN_THRESHOLD = 60;
const WIND_QUALITY_ROUGH_THRESHOLD = 30;
const TIDE_FIT_GOOD_THRESHOLD = 70;

/**
 * Calculate angular fit between a swell direction and the spot's swell window.
 *
 * Ported from legacy `calculateSwellDirectionFit` so the small-quality branch
 * preserves identical thresholds (`directionFit >= 0.85` and `>= 0.4`).
 *
 * Returns 0.0 (worst) to 1.0 (ideal). Uses the SpotProfile's pre-computed
 * `centerDeg` + `halfWidthDeg`.
 *
 * Algorithm (matches legacy):
 *   - 0.5 fallback when direction is null
 *   - 1.0 when |swell − center| ≤ halfwidth
 *   - Linear decay over 75° beyond halfwidth, clamped to 0
 */
function calculateSwellDirectionFit(
  swellDirection: number | null,
  profile: SpotProfile
): number {
  if (swellDirection == null) return 0.5;

  const { centerDeg, halfWidthDeg } = profile.swellWindow;
  // Note: SpotProfile always has center/halfwidth (defaults to full circle
  // 180° halfwidth when DB is null), so the legacy "no window configured"
  // 0.5 fallback is implicitly handled by the full-circle default.
  const diff = angleDifference(swellDirection, centerDeg);

  if (diff <= halfWidthDeg) return 1.0;

  const decayRange = 75; // degrees of decay past halfwidth (matches legacy)
  const excess = diff - halfWidthDeg;
  const fit = Math.max(0, 1.0 - excess / decayRange);
  return parseFloat(fit.toFixed(4));
}

/**
 * Check if wind is onshore for character classification.
 *
 * Ported from legacy `isWindOnshoreForCharacter`. Onshore is defined as
 * within `tolerance` of the pure onshore direction (180° from offshore),
 * which is narrower than the wind-quality scorer's three-tier classification.
 */
function isWindOnshoreForCharacter(
  windSpeed: number | null,
  windDirection: number | null,
  profile: SpotProfile
): boolean {
  if (windSpeed === null || windDirection === null) return false;
  const { offshoreDeg, offshoreToleranceDeg } = profile.windThresholds;
  if (offshoreDeg === null) return false;
  const onshoreDir = (offshoreDeg + 180) % 360;
  return (
    windSpeed > 0 &&
    angleDifference(windDirection, onshoreDir) <= offshoreToleranceDeg
  );
}

/**
 * Why an hour is a skip, with that hour's own numbers, so the condition label
 * and the Daily Call why sentence can't name different causes.
 */
export type SkipCause =
  /** `direction` is null when the hour is too windy from any side and nobody knows which. */
  | { kind: 'wind'; speedMph: number; direction: WindDirectionClass | null }
  | { kind: 'flat' }
  /** A flat skip on a row with no wave height: the scorer read the missing height as 0 ft. */
  | { kind: 'no-data' }
  | { kind: 'setup-risk' }
  | { kind: 'other' };

/** The label for an hour whose row has no wave height, which must never read as flat. */
const NO_SIZE_FORECAST_LABEL = 'No size forecast yet';

/** The hour's wind against the spot's offshore bearing; null when it can't be judged. */
function hourWind(
  snapshot: ConditionsSnapshot,
  profile: SpotProfile
): { speedMph: number; direction: WindDirectionClass } | null {
  const { speedMph, directionDeg } = snapshot.wind;
  const { offshoreDeg, offshoreToleranceDeg } = profile.windThresholds;
  if (speedMph === null || !Number.isFinite(speedMph) || directionDeg === null || offshoreDeg === null) {
    return null;
  }
  return { speedMph, direction: classifyDirection(directionDeg, offshoreDeg, offshoreToleranceDeg) };
}

/**
 * Read the skip cause off the composite's skip reason (only
 * `windQualityScorer`'s Blown-out tier is about wind) and the same hour's
 * wind. Unknown wind is neutral and unspoken. Null when the hour isn't a skip.
 */
export function getSkipCause(
  snapshot: ConditionsSnapshot,
  profile: SpotProfile,
  composite: CompositeScore
): SkipCause | null {
  const skipReason = composite.skipReason;
  const wind = hourWind(snapshot, profile);
  if (!skipReason) {
    // Strong wind rates MEH before the scorer calls it blown out; the label must say why.
    const speedMph = snapshot.wind.speedMph;
    return speedMph !== null && composite.effects?.some((effect) => effect.code === STRONG_WIND_EFFECT_CODE)
      ? { kind: 'wind', speedMph: Math.round(speedMph), direction: wind?.direction ?? null }
      : null;
  }
  if (skipReason === LOW_TIDE_HEAVY_SWELL_WARNING) return { kind: 'setup-risk' };

  if (skipReason === FLAT_CONDITIONS_SKIP_REASON) {
    // The flat check ends scoring before the wind scorer runs, so a flat
    // hour's reason never says the wind blows it out. Blown out outranks flat.
    if (!wind || !isBlownOutWind(wind.speedMph, wind.direction)) {
      return snapshot.waveHeightKnown === false ? { kind: 'no-data' } : { kind: 'flat' };
    }
  } else if (!wind || !skipReason.toLowerCase().startsWith('blown out')) {
    return { kind: 'other' };
  }
  return { kind: 'wind', speedMph: Math.round(wind.speedMph), direction: wind.direction };
}

/** The condition label for a skip cause. */
export function getSkipCharacter(cause: SkipCause): ConditionCharacter {
  if (cause.kind === 'wind') {
    return cause.direction === 'onshore'
      ? { category: 'skip', label: 'Onshore wind — conditions blown out' }
      : { category: 'skip', label: 'Blown out — too much wind' };
  }
  if (cause.kind === 'flat') {
    return { category: 'skip', label: 'Flat — rest day' };
  }
  if (cause.kind === 'no-data') {
    return { category: 'skip', label: NO_SIZE_FORECAST_LABEL };
  }
  if (cause.kind === 'setup-risk') {
    return { category: 'skip', label: 'Likely closing out — dropping low tide' };
  }
  return { category: 'skip', label: 'Skip — conditions not favorable' };
}

/**
 * Determine the qualitative condition character.
 *
 * Priority-ordered decision tree (first matching rule wins):
 *   1. Skip — blown out, flat, or a setup risk (per `getSkipCause`)
 *   2. Flat — barely anything to surf (< 0.5ft)
 *   3. Small (0.5–2ft) — weak / quality / clean / fallback
 *   4. Medium (2–5ft) — clean / mixed
 *   5. Large (5ft+) — clean / rough
 *
 * @param snapshot - Current conditions snapshot (wave, wind, etc.)
 * @param profile - Spot profile (offshore direction, swell window, break type)
 * @param composite - Already-computed composite score (0-100 subscores)
 * @returns ConditionCharacter with category + display label
 */
export function getConditionCharacter(
  snapshot: ConditionsSnapshot,
  profile: SpotProfile,
  composite: CompositeScore
): ConditionCharacter {
  return getConditionCharacterDetails(snapshot, profile, composite).character;
}

/**
 * `getConditionCharacter` plus which small-weak branch it took
 * (null for every other category).
 */
export function getConditionCharacterDetails(
  snapshot: ConditionsSnapshot,
  profile: SpotProfile,
  composite: CompositeScore
): ConditionCharacterDetails {
  const waveHeight = snapshot.waveHeight;
  const wavePeriod = snapshot.wavePeriod;
  const windSpeed = snapshot.wind.speedMph;
  const windDirection = snapshot.wind.directionDeg;

  const isOnshore = isWindOnshoreForCharacter(windSpeed, windDirection, profile);
  // Unknown wind is neutral and unspoken: no wind words, no wind-driven downgrade.
  const windUnknown = isWindQualityUnknown(snapshot, profile);

  // 1. Skip conditions — label by the cause, so a flat row or a setup risk
  //    never reads as wind and a blown-out flat row never reads as flat.
  const skipCause = getSkipCause(snapshot, profile, composite);
  if (skipCause) return withoutReason(getSkipCharacter(skipCause));

  // A capped sand beach above its size reads as a closeout, never "Big and clean" beside MEH.
  const closeout = composite.effects?.find((effect) => effect.code === 'closeout_size');
  if (closeout) return withoutReason({ category: 'skip', label: closeout.message });

  // 2. Flat — barely anything to surf, unless nobody measured it
  if (waveHeight < 0.5) {
    return withoutReason({ category: 'flat', label: snapshot.waveHeightKnown === false ? NO_SIZE_FORECAST_LABEL : 'Flat — rest day' });
  }

  // 3. Small waves (0.5–2ft)
  if (waveHeight < 2) {
    // Small-weak: short period wind chop (checked early, like legacy)
    if (wavePeriod < 8) {
      if (isOnshore && windSpeed !== null && windSpeed > 5) {
        return {
          character: { category: 'small-weak', label: 'Small & choppy — onshore wind' },
          smallWeakReason: 'onshore-chop',
        };
      }
      return {
        character: { category: 'small-weak', label: 'Weak swell — minimal energy' },
        smallWeakReason: 'weak-swell',
      };
    }

    // Small-quality: long period + good direction alignment + non-onshore.
    // Threshold of ≥10s matches large-clean's groundswell gate; the
    // onshore guard prevents promoting a wind-affected small day to
    // "powerful" purely because a longer-period swell sits underneath.
    if (wavePeriod >= 10 && !isOnshore) {
      // Resolve a swell direction in the same priority order legacy used:
      // primary swell first, then overall wave direction.
      const swellDirection =
        snapshot.primarySwell?.directionDeg ?? snapshot.waveDirection ?? null;
      const directionFit = calculateSwellDirectionFit(swellDirection, profile);
      if (directionFit >= 0.85) {
        return withoutReason({
          category: 'small-quality',
          label: 'Small but powerful — long-period energy',
        });
      }
      if (directionFit >= 0.4) {
        return withoutReason({
          category: 'small-quality',
          label: 'Small with some push — angled swell',
        });
      }
    }

    // Unknown wind neither blocks nor earns "clean": a neutral small day.
    if (windUnknown) {
      return withoutReason({ category: 'small-clean', label: 'Small but surfable' });
    }

    // Small-clean: light wind, not onshore (8s+ period).
    if (windSpeed !== null && windSpeed <= 5 && !isOnshore) {
      return withoutReason({ category: 'small-clean', label: 'Small & clean — glassy conditions' });
    }

    // Small-weak: onshore wind (8-11s period)
    if (isOnshore && windSpeed !== null && windSpeed > 5) {
      return {
        character: { category: 'small-weak', label: 'Small & choppy — onshore wind' },
        smallWeakReason: 'onshore-chop',
      };
    }

    // Catch-all small fallback
    return {
      character: { category: 'small-weak', label: 'Small — marginal conditions' },
      smallWeakReason: 'marginal',
    };
  }

  // 4. Medium waves (2–5ft)
  const windQuality = composite.subscores.get('windQuality') ?? 0;
  const tideFit = composite.subscores.get('tideFit') ?? 0;

  if (waveHeight < 5) {
    const tideIsGood = tideFit >= TIDE_FIT_GOOD_THRESHOLD;
    if (windUnknown) {
      return withoutReason(
        tideIsGood && wavePeriod >= 10
          ? { category: 'medium-clean', label: 'Lined up — good swell and tide' }
          : { category: 'medium-mixed', label: 'Decent — some quality in the mix' }
      );
    }
    const windIsGood = windQuality >= WIND_QUALITY_GOOD_THRESHOLD;
    if (windIsGood && tideIsGood && wavePeriod >= 10) {
      return withoutReason({ category: 'medium-clean', label: 'Lined up — clean wind, good tide' });
    }
    if (windQuality < WIND_QUALITY_ROUGH_THRESHOLD) {
      return withoutReason({
        category: 'medium-rough',
        label: 'Mixed and choppy — wind-affected',
      });
    }
    return withoutReason({ category: 'medium-mixed', label: 'Decent — some quality in the mix' });
  }

  // 5. Large waves (5ft+)
  if (windUnknown) {
    return withoutReason(
      wavePeriod >= 10
        ? { category: 'large-clean', label: 'Big groundswell — experts only' }
        : { category: 'large-rough', label: 'Big surf — experts only' }
    );
  }
  const windIsClean = windQuality >= WIND_QUALITY_CLEAN_THRESHOLD;
  if (windIsClean && wavePeriod >= 10) {
    return withoutReason({ category: 'large-clean', label: 'Big and clean — groundswell, light wind' });
  }
  return withoutReason({ category: 'large-rough', label: 'Big and rough — experts only' });
}
