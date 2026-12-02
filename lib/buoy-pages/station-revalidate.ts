/**
 * ISR window for one buoy station render. The page exports the offline window
 * as its static `revalidate`; a shorter window comes from a no-op
 * unstable_cache read, because Next keeps the shortest window read in a render.
 */

import type { StationStatus } from "./status";

/** A failed read retries soon, so a blip does not stick for an hour or a day. */
export const DEGRADED_REVALIDATE_SECONDS = 60;
/**
 * Live and stale buoys. NDBC buoys report about once an hour, and a stale buoy
 * that reports again shows Live within the hour.
 */
export const REPORTING_REVALIDATE_SECONDS = 3_600;
/**
 * Offline buoys (no waves for 30 days, or has_wave cleared): the page's static
 * `revalidate`. loadStationPage skips the model fetch for them, so its shorter
 * cache window does not cap this one.
 */
export const OFFLINE_REVALIDATE_SECONDS = 86_400;

export type StationRevalidateSeconds =
  | typeof DEGRADED_REVALIDATE_SECONDS
  | typeof REPORTING_REVALIDATE_SECONDS
  | typeof OFFLINE_REVALIDATE_SECONDS;

/** Uses the page's own status rule (classifyStationStatus with liveLimitMs). */
export function stationRevalidateSeconds(render: { degraded: boolean; status: StationStatus }): StationRevalidateSeconds {
  if (render.degraded) return DEGRADED_REVALIDATE_SECONDS;
  if (render.status === "offline") return OFFLINE_REVALIDATE_SECONDS;
  return REPORTING_REVALIDATE_SECONDS;
}
