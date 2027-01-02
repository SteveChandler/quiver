import type { SizeClass } from "@/lib/domains/rideability";
import { resolveNativeSkillLevel } from "@/lib/scoring/native-condition-score";
import type { BeachWithThresholds } from "@/lib/scoring/types";
import { rateForecastHour } from "@/lib/services/discovery/window-selector/hour-rating";
import { bridgeForecastsHourly } from "@/lib/services/forecast/hourly-bridge";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type { AlertTideSample } from "./hourly-forecast-hours";
import type { ForecastHour } from "./types";

/** What the shared rating needs to know about the surfer an alert is for. */
export interface AlertSurfer {
  /** The rating skill (`ratingExperience`); missing means a beginner, as for every list of hours. */
  skillLevel: string | null;
  sizeClasses: readonly SizeClass[] | null;
}

/** Rates one matched hour from 0 to 1. */
export type AlertHourRater = (hour: ForecastHour) => number;

/**
 * The surfer's own rating of an hour, the same one the app and the website show for it. Their
 * alert settings decide which hours match; this decides how good a matching hour is.
 */
export function createAlertHourRater(input: {
  rows: readonly EnhancedForecastEntity[];
  beach: BeachWithThresholds & { timezone: string };
  surfer: AlertSurfer;
  hourly: boolean;
  tideSamples?: readonly AlertTideSample[] | null;
}): AlertHourRater {
  const { beach, surfer } = input;
  const skill = resolveNativeSkillLevel(surfer.skillLevel);
  const tide = input.tideSamples?.map(({ time, heightFt }) => ({ ts: time, heightFt })) ?? null;
  const rows = input.hourly
    ? bridgeForecastsHourly(input.rows, tide, { timezone: beach.timezone })
    : input.rows;
  const rowByTime = new Map(rows.map((row) => [Date.parse(row.forecast_at), row]));

  return (hour) => {
    const row = rowByTime.get(Date.parse(hour.forecast_at));
    if (!row) return 0;
    // The hour matched on its own tide (the station series when there is one). A stored row keeps
    // its older tide through the bridge, so rate the tide that matched, never two tides for one hour.
    const matched = hour.tide_height == null
      ? row
      : { ...row, tide_height: `${hour.tide_height} ft`, tide_status: hour.tide_status ?? row.tide_status };
    return rateForecastHour(matched, beach, skill, null, surfer.sizeClasses) / 100;
  };
}
