/**
 * Scoring Engine
 *
 * Orchestrates multiple scorer plugins to compute a composite score.
 *
 * Design principles:
 * - Plugins are weighted and normalized
 * - Any plugin can trigger a "skip" (disqualifying condition)
 * - Results are aggregated into a composite score
 * - Pure functional design - no side effects
 */

import type {
  ScorerInput,
  ScorerPlugin,
  ScorerResult,
  CompositeScore,
  MatchQuality,
  ScoringDecisionEffect,
} from "./types";
import { DEFAULT_SCORING_CONFIG } from "./types";
import { dedupeReasons, formatHeightBand, formatSmallSurf, oneSizeStory, takeReasons, type ReasonCode } from "./reason-sentences";
import { waveHeightCeiling } from "./wave-height-ceiling";
import { windChopCeiling } from "./wind-chop-ceiling";
import { isTideSwingEnabled } from "@/lib/flags/tide-swing";
import { TIDE_EFFECT_CODES } from "./tide-swing";
import { CLOSEOUT_SIZE_VERDICT_CEILING, closeoutSizeEffect } from "./closeout-size";
import { strongWindEffect } from "./strong-wind";

/**
 * Scoring engine that orchestrates multiple scorer plugins.
 */
export class ScoringEngine {
  private readonly scorers: ScorerPlugin[] = [];
  /**
   * Register a scorer plugin.
   * Returns this for chaining.
   */
  register(scorer: ScorerPlugin): this {
    this.scorers.push(scorer);
    return this;
  }

  /**
   * Register multiple scorer plugins.
   */
  registerAll(scorers: ScorerPlugin[]): this {
    scorers.forEach((s) => this.register(s));
    return this;
  }

  /**
   * Get registered scorer names.
   */
  getScorerNames(): string[] {
    return this.scorers.map((s) => s.name);
  }

  /**
   * Run all scorers and compute composite score.
   */
  score(input: ScorerInput): CompositeScore {
    if (this.scorers.length === 0) {
      return this.createEmptyResult("No scorers registered");
    }

    const results: ScorerResult[] = [];

    // Run all scorers
    for (const scorer of this.scorers) {
      try {
        const result = scorer.score(input);
        results.push(result);

        // Early exit if any scorer triggers skip
        if (result.skip) {
          return this.createSkipResult(
            result.skipReason ?? "Conditions not favorable",
            results,
            input,
          );
        }
      } catch (error) {
        // Log error but continue with other scorers
        console.error(`Scorer ${scorer.name} threw error:`, error);
      }
    }

    // Aggregate results
    return this.aggregateResults(results, input);
  }

  /**
   * Aggregate individual scorer results into composite score.
   */
  private aggregateResults(
    results: ScorerResult[],
    input: ScorerInput,
  ): CompositeScore {
    // Filter out zero-weight results
    const weightedResults = results.filter((r) => r.weight > 0);

    if (weightedResults.length === 0) {
      return this.createEmptyResult("No weighted scores available");
    }

    // Normalize weights
    const totalWeight = weightedResults.reduce((sum, r) => sum + r.weight, 0);

    // Compute weighted average
    let weightedSum = 0;
    const subscores = new Map<string, number>();
    const allReasons: string[] = [];
    const allWarnings: string[] = [];
    const allWarningCodes: ReasonCode[] = [];
    const allEffects: ScoringDecisionEffect[] = [];
    const allReasonCodes: ReasonCode[] = [];

    for (const result of weightedResults) {
      const normalizedWeight = result.weight / totalWeight;
      weightedSum += result.score * normalizedWeight;
      subscores.set(result.name, result.score);
      allReasons.push(...result.reasons);
      // The base scorer formats `reasons` from `reasonFacts` in order, so the codes line up.
      allReasonCodes.push(...result.reasons.map((_, index) => result.reasonFacts?.[index]?.code ?? null));
      allWarnings.push(...result.warnings);
      allWarningCodes.push(...result.warnings.map(() => null));
      allEffects.push(...(result.effects ?? []));
    }

    const closeout = closeoutSizeEffect(input.profile.id, input.snapshot.waveHeight);
    if (closeout) allEffects.push(closeout);
    const wind = strongWindEffect(input.snapshot.wind, input.profile.windThresholds);
    if (wind) allEffects.push(wind);

    const rawTotal = Math.round(weightedSum);

    // Apply post-composite quality ceilings. The underlying subscores remain
    // transparent, but the final band must not overstate marginal surf.
    const ceiling = waveHeightCeiling(input.snapshot.waveHeight);
    const chopCeiling = windChopCeiling(input, subscores);
    const effectCeiling = allEffects.reduce(
      (current, effect) => Math.min(current, effect.verdictCeiling ?? 100),
      100,
    );
    const total = Math.min(
      rawTotal,
      ceiling,
      chopCeiling?.ceiling ?? 100,
      effectCeiling,
    );

    if (ceiling < rawTotal) {
      const capMessage = formatSmallSurf(input.snapshot.waveHeight);
      allReasons.push(capMessage);
      allReasonCodes.push("cap_small_surf");
      allWarnings.push(capMessage);
      allWarningCodes.push("cap_small_surf");
    }
    if (chopCeiling && chopCeiling.ceiling < rawTotal) {
      allReasons.push(chopCeiling.reason);
      allReasonCodes.push(chopCeiling.code);
      allWarnings.push(chopCeiling.reason);
      allWarningCodes.push(chopCeiling.code);
    }
    if (effectCeiling < rawTotal) {
      for (const effect of allEffects) {
        if (
          effect.verdictCeiling !== undefined &&
          effect.verdictCeiling < rawTotal &&
          // The chop sentence already names this wind; one warning is enough.
          !(effect === wind && chopCeiling && chopCeiling.ceiling < rawTotal) &&
          !allWarnings.includes(effect.message)
        ) {
          allWarnings.push(effect.message);
          allWarningCodes.push(null);
        }
      }
      // A binding tide effect is the headline (Week Scout takeaway); other effects keep today's order.
      const otherCeiling = Math.min(ceiling, chopCeiling?.ceiling ?? 100);
      if (isTideSwingEnabled() && effectCeiling <= otherCeiling) {
        const binding = allEffects.find(
          (effect) => TIDE_EFFECT_CODES.has(effect.code) && effect.verdictCeiling === effectCeiling,
        );
        if (binding) {
          allReasons.unshift(binding.message);
          allReasonCodes.unshift('caution_tide');
        }
      }
    }

    // Past its size cap, the closeout line leads (Week Scout takeaway), not "Bigger surf at…".
    if (closeout && CLOSEOUT_SIZE_VERDICT_CEILING < rawTotal && input.snapshot.waveHeight != null) {
      allReasons.unshift(`Likely closing out at ${formatHeightBand(input.snapshot.waveHeight)}.`);
      allReasonCodes.unshift('caution_size_over');
    }

    const matchQuality = this.classifyScore(total);
    const shownWarnings = takeReasons(
      dedupeReasons({ reasons: allWarnings, reasonCodes: allWarningCodes }),
      DEFAULT_SCORING_CONFIG.maxReasons,
    );
    const shownReasons = takeReasons(
      oneSizeStory(dedupeReasons({ reasons: allReasons, reasonCodes: allReasonCodes }), allWarningCodes),
      DEFAULT_SCORING_CONFIG.maxReasons,
    );

    // Get confidence from input snapshot
    const confidence = input.snapshot.confidence;

    return {
      total,
      subscores,
      matchQuality,
      reasons: shownReasons.reasons,
      reasonCodes: shownReasons.reasonCodes,
      warnings: shownWarnings.reasons,
      warningCodes: shownWarnings.reasonCodes,
      skipReason: null,
      confidence,
      effects: dedupeEffects(allEffects),
    };
  }

  /**
   * Classify score into quality bucket.
   */
  private classifyScore(score: number): MatchQuality {
    const { qualityThresholds } = DEFAULT_SCORING_CONFIG;

    if (score >= qualityThresholds.perfect) return "perfect";
    if (score >= qualityThresholds.excellent) return "excellent";
    if (score >= qualityThresholds.good) return "good";
    if (score >= qualityThresholds.fair) return "fair";
    return "skip";
  }

  /**
   * Create result for skip condition.
   */
  private createSkipResult(
    reason: string,
    results: ScorerResult[],
    input: ScorerInput,
  ): CompositeScore {
    const wind = strongWindEffect(input.snapshot.wind, input.profile.windThresholds);
    const subscores = new Map<string, number>();
    results.forEach((r) => subscores.set(r.name, r.score));

    const allWarnings = results.flatMap((r) => r.warnings);

    return {
      total: 0,
      subscores,
      matchQuality: "skip",
      reasons: [],
      warnings: this.dedupeAndLimit(
        [reason, ...allWarnings],
        DEFAULT_SCORING_CONFIG.maxReasons,
      ),
      skipReason: reason,
      confidence: 0,
      effects: dedupeEffects([...results.flatMap((result) => result.effects ?? []), ...(wind ? [wind] : [])]),
    };
  }

  /**
   * Create empty result when no scoring possible.
   */
  private createEmptyResult(reason: string): CompositeScore {
    return {
      total: 0,
      subscores: new Map(),
      matchQuality: "skip",
      reasons: [],
      warnings: [reason],
      skipReason: reason,
      confidence: 0,
      effects: [],
    };
  }

  /**
   * Deduplicate and limit array of strings.
   */
  private dedupeAndLimit(items: string[], limit: number): string[] {
    const unique = [...new Set(items)];
    return unique.slice(0, limit);
  }
}

function dedupeEffects(
  effects: ScoringDecisionEffect[],
): ScoringDecisionEffect[] {
  const seen = new Set<string>();
  return effects.filter((effect) => {
    const key = `${effect.code}:${effect.message}:${effect.verdictCeiling ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
