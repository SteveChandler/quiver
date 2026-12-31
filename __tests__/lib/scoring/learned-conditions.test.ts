import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { preferredTideRangeFt, ratingTideRangeFt } from "@/lib/domains/shared/learned-conditions";
import { resolveWindOrientation } from "@/lib/domains/shared/wind-orientation";
import { createSpotProfile } from "@/lib/domains/spot-profile/spot-profile";
import { LEARNED_SWELL_POINTS, learnedSwellPoints } from "@/lib/scoring/learned-swell-points";
import { scoreWindowConditionDetails } from "@/lib/services/discovery/window-selector/window-scorer";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

const BEACH = {
  id: "b", name: "Test", break_type: "beach", aspect_deg: 270, wind_offshore_deg: 90, wind_offshore_tol_deg: 30,
  preferred_tide_ft_min: 1, preferred_tide_ft_max: 3, swell_window_center_deg: 270, swell_window_halfwidth_deg: 40,
  timezone: "America/Los_Angeles", lat: 32.8, lon: -117.2,
} as unknown as Beach;
const with_ = (learned_conditions: unknown, extra: object = {}) => ({ ...BEACH, ...extra, learned_conditions }) as Beach;

const row = (extra: Partial<EnhancedForecastEntity> = {}) => ({
  id: "f", beach_id: "b", forecast_at: "2027-01-02T18:00:00Z", data_source: "OPEN_METEO", wave_height: "3-4 ft",
  wave_period: "11", swell_1_period: 11, swell_1_direction: "270", wind_speed: "9 mph", wind_direction_deg: 128,
  tide_height: "3.4", tide_status: "rising", ...extra,
}) as unknown as EnhancedForecastEntity;
const score = (beach: Beach, forecast = row()) => scoreWindowConditionDetails(forecast, beach, "intermediate").score;

const tideFlag = process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED;
beforeAll(() => { process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = "true"; });
afterAll(() => {
  if (tideFlag === undefined) delete process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED;
  else process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = tideFlag;
});

describe("learned beach conditions", () => {
  it.each([null, undefined, {}, [], "x", { tide_min_ft: 2 }])("leaves the beach's own settings alone for %p", (learned) => {
    expect(ratingTideRangeFt(with_(learned))).toEqual({ minFt: 1, maxFt: 3 });
    expect(resolveWindOrientation(with_(learned))).toEqual({ offshoreDeg: 90, toleranceDeg: 30 });
    expect(score(with_(learned))).toBe(score(BEACH));
  });

  it("scores exactly as if the beach's own columns held the learned values", () => {
    const learned = with_({ tide_min_ft: 1.5, tide_max_ft: 3.5, wind_tolerance_deg: 40 });
    const own = with_(null, { preferred_tide_ft_min: 1.5, preferred_tide_ft_max: 3.5, wind_offshore_tol_deg: 40 });
    expect(createSpotProfile(learned).tidePreferences).toEqual(createSpotProfile(own).tidePreferences);
    expect(createSpotProfile(learned).windThresholds).toEqual(createSpotProfile(own).windThresholds);
    expect(score(learned)).toBe(score(own));
    expect(score(learned)).toBeGreaterThan(score(BEACH));
  });

  it("lets a tide stage move the rating but never a window or a verdict cap", () => {
    const beach = with_(
      { tide_min_ft: 2, tide_max_ft: 4, tide_rating_only: true },
      { preferred_tide_ft_min: null, preferred_tide_ft_max: null },
    );
    expect(ratingTideRangeFt(beach)).toEqual({ minFt: 2, maxFt: 4 });
    expect(preferredTideRangeFt(beach)).toEqual({ minFt: null, maxFt: null });
    expect(createSpotProfile(beach).tidePreferences.explicitRange).toBe(false);
  });

  it("counts swell direction only in the degrees surfers moved", () => {
    const beach = with_({ swell_min_edge_shift_deg: -6, swell_max_edge_shift_deg: 6 });
    const at = (deg: number) => learnedSwellPoints(deg, 11, beach);
    // Window 230 to 310: the low edge moved in to 236, the high edge out to 316.
    expect([225, 231, 240, 270, 305, 313, 320].map(at)).toEqual([0, -LEARNED_SWELL_POINTS, 0, 0, 0, LEARNED_SWELL_POINTS, 0]);
    expect(score(beach, row({ swell_1_direction: "313" }))).toBeGreaterThan(score(BEACH, row({ swell_1_direction: "313" })));
  });

  it("reads a window that crosses north", () => {
    const beach = with_({ swell_max_edge_shift_deg: 8 }, { swell_window_center_deg: 350, swell_window_halfwidth_deg: 20 });
    expect(learnedSwellPoints(15, 11, beach)).toBe(LEARNED_SWELL_POINTS);
    expect(learnedSwellPoints(5, 11, beach)).toBe(0);
  });

  it("takes a few points off a swell period that does not suit the beach, and never stacks", () => {
    const beach = with_({ swell_period_min_s: 13, swell_min_edge_shift_deg: -6 });
    expect(learnedSwellPoints(270, 14, beach)).toBe(0);
    expect(learnedSwellPoints(270, 11, beach)).toBe(-LEARNED_SWELL_POINTS);
    expect(learnedSwellPoints(231, 11, beach)).toBe(-LEARNED_SWELL_POINTS);
    expect(learnedSwellPoints(270, null, beach)).toBe(0);
    expect(score(BEACH) - score(beach)).toBe(LEARNED_SWELL_POINTS);
  });

  it("judges the swell the app shows, which is the one surfers were asked about", () => {
    const beach = with_({ swell_period_max_s: 9 });
    const mixed = row({
      swell_1_height: "1", swell_1_period: "15", swell_2_height: "4", swell_2_period: "7", swell_2_direction: "270",
    } as Partial<EnhancedForecastEntity>);
    expect(score(beach, mixed)).toBe(score(BEACH, mixed));
    const longSwell = row({ swell_1_height: "4", swell_1_period: "15" } as Partial<EnhancedForecastEntity>);
    expect(score(beach, longSwell)).toBeLessThan(score(BEACH, longSwell));
  });

  it("still counts where direction scoring is on", () => {
    const before = process.env.DIRECTION_SCORING_ENABLED;
    process.env.DIRECTION_SCORING_ENABLED = "true";
    try {
      const factors = { slug: "learned-test", shoaling_factors: {} };
      expect(score(with_({ swell_period_min_s: 13 }, factors))).toBeLessThan(score(with_(null, factors)));
    } finally {
      if (before === undefined) delete process.env.DIRECTION_SCORING_ENABLED;
      else process.env.DIRECTION_SCORING_ENABLED = before;
    }
  });

  // A read that lists the beach's wind or tide settings by name but leaves this column out would
  // rate the same hour differently from every other screen, with no error.
  it("is read wherever the beach's wind tolerance is read by name", () => {
    const files = execFileSync("git", ["grep", "-l", "wind_offshore_tol_deg", "--", "app", "lib", "actions"], { encoding: "utf8" })
      .split("\n").filter((file) => /\.tsx?$/.test(file) && !file.includes("__tests__"));
    const missing = files.filter((file) => {
      const source = readFileSync(file, "utf8");
      return /\.(select|from)\(/.test(source) && /wind_offshore_tol_deg,/.test(source) && !source.includes("learned_conditions");
    });
    // The alert form's starting values are the surfer's own rule to edit, not a rating.
    expect(missing).toEqual(["lib/alerts/seed-default-rule.ts"]);
  });
});
