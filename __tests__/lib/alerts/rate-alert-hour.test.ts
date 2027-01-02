import { prepareAlertForecastHours, type EnhancedForecastAlertRow } from "@/lib/alerts/revalidate-alert-window";
import { findMatchingWindows } from "@/lib/alerts/window-finder";
import { getPreset } from "@/lib/alerts/presets";
import { rateForecastHour } from "@/lib/services/discovery/window-selector/hour-rating";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type { AlertRevalidationBeachMeta } from "@/lib/alerts/payload-builder";

const beach: AlertRevalidationBeachMeta = {
  id: "b", name: "Test", slug: "test", lat: 32.77, lon: -117.25, timezone: "America/Los_Angeles",
  wind_offshore_deg: 90, wind_offshore_tol_deg: 45, aspect_deg: 270,
  preferred_tide_ft_min: 1, preferred_tide_ft_max: 4, preferred_tide_direction: null,
  swell_window_center_deg: 270, swell_window_halfwidth_deg: 60, break_type: "beach", skill_level: "intermediate",
};
const row = (hour: number, overrides: Partial<EnhancedForecastAlertRow> = {}): EnhancedForecastAlertRow => ({
  id: `r${hour}`, beach_id: "b", forecast_at: `2026-06-20T${hour}:00:00+00:00`,
  wave_height: "3 ft", wave_period: "12s", swell_1_height: "3 ft", swell_1_period: "12s", swell_1_direction: "270",
  wind_speed: "3 mph", wind_direction_deg: 90, tide_height: "2.5 ft", tide_status: "Rising", ...overrides,
});
const prepare = (rows: EnhancedForecastAlertRow[], options: { hourly?: boolean; skillLevel?: string | null; small?: boolean } = {}) =>
  prepareAlertForecastHours(rows, beach, {
    hourly: options.hourly ?? false,
    surfer: {
      skillLevel: options.skillLevel === undefined ? "intermediate" : options.skillLevel,
      sizeClasses: options.small ? ["small-days"] : null,
    },
  });

describe("alert hour rating", () => {
  it("is the rating every list of hours shows for that row", () => {
    const rows = [row(15), row(18, { wave_height: "1 ft", wind_speed: "9 mph", wind_direction_deg: 270 })];
    const { daylight, rateHour } = prepare(rows);
    expect(daylight.map(rateHour)).toEqual(
      rows.map((r) => rateForecastHour(r as unknown as EnhancedForecastEntity, beach, "intermediate") / 100),
    );
    expect(new Set(daylight.map(rateHour)).size).toBe(2);
  });

  it("rates a missing level as a beginner", () => {
    const rows = [row(15, { wave_height: "5 ft" })];
    const unknown = prepare(rows, { skillLevel: null });
    const beginner = prepare(rows, { skillLevel: "beginner" });
    expect(unknown.rateHour(unknown.daylight[0])).toBe(beginner.rateHour(beginner.daylight[0]));
  });

  it("skips an hour outside the beach's tide range however well it meets the alert", () => {
    const { daylight, rateHour } = prepare([row(15, { tide_height: "6 ft" })]);
    const [window] = findMatchingWindows({ swell_height_min: 1 }, daylight, beach, rateHour);
    expect(window.best_score).toBeLessThan(0.4);
  });

  it("rates small surf higher for a surfer who likes small days", () => {
    const rows = [row(15, { wave_height: "1.5 ft" })];
    const plain = prepare(rows, { skillLevel: "advanced" });
    const small = prepare(rows, { skillLevel: "advanced", small: true });
    expect(small.rateHour(small.daylight[0])).toBeGreaterThan(plain.rateHour(plain.daylight[0]));
  });

  it("rates the hours filled in between two stored rows", () => {
    const { daylight, rateHour } = prepare([row(15), row(18)], { hourly: true });
    expect(daylight.length).toBeGreaterThanOrEqual(4);
    for (const hour of daylight) expect(rateHour(hour)).toBeGreaterThan(0.4);
  });

  it("rates a matched hour on the tide that matched it, not the stored row's older tide", () => {
    // The stored rows still say 6 ft (out of the 1-4 ft range); the station series says 2 ft.
    const rows = [row(15, { tide_height: "6 ft" }), row(18, { tide_height: "6 ft" })];
    const tideSamples = [14, 15, 16, 17, 18, 19].map((hour) => ({ time: `2026-06-20T${hour}:00:00+00:00`, heightFt: 2 }));
    const { daylight, rateHour } = prepareAlertForecastHours(rows, beach, {
      hourly: true, tideSamples, surfer: { skillLevel: "intermediate", sizeClasses: null },
    });
    const [window] = findMatchingWindows({ swell_height_min: 1, tide_height_max_ft: 4 }, daylight, beach, rateHour);
    expect(window.best_score).toBeGreaterThan(0.4);
    for (const hour of daylight) {
      expect(hour.tide_height).toBe(2);
      expect(rateHour(hour)).toBeGreaterThan(0.4);
    }
  });

  it("finds a big day good for an advanced surfer", () => {
    const { daylight, rateHour } = prepare([row(15, { wave_height: "7 ft", wave_period: "14s", swell_1_period: "14s" })], { skillLevel: "advanced" });
    const [window] = findMatchingWindows(getPreset("big_day")!.buildConditions(beach), daylight, beach, rateHour);
    expect(window.best_score).toBeGreaterThanOrEqual(0.7);
  });
});
