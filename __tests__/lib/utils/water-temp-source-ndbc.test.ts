import {
  formatWaterTempStationName,
  getWaterTempComparisonDisplay,
  getWaterTempDisplay,
} from "@/lib/utils/water-temp-source";
import { getWetsuitRecommendation } from "@/lib/utils/wetsuit-utils";

const timeZone = "America/New_York";
const observedAt = "2026-12-08T16:26:00.000Z";
const now = new Date("2026-12-08T17:00:00Z");
const buoy = {
  water_temp_station_id: "44099",
  water_temp_station_name: "Cape Henry, VA",
  water_temp_station_km: "23.5",
  water_temp_station_bearing: "NE",
  water_temp_observed_at: observedAt,
};
const tempF = 57;
const { description } = getWetsuitRecommendation(tempF);
const context = { tempF, description, beachName: "Virginia Beach Oceanfront", cityName: "Virginia Beach" };

describe("NDBC buoy station fields", () => {
  it("names the buoy, its id and the reading time on a beach page", () => {
    expect(getWaterTempDisplay({ ...context, surface: "beach", source: "ndbc", station: buoy }, now, timeZone)).toEqual({
      eyebrow: "Nearby station",
      eyebrowTone: "orange",
      valueLine: "Cape Henry · 15 mi northeast",
      metaParts: [
        "NDBC buoy 44099",
        { dateTime: observedAt, label: "read Tue 11:26 AM" },
        "not a reading at Virginia Beach Oceanfront",
      ],
      wetsuitSentence: `57°F at Cape Henry. ${description}.`,
      beachQualifier: "for 57°F at Cape Henry",
      dimNumber: false,
      approximate: false,
    });
  });

  it("names the buoy on a city page and tags each card as a buoy", () => {
    const city = getWaterTempDisplay(
      { ...context, surface: "city", source: "ndbc", station: buoy, sharedStationId: "44099" },
      now,
      timeZone,
    );
    expect(city.valueLine).toBe("Cape Henry");
    expect(city.metaParts).toEqual([
      "NDBC buoy 44099",
      { dateTime: observedAt, label: "read Tue 11:26 AM" },
      "one station for all Virginia Beach breaks",
    ]);

    const comparison = getWaterTempComparisonDisplay(
      [{ source: "ndbc", tempF, station: buoy }, { source: "ndbc", tempF, station: { ...buoy, water_temp_station_km: "30.4" } }],
      now,
      timeZone,
    );
    expect(comparison.stationTags).toEqual(["CAPE HENRY BUOY", "CAPE HENRY BUOY"]);
    expect(comparison.sharedStationId).toBe("44099");
    expect(comparison.intro).toMatchObject({ prefix: "All 2 breaks use one station: Cape Henry, last read " });
  });

  it("labels a buoy without a stored name by its NDBC id, once", () => {
    expect(formatWaterTempStationName(null, "44099", "ndbc")).toEqual({ full: "NDBC buoy 44099", short: "NDBC buoy 44099" });
    const display = getWaterTempDisplay(
      { ...context, surface: "city", source: "ndbc", station: { ...buoy, water_temp_station_name: undefined } },
      now,
      timeZone,
    );
    expect(display.valueLine).toBe("NDBC buoy 44099");
    expect(display.metaParts).toEqual([{ dateTime: observedAt, label: "read Tue 11:26 AM" }]);
  });
});
