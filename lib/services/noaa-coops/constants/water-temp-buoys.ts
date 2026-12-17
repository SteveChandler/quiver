/**
 * NDBC buoys to read for water temperature when IOOS and every CO-OPS station
 * (the tide station and its COOPS_WATER_TEMP_FALLBACKS) give no reading.
 * Keyed by the tide station that getStationForLocation returns. A tide station
 * also serves beaches on other water, so each buoy has its own distance cap.
 *
 * Readings come from wave_station_observations (NDBC latest_obs, synced every
 * 15 min): the same rows the buoy pages show. Both buoys below reported water
 * temperature on 46 of 46 days, 2026-10-24..2026-12-08; the checks are the
 * median daily |difference| over those days.
 */
interface WaterTempBuoy {
  /** NDBC station id; the wave_stations row is `ndbc:<id>`. */
  stationId: string;
  /** Farthest beach, in km, that shares this buoy's water. */
  maxKm: number;
}

const CAPE_HENRY: WaterTempBuoy = { stationId: "44099", maxKm: 40 };

export const NDBC_WATER_TEMP_BUOYS: Readonly<Record<string, WaterTempBuoy>> = {
  // Virginia Beach (8639208) and Sandbridge (8639428) have no water sensor, and
  // every CO-OPS sensor in range is in the bay or a river. Cape Henry is the
  // nearest open-ocean buoy, 23-31 km from all 12 breaks. The buoy farther
  // offshore, 44088, read 5.8°F warmer, so it does not stand in for the beach.
  "8639208": CAPE_HENRY,
  "8639428": CAPE_HENRY,
  // Port Canaveral (Trident Pier) lists a water sensor but returned no reading
  // in November or December 2026. Cape Canaveral Nearshore sits just south of
  // the Cape: 6-34 km from Cape Canaveral to Indialantic, 59 km to Spanish
  // House. The cap sits between Spanish House and Bethune Beach (68 km, north
  // of the Cape): the St. Augustine buoy 41117 read 2.5°F below this one, so
  // beaches north of the Cape are not assumed to share its water.
  "8721604": { stationId: "41113", maxKm: 63 },
};
