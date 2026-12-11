const WATER_TEMP_NDBC_BUOY_ENABLED_FLAG = "WATER_TEMP_NDBC_BUOY_ENABLED";

/**
 * Default on. Set the env var to the literal "false" to stop reading the
 * NDBC_WATER_TEMP_BUOYS buoys; those beaches go back to the seasonal estimate.
 */
export function isWaterTempNdbcBuoyEnabled(): boolean {
  return process.env[WATER_TEMP_NDBC_BUOY_ENABLED_FLAG] !== "false";
}
