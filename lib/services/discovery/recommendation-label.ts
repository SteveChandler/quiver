import {
  beachToSpotProfile,
  getDiscoveryScoringEngine,
  forecastToSnapshot,
  getConditionCharacter,
  type ConditionCharacterCategory,
} from "@/lib/domains/scoring";
import type { RecommendationLabel } from "@/lib/scoring";
import { getRecommendationLabel } from "@/lib/services/discovery/response-formatter";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

/**
 * The label of a shared rating, and the words that describe the hour. The score alone decides the
 * label, as it does for every hourly bar; the character never holds a GOOD score at Maybe.
 */
export function resolveRecommendationLabel({
  beach,
  forecast,
  score,
}: {
  beach: Beach;
  forecast: EnhancedForecastEntity;
  score: number;
}): {
  label: RecommendationLabel;
  character: { label: string; category: ConditionCharacterCategory } | undefined;
} {
  const label = getRecommendationLabel(score);
  try {
    const profile = beachToSpotProfile(beach);
    const snapshot = forecastToSnapshot(forecast);
    const composite = getDiscoveryScoringEngine().score({
      profile,
      snapshot,
      window: null,
      preferences: null,
    });
    const character = getConditionCharacter(snapshot, profile, composite);
    // Only the two fields the recommendation contract exposes.
    return { label, character: { label: character.label, category: character.category } };
  } catch {
    return { label, character: undefined };
  }
}
