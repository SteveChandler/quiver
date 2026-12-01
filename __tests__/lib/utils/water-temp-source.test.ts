import { COOPS_STATION_DETAILS } from "@/lib/services/noaa-coops/constants/station-coordinates";
import {
  formatWaterTempStationName,
  getWaterTempComparisonDisplay,
  getWaterTempDisplay,
  parseWaterTempStation,
  type WaterTempDisplay,
  type WaterTempStationRow,
} from "@/lib/utils/water-temp-source";
import { getWetsuitRecommendation } from "@/lib/utils/wetsuit-utils";
import type { WaterTempSource } from "@/types/forecast";

const timeZone = "America/Los_Angeles";
const observedAt = "2026-12-01T07:30:00Z";
const now = new Date("2026-12-01T08:00:00Z");
const station = {
  water_temp_station_id: "9410230",
  water_temp_station_name: "La Jolla (Scripps Institution Wharf), CA",
  water_temp_station_km: "2.2",
  water_temp_station_bearing: "NW",
  water_temp_observed_at: observedAt,
};
const tempF = 73;
const { description } = getWetsuitRecommendation(tempF);
const context = { tempF, description, beachName: "La Jolla Shores", cityName: "San Diego" };

function beachDisplay(
  fields: WaterTempStationRow = station,
  renderNow: Date = now,
  zone: string = timeZone,
  source: WaterTempSource = "coops",
): WaterTempDisplay {
  return getWaterTempDisplay({ ...context, surface: "beach", source, station: fields }, renderNow, zone);
}

describe("Phase 1 strings for rows without station fields", () => {
  const measured = "Warm enough for boardshorts or a bikini.";
  it.each([
    ["ioos", "Measured", "From a water sensor near La Jolla Shores",
      `73°F from a water sensor near La Jolla Shores. ${measured}`, "for 73°F"],
    ["coops", "Nearby station", "From a NOAA station near San Diego",
      `73°F from a NOAA station near San Diego. ${measured}`, "for 73°F"],
    ["ndbc", "Nearby station", "From a NOAA buoy near San Diego",
      `73°F from a NOAA buoy near San Diego. ${measured}`, "for 73°F"],
    ["latitude", "Estimate", "Seasonal estimate, no sensor nearby",
      `About 73°F is a seasonal estimate here; no sensor nearby to confirm. ${measured}`,
      "for 73°F on a seasonal estimate"],
    [null, "Source unknown", "Source not on record", "Warm enough for boardshorts or a bikini", "for 73°F"],
  ] as const)("preserves the eyebrow, attribution and advice for %s", (source, eyebrow, valueLine, advice, qualifier) => {
    for (const surface of ["beach", "city"] as const) {
      expect(getWaterTempDisplay({ ...context, source, surface }, now, timeZone)).toEqual({
        eyebrow,
        eyebrowTone: source === "latitude" ? "red" : "ink",
        valueLine,
        metaParts: [],
        wetsuitSentence: source === null && surface === "beach" ? null : advice,
        beachQualifier: qualifier,
        dimNumber: source === "latitude",
        approximate: source === "latitude",
      });
    }
  });
});

describe("station data", () => {
  it("adds ordered provenance and wetsuit copy for a measured reading", () => {
    expect(beachDisplay()).toEqual({
      eyebrow: "Measured",
      eyebrowTone: "ink",
      valueLine: "La Jolla (Scripps Institution Wharf)",
      metaParts: ["NOAA 9410230", "1.4 mi from La Jolla Shores", { dateTime: observedAt, label: "read Mon 11:30 PM" }],
      wetsuitSentence: "73°F at La Jolla. Warm enough for boardshorts or a bikini.",
      beachQualifier: "for 73°F at La Jolla",
      dimNumber: false,
      approximate: false,
    });
  });

  it("uses the id as the name when the station name is missing", () => {
    const display = beachDisplay({ ...station, water_temp_station_name: undefined });
    expect(display.valueLine).toBe("Station 9410230");
    expect(display.metaParts).toEqual(["1.4 mi from La Jolla Shores", { dateTime: observedAt, label: "read Mon 11:30 PM" }]);
    expect(display.beachQualifier).toBe("for 73°F at Station 9410230");
  });

  it("keeps the name and omits the id label when the id is missing", () => {
    const display = beachDisplay({ ...station, water_temp_station_id: undefined });
    expect(display.valueLine).toBe("La Jolla (Scripps Institution Wharf)");
    expect(display.metaParts).toEqual(["1.4 mi from La Jolla Shores", { dateTime: observedAt, label: "read Mon 11:30 PM" }]);
  });

  it("describes an unknown distance as nearby", () => {
    const display = beachDisplay({ ...station, water_temp_station_km: undefined });
    expect(display).toMatchObject({
      eyebrow: "Nearby station",
      eyebrowTone: "orange",
      valueLine: "La Jolla (Scripps Institution Wharf)",
      metaParts: ["NOAA 9410230", { dateTime: observedAt, label: "read Mon 11:30 PM" }, "not a reading at La Jolla Shores"],
    });
  });

  it.each([undefined, "X", "NW\n"])("omits an absent or invalid bearing (%j) without dropping a known distance", (bearing) => {
    const display = beachDisplay({ ...station, water_temp_station_km: "3.3", water_temp_station_bearing: bearing });
    expect(display.valueLine).toBe("La Jolla (Scripps Institution Wharf) · 2.1 mi");
  });

  it.each([
    { ...station, water_temp_observed_at: undefined },
    { ...station, water_temp_observed_at: "not a date" },
    { ...station, water_temp_observed_at: "2026-12-01T08:10:00Z" },
    { ...station, water_temp_station_name: undefined, water_temp_station_id: undefined },
  ])("falls back to the exact Phase 1 model when station fields cannot identify a valid reading %#", (fields) => {
    expect(parseWaterTempStation({ ...fields, water_temp_source: "coops" }, now)).toBeNull();
    expect(beachDisplay(fields)).toEqual(beachDisplay({}));
  });

  it("keeps an unknown source in Phase 1 even with complete station fields", () => {
    const input = { ...context, surface: "city", source: null } as const;
    expect(getWaterTempDisplay({ ...input, station }, now, timeZone))
      .toEqual(getWaterTempDisplay(input, now, timeZone));
  });

  it("accepts readings two or five minutes ahead as fresh and rejects readings any further ahead", () => {
    for (const time of ["07:28:00", "07:25:00"]) {
      const display = beachDisplay(station, new Date(`2026-12-01T${time}Z`));
      expect(display.eyebrow).toBe("Measured");
      expect(display.dimNumber).toBe(false);
      expect(display.metaParts).toContainEqual({ dateTime: observedAt, label: "read Mon 11:30 PM" });
    }
    expect(beachDisplay(station, new Date("2026-12-01T07:24:59Z"))).toEqual(beachDisplay({}));
  });

  it.each([
    ["38.6", 38.6],
    ["0", 0],
    ["abc", undefined],
    ["-1.1", undefined],
    ["Infinity", undefined],
    ["", undefined],
    ["  ", undefined],
  ] as const)("parses the projected distance %j as %j", (raw, km) => {
    const row = { ...station, water_temp_source: "coops", water_temp_station_km: raw };
    expect(parseWaterTempStation(row, now)).toMatchObject({ id: "9410230", km, bearing: "NW" });
  });

  it("classifies by unrounded miles and keeps IOOS distance-based", () => {
    expect(beachDisplay({ ...station, water_temp_station_km: "3.2" })).toMatchObject({
      eyebrow: "Measured",
      metaParts: ["NOAA 9410230", "2.0 mi from La Jolla Shores", { dateTime: observedAt, label: "read Mon 11:30 PM" }],
    });
    expect(beachDisplay({ ...station, water_temp_station_km: "3.3" }).eyebrow).toBe("Nearby station");
    expect(beachDisplay({ ...station, water_temp_station_km: "40" }, now, timeZone, "ioos"))
      .toMatchObject({
        eyebrow: "Nearby station",
        valueLine: "La Jolla (Scripps Institution Wharf) · 25 mi northwest",
        metaParts: [{ dateTime: observedAt, label: "read Mon 11:30 PM" }, "not a reading at La Jolla Shores"],
      });
  });

  it.each([
    [360, "Measured", false],
    [361, "Old reading · 6 h", true],
    [47 * 60, "Old reading · 47 h", true],
    [48 * 60, "Old reading · 2 d", true],
    [100 * 60, "Old reading · 4 d", true],
  ] as const)("formats age at %i minutes", (minutes, eyebrow, dimNumber) => {
    const display = beachDisplay(station, new Date(Date.parse(observedAt) + minutes * 60_000));
    expect(display).toMatchObject({ eyebrow, dimNumber, approximate: false });
  });

  it.each([
    ["America/Los_Angeles", "Mon 11:30 PM"],
    ["Pacific/Honolulu", "Mon 9:30 PM"],
  ])("uses the local weekday and clock time in %s", (zone, label) => {
    const display = beachDisplay(station, new Date("2026-12-01T14:00:00Z"), zone);
    expect(display).toMatchObject({
      eyebrowTone: "red",
      valueLine: "La Jolla (Scripps Institution Wharf) · 1.4 mi northwest",
      metaParts: ["NOAA 9410230", { dateTime: observedAt, label: `last read ${label}` }],
      wetsuitSentence: "Monday's reading was 73°F at La Jolla. Warm enough for boardshorts or a bikini. Water can drop overnight, so check before you paddle out.",
      beachQualifier: "for Monday's 73°F",
    });
  });

  it.each([
    ["16", "9.9 mi"],
    ["16.05", "10 mi"],
    ["38", "24 mi"],
  ])("shows %s km as %s with no decimal from 10 mi", (km, distance) => {
    expect(beachDisplay({ ...station, water_temp_station_km: km }).valueLine)
      .toBe(`La Jolla (Scripps Institution Wharf) · ${distance} northwest`);
  });

  it("lets unrelated formatting errors propagate", () => {
    expect(() => beachDisplay(station, now, "Invalid/TimeZone")).toThrow(RangeError);
  });
});

describe("NOAA station names", () => {
  it("preserves the original casing of an id used as the name", () => {
    expect(formatWaterTempStationName(undefined, "ABCD")).toEqual({ full: "Station ABCD", short: "Station ABCD" });
  });

  it.each([
    ["edu_ucsd_cdip_201", "CDIP buoy 201"],
    ["edu_ucsd_cdip_045", "CDIP buoy 045"],
    ["wmo_46054", "NDBC buoy 46054"],
    ["wmo_ptgc1", "NDBC station PTGC1"],
    ["edu_ucsd_cdip_flood_forecast_d00-3", "Station edu_ucsd_cdip_flood_forecast_d00-3"],
  ])("reads the IOOS dataset slug %s as %s, with or without a stored name", (slug, label) => {
    expect(formatWaterTempStationName(slug, slug, "ioos")).toEqual({ full: label, short: label });
    expect(formatWaterTempStationName(null, slug, "ioos")).toEqual({ full: label, short: label });
  });

  it("shows a real IOOS station without the dataset slug anywhere on the hero", () => {
    const display = beachDisplay(
      { ...station, water_temp_station_id: "edu_ucsd_cdip_262", water_temp_station_name: "edu_ucsd_cdip_262", water_temp_station_km: "1.7" },
      now, timeZone, "ioos",
    );
    expect(display).toMatchObject({
      eyebrow: "Measured",
      valueLine: "CDIP buoy 262",
      metaParts: ["1.1 mi from La Jolla Shores", { dateTime: observedAt, label: "read Mon 11:30 PM" }],
      wetsuitSentence: "73°F at CDIP buoy 262. Warm enough for boardshorts or a bikini.",
      beachQualifier: "for 73°F at CDIP buoy 262",
    });
    expect(JSON.stringify(display)).not.toContain("edu_ucsd");
  });

  it("tags a buoy card without a second station word", () => {
    const buoy = { ...station, water_temp_station_id: "wmo_46054", water_temp_station_name: "wmo_46054" };
    expect(getWaterTempComparisonDisplay([{ source: "ioos", tempF: 70, station: buoy }], now, timeZone).stationTags)
      .toEqual(["NDBC BUOY 46054"]);
  });

  it("keeps acronyms in an IOOS name and still drops the state", () => {
    expect(formatWaterTempStationName("SCCOOS Newport Pier, CA", "sccoos-np", "ioos"))
      .toEqual({ full: "SCCOOS Newport Pier", short: "SCCOOS Newport Pier" });
    expect(beachDisplay({ ...station, water_temp_station_name: "NDBC 46254 SCRIPPS Nearshore, CA" }, now, timeZone, "ioos").valueLine)
      .toBe("NDBC 46254 SCRIPPS Nearshore");
  });

  it("uses the corrected NOAA name for Astoria", () => {
    expect(formatWaterTempStationName(COOPS_STATION_DETAILS["9439040"].name ?? "")).toEqual({
      full: "Astoria (Tongue Point)",
      short: "Astoria",
    });
  });

  it.each([
    ["La Jolla (Scripps Institution Wharf), CA", "La Jolla (Scripps Institution Wharf)", "La Jolla"],
    ["MONTEREY, MONTEREY BAY, CA", "Monterey, Monterey Bay", "Monterey"],
    ["MAYPORT (BAR PILOT DOCK), FL", "Mayport (Bar Pilot Dock)", "Mayport"],
    ["St. Simons Light, GA", "St. Simons Light", "St. Simons Light"],
    ["N POINT [OUTER HARBOR], PR", "N Point [Outer Harbor]", "N Point [Outer Harbor]"],
  ])("formats %s as %s and shortens it to %s", (raw, full, short) => {
    expect(formatWaterTempStationName(raw)).toEqual({ full, short });
  });

  it.each(Object.entries(COOPS_STATION_DETAILS).map(([id, { name }]) => [id, name ?? ""]))(
    "preserves a readable name for %s (%s)",
    (_id, raw) => {
      const { full, short } = formatWaterTempStationName(raw);
      for (const name of [full, short]) {
        expect(name).not.toBe("");
        expect(name).not.toMatch(/\b(?=[A-Za-z]{3})[A-Za-z]*[A-Z]{2}[A-Za-z]*\b/);
        expect(name).not.toMatch(/,(?: [A-Z]{2})?$/i);
      }
    },
  );
});
