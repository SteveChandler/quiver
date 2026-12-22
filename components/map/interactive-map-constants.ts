import type { CustomSpot } from "@/hooks/use-custom-spots";

export const SAN_DIEGO: [number, number] = [32.7157, -117.1611];
export const EMPTY_CUSTOM_SPOTS: CustomSpot[] = [];
export const FULL_FORECAST_TIMELINE_HOURS = 14 * 24;
export const INITIAL_EXPANDABLE_TIMELINE_HOURS = 10 * 24;
export const PUBLIC_MAP_TIMELINE_HORIZON_DAYS = 10;
export const MAP_LOAD_TIMEOUT_MS = 15_000;
// Silent remounts after a load timeout before the error panel shows; 0 turns them off.
export const MAP_LOAD_AUTO_RETRIES = 1;
