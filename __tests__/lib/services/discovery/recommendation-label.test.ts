import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";
import { resolveRecommendationLabel } from "@/lib/services/discovery/recommendation-label";

const mockScore = jest.fn();
const mockProfile = { id: "profile" };
const mockSnapshot = { id: "snapshot" };
const mockCharacter = { label: "Decent", category: "medium-mixed" };
const mockGetRecommendationLabel = jest.fn((score: number) => (score >= 70 ? "Worth it" : "Maybe"));

jest.mock("@/lib/domains/scoring", () => ({
  beachToSpotProfile: jest.fn(() => mockProfile),
  getDiscoveryScoringEngine: jest.fn(() => ({ score: mockScore })),
  forecastToSnapshot: jest.fn(() => mockSnapshot),
  getConditionCharacter: jest.fn(() => mockCharacter),
}));

jest.mock("@/lib/services/discovery/response-formatter", () => ({
  getRecommendationLabel: (score: number) => mockGetRecommendationLabel(score),
}));

describe("resolveRecommendationLabel", () => {
  const beach = {} as Beach;
  const forecast = {} as EnhancedForecastEntity;

  beforeEach(() => {
    jest.clearAllMocks();
    mockScore.mockReturnValue({ total: 64 });
  });

  it("labels by the score alone, whatever the condition character", () => {
    expect(resolveRecommendationLabel({ beach, forecast, score: 72 })).toEqual({
      label: "Worth it",
      character: mockCharacter,
    });
    expect(mockScore).toHaveBeenCalledWith({
      profile: mockProfile,
      snapshot: mockSnapshot,
      window: null,
      preferences: null,
    });
  });

  it("falls back to the score-only label when character derivation fails", () => {
    mockScore.mockImplementationOnce(() => {
      throw new Error("scoring failed");
    });

    expect(resolveRecommendationLabel({ beach, forecast, score: 64 })).toEqual({
      label: "Maybe",
      character: undefined,
    });
    expect(mockGetRecommendationLabel).toHaveBeenCalledWith(64);
  });
});
