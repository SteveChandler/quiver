import { resolveWindDirection } from "@/lib/alerts/degree-utils";
import { boardSizeSentence, HAZARD_SENTENCES, type FirstSightingHazard } from "@/lib/alerts/swell-outlook/first-sighting";
import type { WindowDriver } from "@/lib/alerts/window-refiner";
import { normalizeTideStage } from "@/lib/beginner/beginner-window-evaluator";
import type { BoardClass } from "@/lib/domains/rideability";
import { formatWaveHeightRange } from "@/lib/formatters/surf-data";
import { bandRangeLabel, forecastBandRange } from "@/lib/formatters/wave-height-bands";
import { formatClock12, LIGHT_WIND_MPH, limitSentence, windPhrase } from "@/lib/notifications/copy/daily-call-copy";
import { TideExtremaDetector } from "@/lib/services/noaa-coops/tide-extrema-detector";
import { METERS_TO_FEET } from "@/lib/utils/unit-conversions";
import { interpolateTideHeight } from "@/lib/utils/tide-interpolation";
import { zonedFormatter } from "@/lib/utils/zoned-formatter";

/**
 * The v2 Daily Call body (DAILY_CALL_BODY_V2_ENABLED): plain sentences with a height word. Every
 * clause is read from the rows, window, board pick or hazard behind the call; a clause whose data is
 * missing is left out.
 */

const DAILY_CALL_BODY_MAX_CHARS = 240;
/** Below this a period is not named in the push. */
const NAMED_PERIOD_S = 10;
const NOON_MINUTES = 12 * 60;

export interface DailyCallBodyRow {
  forecast_at: string;
  wave_height?: string | number | null;
  wave_period?: string | number | null;
  wind_speed?: string | number | null;
  wind_direction?: string | null;
  wind_direction_deg?: number | null;
  tide_status?: string | null;
}

export interface DailyCallBodyBeach {
  wind_offshore_deg: number | null;
  wind_offshore_tol_deg: number | null;
  aspect_deg: number | null;
}

export interface DailyCallBodyInput {
  sourceForecast: DailyCallBodyRow;
  /** Every row that serves the window; null when the caller has none, so no "every row" claim is made. */
  servingForecasts: readonly DailyCallBodyRow[] | null;
  beach: DailyCallBodyBeach;
  window: { start: string; end: string; drivers: readonly WindowDriver[] };
  timezone: string;
  comparison: string | null;
  /** The board the app picks for this row, only when the size sits in that board's ideal band. */
  boardClass: BoardClass | null;
  hazard: FirstSightingHazard | null;
  /** The beach day's tide samples (feet), as the window refiner reads them; null when none loaded. */
  tideSamples: ReadonlyArray<{ at: string; heightFt: number }> | null;
}

interface DailyCallBody {
  body: string;
  clauses: string[];
  /** A tide sentence was due but neither samples nor rows could say it; the runner counts it. */
  tideMissing: boolean;
}

type ClauseKind = "comparison" | "conditions" | "limit" | "tide" | "board" | "hazard";

/** Dropped first to last until the body fits; the conditions sentence never drops. */
const DROP_ORDER: readonly ClauseKind[] = ["board", "comparison", "limit", "tide", "hazard"];

function numberOf(value: unknown): number | null {
  const parsed = Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : null;
}

/** "4–5 ft", the range swellPhrase and the app show; "Flat" at or below zero. */
function rangeText(heightFt: number): string {
  return formatWaveHeightRange(heightFt).replace("-", "–").replace(/ft$/, " ft");
}

/**
 * The band word read from the same range text, so the word and the number cannot disagree.
 * "0–1 ft" spans native's flat and ankle bands; a push names the ankle band alone.
 */
function heightWord(range: string, heightFt: number): string {
  const bands = forecastBandRange(range, heightFt);
  if (!bands || bands.high === "flat") return "Flat";
  const label = bandRangeLabel(bands.low === "flat" ? { low: bands.high, high: bands.high } : bands);
  return bands.high === "overhead" || bands.high === "double_overhead" ? label : `${label} high`;
}

function isOffshore(row: DailyCallBodyRow, beach: DailyCallBodyBeach): boolean {
  if (row.wind_direction_deg == null) return false;
  return resolveWindDirection(row.wind_direction_deg, beach.wind_offshore_deg, beach.wind_offshore_tol_deg, beach.aspect_deg)
    === "offshore";
}

const minuteFormatter = zonedFormatter("en-US", { hour: "numeric", minute: "2-digit", hourCycle: "h23" });

function localMinutes(iso: string, timezone: string): number {
  const parts = minuteFormatter(timezone).formatToParts(new Date(iso));
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0) % 24;
  return hour * 60 + Number(parts.find((part) => part.type === "minute")?.value ?? 0);
}

/** "morning" when the whole window ends by noon, "afternoon" when it starts at or after noon. */
function wholeWindowPart(window: DailyCallBodyInput["window"], timezone: string): "morning" | "afternoon" | null {
  if (localMinutes(window.end, timezone) <= NOON_MINUTES) return "morning";
  if (localMinutes(window.start, timezone) >= NOON_MINUTES) return "afternoon";
  return null;
}

function windClause(input: DailyCallBodyInput): string | null {
  const { sourceForecast: source, servingForecasts: rows, beach } = input;
  if (numberOf(source.wind_speed) === null) return null;
  const speeds = rows?.map((row) => numberOf(row.wind_speed)) ?? [];
  // A row with unknown wind means no claim about every row.
  const known = rows && rows.length > 0 && speeds.every((speed) => speed !== null) ? speeds as number[] : null;
  if (known && rows) {
    const part = wholeWindowPart(input.window, input.timezone);
    const suffix = part ? ` all ${part}` : "";
    // The app's "Calm" label: a speed that rounds to 0 mph.
    if (known.every((speed) => Math.round(speed) === 0)) return `and calm${suffix}`;
    if (known.every((speed) => speed < LIGHT_WIND_MPH)) {
      return `with light${rows.every((row) => isOffshore(row, beach)) ? " offshore" : ""} wind${suffix}`;
    }
  }
  const phrase = windPhrase(source);
  return `with ${isOffshore(source, beach) ? phrase.replace(/ wind$/, " offshore wind") : phrase}`;
}

function conditionsSentence(input: DailyCallBodyInput): string | null {
  const height = numberOf(input.sourceForecast.wave_height);
  if (height === null) return null;
  const wind = windClause(input);
  if (wind === null) return null;
  const period = numberOf(input.sourceForecast.wave_period);
  const periodText = period !== null && period >= NAMED_PERIOD_S ? ` at ${Math.round(period)}s` : "";
  const range = rangeText(height);
  if (range === "Flat") return `Flat${periodText}, ${wind}.`;
  return `${heightWord(range, height)}, ${range}${periodText}, ${wind}.`;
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

/** From the samples: the tide's way through the window, or the turn inside it. Null without samples that cover the window. */
function tideFromSamples(input: DailyCallBodyInput): string | null {
  const samples = (input.tideSamples ?? [])
    .filter((sample) => Number.isFinite(sample.heightFt) && Number.isFinite(Date.parse(sample.at)))
    .sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
  const startMs = Date.parse(input.window.start);
  const endMs = Date.parse(input.window.end);
  if (samples.length < 2 || Date.parse(samples[0].at) > startMs || Date.parse(samples[samples.length - 1].at) < endMs) {
    return null;
  }
  const clock = (ms: number): string => formatClock12(new Date(ms).toISOString(), input.timezone);
  const turns = tideTurns(samples);
  const inside = turns.find((turn) => turn.atMs > startMs && turn.atMs < endMs);
  if (inside) return `${inside.type === "high" ? "High" : "Low"} tide at ${clock(inside.atMs)}, mid-window.`;
  const points = samples.map((sample) => ({ time: sample.at, height: sample.heightFt }));
  const startFt = interpolateTideHeight(points, startMs);
  const endFt = interpolateTideHeight(points, endMs);
  if (startFt === null || endFt === null || startFt === endFt) return null;
  const rising = endFt > startFt;
  const next = turns.find((turn) => turn.atMs >= endMs && turn.type === (rising ? "high" : "low"));
  const turnText = next ? `, ${next.type} at ${clock(next.atMs)}` : "";
  return `${rising ? "Rising" : "Dropping"} tide the whole window${turnText}.`;
}

/** Without samples: every serving row's tide moving one way. Row times cannot place a turn. */
function tideFromRows(rows: readonly DailyCallBodyRow[] | null): string | null {
  if (!rows || rows.length === 0) return null;
  const stages = new Set(rows.map((row) => normalizeTideStage(row.tide_status)));
  if (stages.size !== 1) return null;
  if (stages.has("rising")) return "Rising tide the whole window.";
  if (stages.has("falling")) return "Dropping tide the whole window.";
  return null;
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
  const tide = tideFromSamples(input) ?? tideFromRows(input.servingForecasts);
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
  const clauses: Array<{ kind: ClauseKind; text: string }> = [
    ...(input.comparison ? [{ kind: "comparison" as const, text: `${input.comparison}.` }] : []),
    { kind: "conditions", text: conditions },
    ...limitAndTide.clauses,
    ...(input.boardClass ? [{ kind: "board" as const, text: boardSizeSentence(input.boardClass) }] : []),
    ...(input.hazard ? [{ kind: "hazard" as const, text: HAZARD_SENTENCES[input.hazard] }] : []),
  ];
  const length = (): number => clauses.map(({ text }) => text).join(" ").length;
  for (const kind of DROP_ORDER) {
    if (length() <= DAILY_CALL_BODY_MAX_CHARS) break;
    const index = clauses.findIndex((clause) => clause.kind === kind);
    if (index >= 0) clauses.splice(index, 1);
  }
  const texts = clauses.map(({ text }) => text);
  return { body: texts.join(" "), clauses: texts, tideMissing: limitAndTide.tideMissing };
}
