const WATER_TEMP_STATION_FALLBACK_ENABLED_FLAG = "WATER_TEMP_STATION_FALLBACK_ENABLED";

/**
 * Default on. Set the env var to the literal "false" to read only the tide
 * station's water temperature again (COOPS_WATER_TEMP_FALLBACKS unused).
 */
export function isWaterTempStationFallbackEnabled(): boolean {
  return process.env[WATER_TEMP_STATION_FALLBACK_ENABLED_FLAG] !== "false";
}
