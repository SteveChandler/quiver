import { resolveOffshoreToleranceDeg } from "@/lib/domains/shared/wind-orientation";
import { resolveWindDirection } from "@/lib/alerts/degree-utils";
import { boardSizeSentence } from "@/lib/alerts/swell-outlook/first-sighting";
import type { WindowDriver } from "@/lib/alerts/window-refiner";
import { normalizeTideStage } from "@/lib/beginner/beginner-window-evaluator";
import {
  displaySwellPeriodSeconds,
  type DisplaySwellBeach,
  type DisplaySwellRow,
} from "@/lib/domains/conditions/display-swell";
import type { BoardClass } from "@/lib/domains/rideability";
import { formatWaveHeightRange } from "@/lib/formatters/surf-data";
import { bandRangeLabel, forecastBandRange, sizeWordBands } from "@/lib/formatters/wave-height-bands";
import {
  BIGGER_BY_FT, comparisonNamesReason, formatClock12, LESS_WIND_BY_MPH, LIGHT_WIND_MPH, limitSentence,
  LONGER_PERIOD_BY_S, windPhrase,
} from "@/lib/notifications/copy/daily-call-copy";
import { TideExtremaDetector } from "@/lib/services/noaa-coops/tide-extrema-detector";
import { METERS_TO_FEET } from "@/lib/utils/unit-conversions";
import { interpolateTideHeight } from "@/lib/utils/tide-interpolation";
import { zonedFormatter } from "@/lib/utils/zoned-formatter";
import { parseFiniteNumberOrNull as numberOf } from "@/lib/utils/number-parsing";

/**
 * The v2 Daily Call body (DAILY_CALL_BODY_V2_ENABLED): plain sentences with a height word. Every
 * clause is read from the rows, window, board pick or hazard behind the call; a clause whose data is
 * missing is left out.
 */

export const DAILY_CALL_BODY_MAX_CHARS = 240;
/** Below this a period is not named in the push. */
const NAMED_PERIOD_S = 10;
const NOON_MINUTES = 12 * 60;
const HOUR_MS = 3_600_000;
/** The row-status tide fallback needs serving rows this close to each window edge. */
const TIDE_ROW_EDGE_MS = 60 * 60_000;
/** Usable light, as discovery and Week Scout read it: 30 min before sunrise to 20 min after sunset. */
const FIRST_LIGHT_BEFORE_SUNRISE_MS = 30 * 60_000;
const LAST_LIGHT_AFTER_SUNSET_MS = 20 * 60_000;

export interface DailyCallBodyRow extends Omit<DisplaySwellRow, "wave_height" | "wave_period"> {
  forecast_at: string;
  wave_height?: string | number | null;
  wave_period?: string | number | null;
  wind_speed?: string | number | null;
  wind_direction?: string | null;
  wind_direction_deg?: number | null;
  tide_status?: string | null;
}

export interface DailyCallBodyBeach extends DisplaySwellBeach {
  wind_offshore_deg: number | null;
  wind_offshore_tol_deg: number | null;
  aspect_deg: number | null;
  learned_conditions?: unknown;
}

export interface DailyCallBodyInput {
  sourceForecast: DailyCallBodyRow;
  /** Every row that serves the window; null when the caller has none, so no "every row" claim is made. */
  servingForecasts: readonly DailyCallBodyRow[] | null;
  /** The beach day's rows, for "all morning/afternoon"; null when not carried, so no day-part is claimed. */
  dayForecasts: readonly DailyCallBodyRow[] | null;
  /** Sunrise and sunset (ISO) from the daylight window the refiner reads; null means no day-part claim. */
  daylight: { sunrise: string; sunset: string } | null;
  beach: DailyCallBodyBeach;
  window: { start: string; end: string; drivers: readonly WindowDriver[] };
  timezone: string;
  comparison: string | null;
  /** The small home break the body opens with, and the name of the beach the push is for; absent on other pushes. */
  smallHome?: { homeName: string; heightFt: number; beachName: string } | null;
  /** The board the app picks for this row, only when the size sits in that board's ideal band. */
  boardClass: BoardClass | null;
  /** The first-sighting hazard sentence in effect for the window, or null. */
  hazardSentence: string | null;
  /**
   * The highs and lows of the NOAA station table the app's tide chart prints, to the minute; null when
   * the runner could not read it from the database. Only these give a turn time.
   */
  stationTideTurns: ReadonlyArray<{ at: string; type: "high" | "low" }> | null;
  /** The beach day's tide samples (feet), as the window refiner reads them; null when none loaded. */
  tideSamples: ReadonlyArray<{ at: string; heightFt: number }> | null;
}

interface DailyCallBody {
  /** The body opens with the small home break; false when that sentence did not fit. */
  namesSmallHome: boolean;
  body: string;
  clauses: string[];
  /** A tide sentence was due but neither samples nor rows could say it; the runner counts it. */
  tideMissing: boolean;
}

type ClauseKind = "home" | "comparison" | "conditions" | "limit" | "tide" | "board" | "hazard";

/** Dropped first to last until the body fits; the conditions sentence never drops. */
const DROP_ORDER: readonly ClauseKind[] = ["board", "comparison", "limit", "tide", "home", "hazard"];

/** The swell period the app shows for this row at this beach (not the raw wave_period column). */
export function shownPeriodSeconds(row: DailyCallBodyRow, beach: DailyCallBodyBeach): number | null {
  const text = (value: string | number | null | undefined): string | null =>
    value === null || value === undefined ? null : String(value);
  return displaySwellPeriodSeconds({ ...row, wave_height: text(row.wave_height), wave_period: text(row.wave_period) }, beach);
}

/** "4–5 ft", the range swellPhrase and the app show; "Flat" at or below zero. */
export function rangeText(heightFt: number): string {
  return formatWaveHeightRange(heightFt).replace("-", "–").replace(/ft$/, " ft");
}

/**
 * The band word read from the same range text, so the word and the number cannot disagree.
 * "0–1 ft" spans native's flat and ankle bands; a push names the ankle band alone.
 */
function heightWord(range: string, heightFt: number): string {
  const bands = sizeWordBands(range, heightFt);
  if (!bands) return "Flat";
  const label = bandRangeLabel(bands);
  return bands.high === "overhead" || bands.high === "double_overhead" ? label : `${label} high`;
}

function isOffshore(row: DailyCallBodyRow, beach: DailyCallBodyBeach): boolean {
  if (row.wind_direction_deg == null) return false;
  return resolveWindDirection(row.wind_direction_deg, beach.wind_offshore_deg, resolveOffshoreToleranceDeg(beach), beach.aspect_deg)
    === "offshore";
}

const minuteFormatter = zonedFormatter("en-US", { hour: "numeric", minute: "2-digit", hourCycle: "h23" });

export function localMinutes(iso: string, timezone: string): number {
  const parts = minuteFormatter(timezone).formatToParts(new Date(iso));
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0) % 24;
  return hour * 60 + Number(parts.find((part) => part.type === "minute")?.value ?? 0);
}

/** "morning" when the whole window ends by noon, "afternoon" when it starts at or after noon. */
function wholeWindowPart(window: DailyCallBodyInput["window"], timezone: string): "morning" | "afternoon" | null {
  const startMinutes = localMinutes(window.start, timezone);
  const endMinutes = localMinutes(window.end, timezone);
  // A window that crosses local midnight is not inside one half of one day.
  if (startMinutes > endMinutes) return null;
  if (endMinutes <= NOON_MINUTES) return "morning";
  if (startMinutes >= NOON_MINUTES) return "afternoon";
  return null;
}

/**
 * The day's rows in that half of usable daylight: morning is first light to before noon, afternoon is
 * noon to last light. A row covers the time up to the next row (one hour for the last). Null when the
 * rows or the sun times were not carried, or no row falls in that half.
 */
function dayPartRows(input: DailyCallBodyInput, part: "morning" | "afternoon"): DailyCallBodyRow[] | null {
  const { dayForecasts, daylight, timezone } = input;
  if (!dayForecasts || !daylight) return null;
  const firstLightMs = Date.parse(daylight.sunrise) - FIRST_LIGHT_BEFORE_SUNRISE_MS;
  const lastLightMs = Date.parse(daylight.sunset) + LAST_LIGHT_AFTER_SUNSET_MS;
  if (!Number.isFinite(firstLightMs) || !Number.isFinite(lastLightMs)) return null;
  const sorted = [...dayForecasts].sort((left, right) => Date.parse(left.forecast_at) - Date.parse(right.forecast_at));
  const rows = sorted.filter((row, index) => {
    const atMs = Date.parse(row.forecast_at);
    const nextMs = index + 1 < sorted.length ? Date.parse(sorted[index + 1].forecast_at) : atMs + HOUR_MS;
    if (!(nextMs > firstLightMs && atMs < lastLightMs)) return false;
    return (localMinutes(row.forecast_at, timezone) < NOON_MINUTES) === (part === "morning");
  });
  return rows.length > 0 ? rows : null;
}

/** " all morning|afternoon" only when the same wind claim holds for every daylight row of that half. */
function dayPartSuffix(input: DailyCallBodyInput, holds: (row: DailyCallBodyRow) => boolean): string {
  const part = wholeWindowPart(input.window, input.timezone);
  if (!part) return "";
  const rows = dayPartRows(input, part);
  return rows && rows.every((row) => numberOf(row.wind_speed) !== null && holds(row)) ? ` all ${part}` : "";
}

function windClause(input: DailyCallBodyInput): string | null {
  const { sourceForecast: source, servingForecasts: rows, beach } = input;
  if (numberOf(source.wind_speed) === null) return null;
  const speeds = rows?.map((row) => numberOf(row.wind_speed)) ?? [];
  // A row with unknown wind means no claim about every row.
  const known = rows && rows.length > 0 && speeds.every((speed) => speed !== null) ? speeds as number[] : null;
  if (known && rows) {
    // The app's "Calm" label: a speed that rounds to 0 mph.
    const calm = (speed: number): boolean => Math.round(speed) === 0;
    if (known.every(calm)) return `and calm${dayPartSuffix(input, (row) => calm(numberOf(row.wind_speed) as number))}`;
    if (known.every((speed) => speed < LIGHT_WIND_MPH)) {
      const offshore = rows.every((row) => isOffshore(row, beach));
      const holds = (row: DailyCallBodyRow): boolean =>
        (numberOf(row.wind_speed) as number) < LIGHT_WIND_MPH && (!offshore || isOffshore(row, beach));
      return `with light${offshore ? " offshore" : ""} wind${dayPartSuffix(input, holds)}`;
    }
  }
  if (!isOffshore(source, beach)) return `with ${windPhrase(source)}`;
  // "Offshore" already says where the wind blows from; a compass point beside it reads as two directions.
  const speed = numberOf(source.wind_speed) as number;
  return speed < LIGHT_WIND_MPH ? "with light offshore wind" : `with ${Math.round(speed)} mph offshore wind`;
}

/**
 * The conditions sentence's two halves: the size ("Chest high, 3–4 ft at 12s") and the wind clause
 * ("with light offshore wind all morning"). Null when the wave size or the wind is missing.
 */
export function conditionsParts(input: DailyCallBodyInput): { size: string; wind: string } | null {
  const height = numberOf(input.sourceForecast.wave_height);
  if (height === null) return null;
  const wind = windClause(input);
  if (wind === null) return null;
  const period = shownPeriodSeconds(input.sourceForecast, input.beach);
  const periodText = period !== null && period >= NAMED_PERIOD_S ? ` at ${Math.round(period)}s` : "";
  const range = rangeText(height);
  if (range === "Flat") return { size: `Flat${periodText}`, wind };
  return { size: `${heightWord(range, height)}, ${range}${periodText}`, wind };
}

function conditionsSentence(input: DailyCallBodyInput): string | null {
  const parts = conditionsParts(input);
  return parts ? `${parts.size}, ${parts.wind}.` : null;
}

/** The size word the body prints for a height ("Shoulder high" for 4.3 ft); the app names the same band. */
export function heightWordForFt(heightFt: number): string {
  const range = rangeText(heightFt);
  return range === "Flat" ? "Flat" : heightWord(range, heightFt);
}

const SMALL_BANDS: readonly string[] = ["flat", "ankle", "knee", "waist"];

/** Waist high or less today, and at least a foot under the beach the push is for. */
export function isSmallBeside(homeFt: number, otherFt: number): boolean {
  return SMALL_BANDS.includes(heightWordTopBand(homeFt)) && otherFt - homeFt >= BIGGER_BY_FT;
}

/** "Pipes is small today, 2–3 ft." */
function smallHomeSentence(home: { homeName: string; heightFt: number }): string {
  const range = rangeText(home.heightFt);
  return range === "Flat" ? `${home.homeName} is flat today.` : `${home.homeName} is small today, ${range}.`;
}

interface OptionRow {
  row: DailyCallBodyRow;
  beach: DailyCallBodyBeach;
}

/**
 * What the higher-rated beach has over the home break that leads the push, from the two rows the push
 * prints; null when size, period and wind are all close, so no reason is claimed.
 */
export function overHomeReason(other: OptionRow, home: OptionRow): string | null {
  const otherFt = numberOf(other.row.wave_height);
  const homeFt = numberOf(home.row.wave_height);
  if (otherFt !== null && homeFt !== null && otherFt - homeFt >= BIGGER_BY_FT) return "with bigger waves";
  const otherPeriod = shownPeriodSeconds(other.row, other.beach);
  const homePeriod = shownPeriodSeconds(home.row, home.beach);
  if (otherPeriod !== null && homePeriod !== null && otherPeriod >= NAMED_PERIOD_S
    && otherPeriod - homePeriod >= LONGER_PERIOD_BY_S) return `with longer ${Math.round(otherPeriod)}s swell`;
  const otherWind = numberOf(other.row.wind_speed);
  const homeWind = numberOf(home.row.wind_speed);
  return otherWind !== null && homeWind !== null && homeWind - otherWind >= LESS_WIND_BY_MPH ? "with less wind" : null;
}

/** The size word for a range text the body or the app shows ("4–6 ft" reads "Shoulder to head high"). */
export function heightWordForRange(range: string, heightFt: number): string {
  return range === "Flat" ? "Flat" : heightWord(range, heightFt);
}

/** The top band of the height word the body prints for this height ("waist" for "Waist high, 2–3 ft"). */
export function heightWordTopBand(heightFt: number): string {
  const range = rangeText(heightFt);
  if (range === "Flat") return "flat";
  return forecastBandRange(range, heightFt)?.high ?? "flat";
}

/** The beach's own reading of a row's wind, by the classification the body uses for "offshore". */
export function rowWindSide(row: DailyCallBodyRow, beach: DailyCallBodyBeach): "offshore" | "onshore" | "cross-shore" | null {
  if (row.wind_direction_deg == null) return null;
  return resolveWindDirection(row.wind_direction_deg, beach.wind_offshore_deg, resolveOffshoreToleranceDeg(beach), beach.aspect_deg);
}

interface TideTurn {
  atMs: number;
  type: "high" | "low";
}

/**
 * Turns inside the samples, by the detector the window refiner uses. Its boundary points are where the
 * data stops, not a high or low, so they are left out.
 */
function tideTurns(samples: ReadonlyArray<{ at: string; heightFt: number }>): TideTurn[] {
  const firstMs = Date.parse(samples[0].at);
  const lastMs = Date.parse(samples[samples.length - 1].at);
  return new TideExtremaDetector()
    .detectExtrema(samples.map((sample) => ({ ts: sample.at, tide_height_m: sample.heightFt / METERS_TO_FEET })))
    .map((extreme) => ({ atMs: extreme.time * 1000, type: extreme.type }))
    .filter((turn) => turn.atMs > firstMs && turn.atMs < lastMs);
}

/**
 * From the station table the app prints: the turn inside the window, or the tide's way through it and
 * the next turn, each to the minute. Null without a turn on each side of the window.
 */
function tideFromStation(input: DailyCallBodyInput): string | null {
  const turns = (input.stationTideTurns ?? [])
    .map((turn) => ({ atMs: Date.parse(turn.at), type: turn.type }))
    .filter((turn) => Number.isFinite(turn.atMs))
    .sort((left, right) => left.atMs - right.atMs);
  const startMs = Date.parse(input.window.start);
  const endMs = Date.parse(input.window.end);
  const clock = (ms: number): string => formatClock12(new Date(ms).toISOString(), input.timezone);
  const before = turns.filter((turn) => turn.atMs <= startMs).pop();
  const after = turns.find((turn) => turn.atMs >= endMs);
  if (!before || !after) return null;
  const inside = turns.find((turn) => turn.atMs > startMs && turn.atMs < endMs);
  if (inside) return `${inside.type === "high" ? "High" : "Low"} tide at ${clock(inside.atMs)}, mid-window.`;
  if (before.type === after.type) return null;
  return `${after.type === "high" ? "Rising" : "Dropping"} tide the whole window, ${after.type} at ${clock(after.atMs)}.`;
}

/**
 * From the samples: the tide's way through the window, or the turn inside it. Hourly samples cannot
 * time a turn to the minute the app prints, so no turn time is written. Null without samples that
 * cover the window.
 */
function tideFromSamples(input: DailyCallBodyInput): string | null {
  const samples = (input.tideSamples ?? [])
    .filter((sample) => Number.isFinite(sample.heightFt) && Number.isFinite(Date.parse(sample.at)))
    .sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
  const startMs = Date.parse(input.window.start);
  const endMs = Date.parse(input.window.end);
  if (samples.length < 2 || Date.parse(samples[0].at) > startMs || Date.parse(samples[samples.length - 1].at) < endMs) {
    return null;
  }
  const inside = tideTurns(samples).find((turn) => turn.atMs > startMs && turn.atMs < endMs);
  if (inside) return `${inside.type === "high" ? "High" : "Low"} tide mid-window.`;
  const points = samples.map((sample) => ({ time: sample.at, height: sample.heightFt }));
  const startFt = interpolateTideHeight(points, startMs);
  const endFt = interpolateTideHeight(points, endMs);
  if (startFt === null || endFt === null || startFt === endFt) return null;
  return `${endFt > startFt ? "Rising" : "Dropping"} tide the whole window.`;
}

/**
 * Without samples: the serving rows' tide status, only when at least two rows reach within an hour of
 * each window edge and all agree. Row times cannot place a turn.
 */
function tideFromRows(rows: readonly DailyCallBodyRow[] | null, window: DailyCallBodyInput["window"]): string | null {
  if (!rows || rows.length < 2) return null;
  const sorted = [...rows].sort((left, right) => Date.parse(left.forecast_at) - Date.parse(right.forecast_at));
  const firstMs = Date.parse(sorted[0].forecast_at);
  const lastMs = Date.parse(sorted[sorted.length - 1].forecast_at);
  if (!(firstMs <= Date.parse(window.start) + TIDE_ROW_EDGE_MS && lastMs >= Date.parse(window.end) - TIDE_ROW_EDGE_MS)) {
    return null;
  }
  const stages = new Set(sorted.map((row) => normalizeTideStage(row.tide_status)));
  if (stages.size !== 1) return null;
  if (stages.has("rising")) return "Rising tide the whole window.";
  if (stages.has("falling")) return "Dropping tide the whole window.";
  return null;
}

/** The tide through the window, from the station table, then the samples, then the serving rows; null when none can say it. */
export function tideStatement(input: DailyCallBodyInput): string | null {
  return tideFromStation(input) ?? tideFromSamples(input) ?? tideFromRows(input.servingForecasts, input.window);
}

/**
 * An end driver is a real cause, so its limitSentence stays; a tide driver already speaks for the tide.
 * Otherwise the window's end is only the end of a display block, so no "Good until" is written.
 */
function limitAndTideClauses(input: DailyCallBodyInput): { clauses: Array<{ kind: ClauseKind; text: string }>; tideMissing: boolean } {
  const { window, timezone } = input;
  const end = window.drivers.find((driver) => driver.edge === "end");
  if (end?.kind === "tide") {
    return { clauses: [{ kind: "tide", text: limitSentence(window.drivers, window.end, timezone) }], tideMissing: false };
  }
  const limit = end ? [{ kind: "limit" as const, text: limitSentence(window.drivers, window.end, timezone) }] : [];
  const tide = tideStatement(input);
  return {
    clauses: [...limit, ...(tide ? [{ kind: "tide" as const, text: tide }] : [])],
    tideMissing: tide === null,
  };
}

/**
 * The body and the clauses kept, in order; null when the wave size or the wind is missing, so the
 * caller sends today's template.
 */
export function writeDailyCallBody(input: DailyCallBodyInput): DailyCallBody | null {
  const conditions = conditionsSentence(input);
  if (conditions === null) return null;
  const limitAndTide = limitAndTideClauses(input);
  // Size and wind, then the tide, then the comparison: the iOS banner shows about two lines, so the
  // tide time must come before a comparison.
  const { smallHome } = input;
  const clauses: Array<{ kind: ClauseKind; text: string }> = [
    ...(smallHome ? [{ kind: "home" as const, text: smallHomeSentence(smallHome) }] : []),
    { kind: "conditions", text: smallHome ? `${smallHome.beachName} is ${conditions.charAt(0).toLowerCase()}${conditions.slice(1)}` : conditions },
    ...limitAndTide.clauses,
    // "Rated higher than X today" names no reason, so as its own sentence it says nothing the surfer can use.
    ...(input.comparison && !smallHome && comparisonNamesReason(input.comparison)
      ? [{ kind: "comparison" as const, text: `${input.comparison}.` }] : []),
    ...(input.boardClass ? [{ kind: "board" as const, text: boardSizeSentence(input.boardClass) }] : []),
    ...(input.hazardSentence ? [{ kind: "hazard" as const, text: input.hazardSentence }] : []),
  ];
  const length = (): number => clauses.map(({ text }) => text).join(" ").length;
  for (const kind of DROP_ORDER) {
    if (length() <= DAILY_CALL_BODY_MAX_CHARS) break;
    const index = clauses.findIndex((clause) => clause.kind === kind);
    if (index < 0) continue;
    // Without its opening sentence the rest reads as an ordinary push, so it is written as one.
    if (kind === "home") return writeDailyCallBody({ ...input, smallHome: null });
    clauses.splice(index, 1);
  }
  const texts = clauses.map(({ text }) => text);
  return {
    body: texts.join(" "), clauses: texts, tideMissing: limitAndTide.tideMissing, namesSmallHome: Boolean(smallHome),
  };
}
