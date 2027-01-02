/** @jest-environment node */
import { createTableClient } from "@/__tests__/helpers/table-client";
import { scoreForecastSlots } from "@/app/api/forecasts/scored/[beachId]/route";
import type { SizeClass } from "@/lib/domains/rideability";
import { fetchSmallDaySurfers, ratingsShowSmallDays } from "@/lib/profile/small-days";
import { rateForecastHourDetails } from "@/lib/services/discovery/window-selector/hour-rating";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

const beach = {
  id: "b", name: "Sandbar", slug: "sandbar", lat: 32.8, lon: -117.2, timezone: "America/Los_Angeles",
  break_type: "beach", skill_level: "intermediate", aspect_deg: 270, wind_offshore_deg: 90, wind_offshore_tol_deg: 45,
  preferred_tide_ft_min: 1, preferred_tide_ft_max: 5,
} as unknown as Beach;

function row(overrides: Partial<EnhancedForecastEntity> = {}): EnhancedForecastEntity {
  return {
    id: "row", beach_id: "b", forecast_at: "2026-05-01T18:00:00Z", forecast_date: "2026-05-01",
    wave_height: "1.5 ft", wave_period: "12s", swell_1_height: "1.5 ft", swell_1_period: "12s", swell_1_direction: "W",
    wind_speed: "3 mph", wind_direction: "E", wind_direction_deg: 90, tide_height: "3 ft", tide_status: "Rising",
    confidence_score: 80, data_source: "NOAA_NWS",
    ...overrides,
  } as EnhancedForecastEntity;
}

const rate = (forecast: EnhancedForecastEntity, classes: SizeClass[], level: string | null = "advanced") =>
  rateForecastHourDetails(forecast, beach, level, null, classes);

describe("who likes small days", () => {
  it("takes three small sessions that average 3.5 stars", () => {
    expect(ratingsShowSmallDays([5, 5])).toBe(false);
    expect(ratingsShowSmallDays([3, 3, 4])).toBe(false);
    expect(ratingsShowSmallDays([3, 4, 4])).toBe(true);
  });

  it("does not count going often without enjoying it", () => {
    expect(ratingsShowSmallDays([2, 3, 2, 4, 2, 3, 2, 4])).toBe(false);
  });

  it("leaves a surfer out when their sessions can't be read", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const { client } = createTableClient({ queue: { sessions: [{ data: null, error: { message: "boom" } }] } });
    await expect(fetchSmallDaySurfers(client, ["u1"])).resolves.toEqual(new Set());
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("how small days rate for them", () => {
  it.each<[string, SizeClass[]]>([["no board", []], ["a shortboard", ["shortboard"]], ["a longboard", ["longboard"]]])(
    "calls a clean small day good with %s saved",
    (_name, boards) => {
      const likes = rate(row(), [...boards, "small-days"]);
      expect(likes.score).toBeGreaterThanOrEqual(70);
      expect(likes.boardClass).toBeNull();
    },
  );

  it("is a skip for the same surfer without it", () => {
    expect(rate(row(), ["shortboard"]).score).toBeLessThan(40);
  });

  it.each(["3.1 ft", "4 ft", "4.1 ft", "6 ft", "9 ft", "15 ft"])("changes nothing at %s", (wave_height) => {
    for (const level of ["beginner", "intermediate", "advanced", null]) {
      for (const boards of [[], ["shortboard"], ["longboard"], ["foamie"], ["gun"]] as SizeClass[][]) {
        const size = row({ wave_height, swell_1_height: wave_height, swell_1_period: "13s", wave_period: "13s" });
        expect(rate(size, [...boards, "small-days"], level)).toEqual(rate(size, boards, level));
      }
    }
  });

  it.each<[string, Partial<EnhancedForecastEntity>]>([
    ["strong onshore wind", { wind_speed: "18 mph", wind_direction: "W", wind_direction_deg: 270 }],
    ["the wrong tide", { tide_height: "6.5 ft" }],
  ])("still skips %s", (_name, change) => {
    expect(rate(row(change), ["shortboard", "small-days"]).score).toBeLessThan(40);
  });

  it("does not read a surfer with no level as an intermediate", () => {
    const big = row({ wave_height: "5 ft", swell_1_height: "5 ft" });
    const [plain] = scoreForecastSlots([big], beach, null, []);
    const [likes] = scoreForecastSlots([big], beach, null, ["small-days"]);
    expect(likes.compositeScore).toBe(plain.compositeScore);
  });
});
