import { COOPS_WATER_TEMP_FALLBACKS } from "@/lib/services/noaa-coops/constants/water-temp-fallbacks";
import { COOPS_STATION_DETAILS } from "@/lib/services/noaa-coops/constants/station-coordinates";
import {
  getStationDistanceKm,
  getStationForLocation,
} from "@/lib/services/noaa-coops/station-resolver";

const GOLDEN_GATE = "9414290";
const POINT_REYES = "9415020";
const ARANSAS_PASS = "8775241";
const BOB_HALL_PIER = "8775870";
const PORT_ARANSAS = "8775237";

const OCEAN_BEACH_SF = { name: "Ocean Beach SF – Middle", lat: 37.7601, lon: -122.5123 };
const PORT_ARANSAS_PIER = { name: "Port Aransas – Horace Caldwell Pier", lat: 27.826, lon: -97.051 };

function fallbackStationIds(): string[] {
  return Object.values(COOPS_WATER_TEMP_FALLBACKS).flat();
}

describe("COOPS_WATER_TEMP_FALLBACKS", () => {
  it("sends San Francisco beaches from the offline Golden Gate sensor to Point Reyes", () => {
    expect(getStationForLocation(OCEAN_BEACH_SF.name, OCEAN_BEACH_SF.lat, OCEAN_BEACH_SF.lon)).toBe(GOLDEN_GATE);
    expect(COOPS_WATER_TEMP_FALLBACKS[GOLDEN_GATE]).toEqual([POINT_REYES]);
    // Point Reyes is ~48 km up the open coast from Ocean Beach, inside the 200 km water-temperature cap.
    expect(getStationDistanceKm(POINT_REYES, OCEAN_BEACH_SF.lat, OCEAN_BEACH_SF.lon)).toBeCloseTo(48, 0);
  });

  it("tries Bob Hall Pier, then Port Aransas, after the offline Aransas Pass sensor", () => {
    expect(getStationForLocation(PORT_ARANSAS_PIER.name, PORT_ARANSAS_PIER.lat, PORT_ARANSAS_PIER.lon)).toBe(ARANSAS_PASS);
    expect(COOPS_WATER_TEMP_FALLBACKS[ARANSAS_PASS]).toEqual([BOB_HALL_PIER, PORT_ARANSAS]);
  });

  it("gives every fallback station a name and coordinates", () => {
    for (const stationId of fallbackStationIds()) {
      const station = COOPS_STATION_DETAILS[stationId];
      expect({ stationId, hasName: Boolean(station?.name) }).toEqual({ stationId, hasName: true });
      expect(Number.isFinite(station?.lat)).toBe(true);
      expect(Number.isFinite(station?.lon)).toBe(true);
    }
  });
});
