import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type { PersonalizedForecastWindow } from "@/types/personalization";
import { getLocalDateString, resolveBeachTimezone } from "@/lib/utils/timezone-utils";
import { degreeToCardinal } from "@/lib/utils/geo-utils";
import { containsTime, deriveDisplayWindow } from "@/lib/services/discovery/window-authority";
import {
  formatDisplaySwellPeriod,
  resolveDisplaySwell,
  type DisplaySwellWindow,
} from "@/lib/domains/conditions/display-swell";
import { pickDominantSwell, rowSwellPartitions } from "@/lib/domains/conditions/dominant-swell";
import { resolveOffshoreDeg } from "@/lib/domains/shared/wind-orientation";
import { getDirectionDegrees } from "@/lib/utils/number-parsing";
import { currentHourForecastRow, designateCurrentRow } from "@/lib/services/current-conditions/current-row";
import { isFallbackForecastRow } from "@/lib/utils/forecast-row-source";
import { finiteNumberOrNull } from "@/lib/utils/guards";

export type ForecastRecommendationType =
  | "best_window"
  | "now"
  | "next_rideable"
  | "marginal";

export type ForecastDisplayContextType =
  | ForecastRecommendationType
  | "forecast_bucket";

export type ForecastDisplayContextSource =
  | "hourly_forecast"
  | "daily_bucket"
  | "current_conditions"
  | "looking_ahead";

export interface ForecastRecommendationContext {
  beachId: string;
  localDate: string;
  recommendationType: ForecastRecommendationType;
  contextType: ForecastDisplayContextType;
  startTime: string | null;
  endTime: string | null;
  selectedWindowStart: string | null;
  selectedWindowEnd: string | null;
  displayWindowStart?: string | null;
  displayWindowEnd?: string | null;
  displayEndReason?: PersonalizedForecastWindow['displayEndReason'];
  /** Additive, NOW only: the end of today's best display band while now is inside it. */
  currentConditionsEnd?: string | null;
  /** Hide the public time if the end is uncertain or NOW is outside the best band. */
  currentConditionsEndStatus?: 'unknown';
  displayTimeLabel: string;
  selectedRowTime: string | null;
  waveHeight: string | null;
  waveHeightFt: number | null;
  waveHeightRangeLabel: string | null;
  swellPeriod: string | null;
  periodSec: number | null;
  swellDirection: string | null;
  primarySwellHeight?: string | null;
  secondarySwellHeight?: string | null;
  secondarySwellPeriod?: string | null;
  secondarySwellDirection?: string | null;
  windSpeed: string | null;
  windDirection: string | null;
  score: number | null;
  confidence: number | null;
  primaryDataSource?: string | null;
  sourceDataUpdatedAt?: string | null;
  contributingSources?: string[];
  resolverUsed: "surf-call";
  source: ForecastDisplayContextSource;
  timezone?: string | null;
  conditionDrivers?: ForecastConditionDrivers | null;
}

export interface ForecastConditionDrivers {
  wave: string | null;
  energy: string | null;
  wind: string | null;
  tide: string | null;
}

interface BuildForecastRecommendationContextArgs {
  beach: Beach;
  forecasts: EnhancedForecastEntity[];
  window: PersonalizedForecastWindow | null;
  now?: Date;
  timezone?: string | null;
}

const DEFAULT_RIDEABLE = {
  minWaveFt: 1,
  maxWaveFt: 8,
  maxWindMph: 18,
};

function parseNumbers(value: unknown): number[] {
  if (typeof value === "number" && Number.isFinite(value)) return [value];
  if (typeof value !== "string") return [];
  const normalized = value.replace(/(\d)\s*-\s*(\d)/g, "$1 $2");
  const match = normalized.match(/-?\d+(?:\.\d+)?/g);
  if (!match) return [];
  const values = match.map(Number).filter(Number.isFinite);
  return values;
}

function parseNumber(value: unknown): number | null {
  const values = parseNumbers(value);
  if (values.length === 0) return null;
  return Math.max(...values);
}

function parseAverageNumber(value: unknown): number | null {
  const values = parseNumbers(value);
  if (values.length === 0) return null;
  if (values.length === 1) return values[0];
  return values.reduce((sum, n) => sum + n, 0) / values.length;
}

function formatForecastDisplayWaveHeightRange(value: number | null): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  const low = Math.floor(value);
  const high = Math.ceil(value);
  if (low === high) {
    return low === 0 ? "0-1 ft" : `${low - 1}-${low} ft`;
  }
  return `${low}-${high} ft`;
}

function isRideable(row: EnhancedForecastEntity | null): boolean {
  if (!row) return false;
  const waveFt = parseNumber(row.wave_height);
  const windMph = parseNumber(row.wind_speed);
  if (waveFt == null || windMph == null) return false;
  return (
    waveFt >= DEFAULT_RIDEABLE.minWaveFt &&
    waveFt <= DEFAULT_RIDEABLE.maxWaveFt &&
    windMph <= DEFAULT_RIDEABLE.maxWindMph
  );
}

function normalizePeriod(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.toLowerCase().endsWith("s") ? trimmed : `${trimmed}s`;
}

function displaySwellWindow(beach?: Beach): DisplaySwellWindow | null {
  if (!beach) return null;
  const center = finiteNumberOrNull(
    (beach as { swell_window_center_deg?: number | null }).swell_window_center_deg,
  );
  const halfwidth = finiteNumberOrNull(
    (beach as { swell_window_halfwidth_deg?: number | null }).swell_window_halfwidth_deg,
  );
  return center === null || halfwidth === null
    ? null
    : { centerDeg: center, halfwidthDeg: halfwidth };
}

function pickSwellPeriod(
  row: EnhancedForecastEntity | null,
  window?: PersonalizedForecastWindow | null,
  beach?: Beach,
): string | null {
  const period = row
    ? resolveDisplaySwell(row, displaySwellWindow(beach)).periodSeconds
    : null;
  return formatDisplaySwellPeriod(period) ?? normalizePeriod(window?.wavePeriod ?? null);
}

function pickSwellDirection(row: EnhancedForecastEntity | null, beach?: Beach): string | null {
  if (!row) return null;
  const direction = resolveDisplaySwell(
    row,
    displaySwellWindow(beach),
  ).directionDeg;
  return direction === null ? null : degreeToCardinal(direction);
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function formatClock(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

function formatRange(start: Date, end: Date, timezone: string): string {
  const startLabel = formatClock(start, timezone);
  const endLabel = formatClock(end, timezone);
  const startSuffix = startLabel.match(/\b(AM|PM)$/i)?.[1];
  const endSuffix = endLabel.match(/\b(AM|PM)$/i)?.[1];
  if (startSuffix && endSuffix && startSuffix.toUpperCase() === endSuffix.toUpperCase()) {
    return `${startLabel.replace(/\s?(AM|PM)$/i, "")}-${endLabel}`;
  }
  return `${startLabel}-${endLabel}`;
}

/** At or below this the wind is calm whatever its direction or the beach's orientation. */
const CALM_WIND_MPH = 3;

/**
 * Quality word for the wind. Above a calm it needs the wind direction and the
 * beach orientation; without them a speed-only "clean" or "blown out" would be
 * a guess about how the wind meets the beach.
 */
function describeWind(
  windSpeed: string | null | undefined,
  windDirection: string | null | undefined,
  beach: Beach,
): string | null {
  const mph = parseNumber(windSpeed);
  if (mph == null) return null;
  if (mph > CALM_WIND_MPH) {
    const hasDirection = getDirectionDegrees(null, windDirection) != null;
    if (!hasDirection || resolveOffshoreDeg(beach) == null) return null;
  }
  if (mph <= 6) return "clean";
  if (mph <= 12) return "manageable";
  if (mph <= 18) return "textured";
  return "blown out";
}

function buildConditionDrivers({
  wave,
  waveRange,
  swellPeriod,
  swellDirection,
  sourceForecast,
  beach,
}: {
  wave: string | null;
  waveRange: string | null;
  swellPeriod: string | null;
  swellDirection: string | null;
  sourceForecast: EnhancedForecastEntity | null;
  beach: Beach;
}): ForecastConditionDrivers {
  const hasWindSpeed = parseNumber(sourceForecast?.wind_speed) != null;
  const wind = hasWindSpeed
    ? [
        sourceForecast?.wind_speed,
        sourceForecast?.wind_direction,
        describeWind(sourceForecast?.wind_speed, sourceForecast?.wind_direction, beach),
      ]
        .filter(Boolean)
        .join(" ") || null
    : null;
  const tide = [sourceForecast?.tide_height, sourceForecast?.tide_status?.toLowerCase()]
    .filter(Boolean)
    .join(" ") || null;
  const energy = [swellPeriod, swellDirection, "energy"]
    .filter(Boolean)
    .join(" ") || null;

  return {
    wave: waveRange ?? wave,
    energy,
    wind,
    tide,
  };
}

function forecastProvenance(row: EnhancedForecastEntity | null): {
  primaryDataSource: string | null;
  sourceDataUpdatedAt: string | null;
  contributingSources: string[];
} {
  if (!row) {
    return {
      primaryDataSource: null,
      sourceDataUpdatedAt: null,
      contributingSources: [],
    };
  }

  const sources = [
    ...(row.raw_forecast?.data_sources ?? []),
    row.data_source,
    row.coops_station_id && !row.raw_forecast?.data_sources?.includes("FES2022") ? "NOAA_CO-OPS" : null,
  ].filter((source): source is string => Boolean(source?.trim()));

  return {
    primaryDataSource: row.data_source ?? null,
    sourceDataUpdatedAt: row.updated_at ?? null,
    contributingSources: [...new Set(sources)],
  };
}

function formatSwellHeightFt(heightFt: number | null): string | null {
  return heightFt === null || !Number.isFinite(heightFt) ? null : `${Math.round(heightFt * 10) / 10} ft`;
}

// The primary height belongs to the same swell as swellPeriod/swellDirection
// (resolveDisplaySwell); the secondary is the other NOAA swell, as the hourly
// table orders them (quiver#644).
function swellFields(row: EnhancedForecastEntity | null, beach?: Beach): {
  primarySwellHeight: string | null;
  secondarySwellHeight: string | null;
  secondarySwellPeriod: string | null;
  secondarySwellDirection: string | null;
} {
  const lead = pickDominantSwell(rowSwellPartitions(row))?.source ?? "swell_1";
  const display = row ? resolveDisplaySwell(row, displaySwellWindow(beach)) : null;
  const primarySwellHeight = display?.source === "offshore"
    ? formatSwellHeightFt(display.heightFt)
    : (lead === "swell_2" ? row?.swell_2_height : lead === "wind_wave" ? row?.wind_wave_height : row?.swell_1_height) ?? null;
  const secondaryIsSwell2 = lead === "swell_1";
  return {
    primarySwellHeight,
    secondarySwellHeight: (secondaryIsSwell2 ? row?.swell_2_height : row?.swell_1_height) ?? null,
    secondarySwellPeriod: normalizePeriod((secondaryIsSwell2 ? row?.swell_2_period : row?.swell_1_period) ?? null),
    secondarySwellDirection: (secondaryIsSwell2 ? row?.swell_2_direction : row?.swell_1_direction) ?? null,
  };
}

function pickNextRideableRow(
  forecasts: EnhancedForecastEntity[],
  nowMs: number,
  timezone: string,
): EnhancedForecastEntity | null {
  const today = getLocalDateString(new Date(nowMs), timezone);
  return [...forecasts]
    .sort((a, b) => Date.parse(a.forecast_at) - Date.parse(b.forecast_at))
    .find((row) => {
      const rowMs = Date.parse(row.forecast_at);
      if (Number.isNaN(rowMs) || rowMs <= nowMs) return false;
      if (getLocalDateString(new Date(rowMs), timezone) !== today) return false;
      return isRideable(row);
    }) ?? null;
}

function nearestForecastToTime(
  forecasts: EnhancedForecastEntity[],
  target: Date,
): EnhancedForecastEntity | null {
  if (Number.isNaN(target.getTime())) return null;
  return forecasts.reduce<EnhancedForecastEntity | null>((nearest, forecast) => {
    const forecastMs = Date.parse(forecast.forecast_at);
    if (Number.isNaN(forecastMs)) return nearest;
    if (!nearest) return forecast;
    const nearestMs = Date.parse(nearest.forecast_at);
    return Math.abs(forecastMs - target.getTime()) < Math.abs(nearestMs - target.getTime())
      ? forecast
      : nearest;
  }, null);
}

function contextFromRow(args: {
  beach: Beach;
  row: EnhancedForecastEntity;
  timezone: string;
  type: ForecastRecommendationType;
  score: number | null;
  source: ForecastDisplayContextSource;
}): ForecastRecommendationContext {
  const rowTime = new Date(args.row.forecast_at);
  const startTime = toIso(rowTime);
  const waveHeightFt = parseAverageNumber(args.row.wave_height);
  const periodSec = parseAverageNumber(pickSwellPeriod(args.row, null, args.beach));
  const provenance = forecastProvenance(args.row);
  const swell = swellFields(args.row, args.beach);
  return {
    beachId: String(args.beach.id),
    localDate: getLocalDateString(rowTime, args.timezone),
    recommendationType: args.type,
    contextType: args.type,
    startTime,
    endTime: null,
    selectedWindowStart: null,
    selectedWindowEnd: null,
    displayTimeLabel: args.type === "now" ? "Now" : `Later: ${formatClock(rowTime, args.timezone)}`,
    selectedRowTime: startTime,
    waveHeight: args.row.wave_height ?? null,
    waveHeightFt,
    waveHeightRangeLabel: formatForecastDisplayWaveHeightRange(waveHeightFt),
    swellPeriod: pickSwellPeriod(args.row, null, args.beach),
    periodSec,
    swellDirection: pickSwellDirection(args.row, args.beach),
    ...swell,
    windSpeed: args.row.wind_speed ?? null,
    windDirection: args.row.wind_direction ?? null,
    score: args.score,
    confidence: args.row.confidence_score ?? null,
    ...provenance,
    resolverUsed: "surf-call",
    source: args.source,
    timezone: args.timezone,
  };
}

export function buildForecastRecommendationContext({
  beach,
  forecasts,
  window,
  now = new Date(),
  timezone,
}: BuildForecastRecommendationContextArgs): ForecastRecommendationContext | null {
  const resolvedTimezone = resolveBeachTimezone(timezone ?? window?.timezone ?? (beach as { timezone?: string | null }).timezone);
  const nowMs = now.getTime();

  if (window) {
    const start = new Date(window.start);
    const end = new Date(window.end);
    const peak = new Date(window.peakTime ?? window.start);
    const providedDisplayStart = new Date(window.displayWindowStart ?? "");
    const providedDisplayEnd = new Date(window.displayWindowEnd ?? "");
    const hasValidDisplayWindow = Number.isFinite(providedDisplayStart.getTime())
      && Number.isFinite(providedDisplayEnd.getTime())
      && providedDisplayEnd > providedDisplayStart;
    const displayWindow = hasValidDisplayWindow
      ? { start: providedDisplayStart, end: providedDisplayEnd }
      : !Number.isNaN(start.getTime())
        && !Number.isNaN(end.getTime())
        && !Number.isNaN(peak.getTime())
        ? deriveDisplayWindow({
          rawStart: start,
          rawEnd: end,
          peak,
          timezone: resolvedTimezone,
        })
        : { start, end };
    const sampleWindow = containsTime(start, end, peak) ? { start, end } : displayWindow;
    const belongsToWindow = (row: EnhancedForecastEntity): boolean =>
      row.beach_id === String(beach.id) && containsTime(sampleWindow.start, sampleWindow.end, new Date(row.forecast_at));
    const sourceForecast = window.sourceForecast && belongsToWindow(window.sourceForecast)
      ? window.sourceForecast
      : null;
    // Keep the selected source on ties when independently fetched rows disagree.
    const selectedForecast = nearestForecastToTime(
      [...(sourceForecast ? [sourceForecast] : []), ...forecasts.filter(belongsToWindow)],
      peak,
    );
    const startTime = toIso(start);
    const endTime = toIso(end);
    const displayWindowStart = toIso(displayWindow.start);
    const displayWindowEnd = toIso(displayWindow.end);
    const currentConditionsEnd = toIso(window.currentConditionsEnd);
    const selectedRowTime = selectedForecast?.forecast_at
      ? toIso(selectedForecast.forecast_at)
      : toIso(window.peakTime ?? window.start);
    const waveHeight = selectedForecast?.wave_height
      ?? (window.waveHeight !== "Unknown" ? window.waveHeight : sourceForecast?.wave_height ?? null);
    const waveHeightFt = parseAverageNumber(waveHeight);
    const swellPeriod = pickSwellPeriod(selectedForecast, window, beach);
    const periodSec = parseAverageNumber(swellPeriod);
    const waveHeightRangeLabel = formatForecastDisplayWaveHeightRange(waveHeightFt);
    const swellDirection = pickSwellDirection(selectedForecast, beach);
    const provenance = forecastProvenance(selectedForecast);
    const swell = swellFields(selectedForecast, beach);
    return {
      beachId: String(beach.id),
      localDate: getLocalDateString(start, resolvedTimezone),
      recommendationType: "best_window",
      contextType: "best_window",
      startTime,
      endTime,
      selectedWindowStart: startTime,
      selectedWindowEnd: endTime,
      displayWindowStart,
      displayWindowEnd,
      ...(window.displayEndReason ? { displayEndReason: window.displayEndReason } : {}),
      ...(currentConditionsEnd ? { currentConditionsEnd } : {}),
      ...(window.currentConditionsEndStatus ? { currentConditionsEndStatus: window.currentConditionsEndStatus } : {}),
      displayTimeLabel: displayWindowStart && displayWindowEnd
        ? `Best window: ${formatRange(displayWindow.start, displayWindow.end, resolvedTimezone)}`
        : `Best window: ${formatRange(start, end, resolvedTimezone)}`,
      selectedRowTime,
      waveHeight,
      waveHeightFt,
      waveHeightRangeLabel,
      swellPeriod,
      periodSec,
      swellDirection,
      ...swell,
      windSpeed: selectedForecast?.wind_speed ?? sourceForecast?.wind_speed ?? null,
      windDirection: selectedForecast?.wind_direction ?? sourceForecast?.wind_direction ?? null,
      score: window.score ?? null,
      confidence: window.confidence ?? selectedForecast?.confidence_score ?? sourceForecast?.confidence_score ?? null,
      ...provenance,
      resolverUsed: "surf-call",
      source: "looking_ahead",
      timezone: resolvedTimezone,
      conditionDrivers: buildConditionDrivers({
        wave: waveHeight,
        waveRange: waveHeightRangeLabel,
        swellPeriod,
        swellDirection,
        sourceForecast: selectedForecast ?? sourceForecast,
        beach,
      }),
    };
  }

  // The row every "now" surface reads; a FALLBACK row there is not "now", and
  // no older row replaces it. With no row within one slot, the latest past row.
  const nearest = currentHourForecastRow(forecasts, now);
  const current = nearest
    ? (isFallbackForecastRow(nearest) ? null : nearest)
    : designateCurrentRow(forecasts, now)?.row ?? null;
  if (isRideable(current)) {
    return contextFromRow({
      beach,
      row: current!,
      timezone: resolvedTimezone,
      type: "now",
      score: null,
      source: "current_conditions",
    });
  }

  const later = pickNextRideableRow(forecasts, nowMs, resolvedTimezone);
  if (later) {
    return contextFromRow({
      beach,
      row: later,
      timezone: resolvedTimezone,
      type: "next_rideable",
      score: null,
      source: "hourly_forecast",
    });
  }

  if (current) {
    return {
      ...contextFromRow({
        beach,
        row: current,
        timezone: resolvedTimezone,
        type: "marginal",
        score: null,
        source: "current_conditions",
      }),
      displayTimeLabel: "Now: marginal",
    };
  }

  return null;
}
