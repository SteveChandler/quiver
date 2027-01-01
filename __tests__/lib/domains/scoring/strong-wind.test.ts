import { beachToSpotProfile, forecastToSnapshot, getConditionCharacter } from "@/lib/domains/scoring";
import { isStrongWind, strongWindEffect } from "@/lib/domains/scoring/strong-wind";
import { nativeScoreInputsFromForecast, scoreNativeConditionInputs } from "@/lib/scoring/native-condition-score";
import { scoreWindowConditionDetails, scoreWindowWithComposite } from "@/lib/services/discovery/window-selector/window-scorer";
import { canonicalCandidateVerdict } from "@/lib/recommendations/canonical-decision/engine";
import type { CanonicalDecisionCandidate } from "@/lib/recommendations/canonical-decision/types";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

// La Jolla Shores: offshore is SE (135), 30 degrees either side.
const BEACH = {
  id: "ljs", name: "La Jolla Shores", slug: "la-jolla-shores", lat: 32.86, lon: -117.26,
  break_type: "beach", skill_level: "beginner", timezone: "America/Los_Angeles",
  wind_offshore_deg: 135, wind_offshore_tol_deg: 30, aspect_deg: 298,
} as unknown as Beach;

const hour = (mph: number, deg: number | null): EnhancedForecastEntity => ({
  id: "row", beach_id: "ljs", forecast_at: "2027-01-01T15:00:00Z", data_source: "NOAA_GFS",
  wave_height: "4 ft", wave_period: "16s", swell_1_period: "16s", swell_1_height: "4 ft", swell_1_direction: "W",
  wind_speed: `${mph} mph`, wind_direction_deg: deg, wind_direction: null,
  tide_height: "3 ft", tide_status: "Falling", confidence_score: 90,
} as unknown as EnhancedForecastEntity);

describe("isStrongWind", () => {
  it.each([
    ["offshore", 135, 21.9, false], ["offshore", 135, 22, true],
    ["side-shore", 180, 14.9, false], ["side-shore", 180, 15, true],
    ["onshore", 315, 14.9, false], ["onshore", 315, 15, true],
    ["unknown", null, 21.9, false], ["unknown", null, 22, true],
  ] as const)("%s wind from %s at %s mph: %s", (_name, deg, mph, expected) => {
    expect(isStrongWind(mph, deg, BEACH)).toBe(expected);
  });

  it("says nothing about a missing speed", () => {
    expect(isStrongWind(null, 135, BEACH)).toBe(false);
  });
});

describe("strong wind in the rating", () => {
  // The 2027-01-01 case: 23 mph at the edge of offshore read FAIR on Home and MEH on the beach page.
  it.each([[23, 160], [16, 180], [16, 315]])("holds %s mph from %s degrees in MEH on every score path", (mph, deg) => {
    const row = hour(mph, deg);
    const { aspect_deg: _aspect, ...partial } = BEACH;
    const details = scoreWindowConditionDetails(row, BEACH, "intermediate");

    expect(scoreNativeConditionInputs(nativeScoreInputsFromForecast(row, null, BEACH), "intermediate")).toBeLessThan(40);
    expect(details.score).toBeLessThan(40);
    expect(details.decisionCeiling).toBe(39);
    expect(scoreWindowConditionDetails(row, partial as Beach, "intermediate").score).toBe(details.score);
    expect(scoreWindowWithComposite(row, BEACH).total).toBeLessThan(40);
  });

  it("keeps light offshore wind above no wind", () => {
    const score = (mph: number) => scoreWindowConditionDetails(hour(mph, 135), BEACH, "intermediate").score;
    expect(score(8)).toBeGreaterThanOrEqual(score(0));
    expect(score(8)).toBeGreaterThanOrEqual(70);
  });

  it("names the wind once", () => {
    for (const row of [hour(23, 135), hour(16, 315)]) {
      const { warnings } = scoreWindowWithComposite(row, BEACH);
      expect(warnings.filter((warning) => / mph/.test(warning))).toHaveLength(1);
    }
  });

  it("labels a windy hour as blown out even when the direction is unknown", () => {
    const label = (mph: number, deg: number | null) => {
      const row = hour(mph, deg);
      return getConditionCharacter(forecastToSnapshot(row), beachToSpotProfile(BEACH), scoreWindowWithComposite(row, BEACH)).label;
    };
    expect(label(23, 160)).toBe("Blown out — too much wind");
    expect(label(23, null)).toBe("Blown out — too much wind");
    expect(label(21, null)).not.toMatch(/blown out/i);
  });

  it("is not lifted back to a maybe by a strong personal match", () => {
    const effect = strongWindEffect({ speedMph: 23, directionDeg: 160 }, { offshoreDeg: 135, offshoreToleranceDeg: 30 });
    expect(effect?.message).toBe("Too much offshore wind at 23 mph");
    const candidate = {
      candidateId: "c", beachId: "ljs", beachName: "La Jolla Shores", beachSkillLevel: "beginner",
      windowStart: "2027-01-01T15:00:00Z", windowEnd: "2027-01-01T17:00:00Z", timezone: "America/Los_Angeles",
      forecastId: "row", forecastAt: "2027-01-01T15:00:00Z", waveHeight: "4 ft", utilityScore: 39,
      personalMatch: { score: 9, label: "GOOD", confidence: "high", sessionCount: 30, similarSessionCount: 8, reasons: [] },
    } as unknown as CanonicalDecisionCandidate;
    expect(canonicalCandidateVerdict(candidate, "intermediate")).toBe("maybe");
    expect(canonicalCandidateVerdict({ ...candidate, effects: [effect!] }, "intermediate")).toBe("no");
  });
});
