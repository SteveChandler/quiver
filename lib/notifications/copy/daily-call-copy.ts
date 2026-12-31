import { zonedFormatter } from "@/lib/utils/zoned-formatter";
import type { WindowDriver } from "@/lib/alerts/window-refiner";
import { formatWaveHeightRange } from "@/lib/formatters/surf-data";
import { parseFiniteNumberOrNull as numberOf } from "@/lib/utils/number-parsing";

/**
 * Plain-language pieces of the Daily Call push. Every claim is read from the
 * forecast or window that produced the call; nothing is asserted about a beach
 * that was not evaluated.
 */

export const LIGHT_WIND_MPH = 5;
const PARK_SUFFIX = /\s+(State Beach|State Park|County Park|Beach Park)$/i;

// Thresholds for naming the reason the winner beat home.
export const BIGGER_BY_FT = 1;
export const LONGER_PERIOD_BY_S = 3;
export const LESS_WIND_BY_MPH = 4;
const UNNAMED_COMPARISON = "Rated higher than";

interface ForecastNumbers {
  wave_height?: string | number | null;
  wave_period?: string | number | null;
  wave_direction?: string | null;
  wind_speed?: string | number | null;
  wind_direction?: string | null;
}

export function notificationBeachName(beach: { name: string; short_name?: string | null }): string {
  if (beach.short_name?.trim()) return beach.short_name.trim();
  const trimmed = beach.name.replace(PARK_SUFFIX, "").trim();
  return trimmed || beach.name;
}

const clockFormatter = zonedFormatter("en-US", { hour: "numeric", minute: "2-digit", hour12: true });

function clockParts(iso: string, timezone: string): { hour: number; minute: string; meridiem: string } {
  const parts = clockFormatter(timezone).formatToParts(new Date(iso));
  return {
    hour: Number(parts.find((part) => part.type === "hour")?.value ?? 0),
    minute: parts.find((part) => part.type === "minute")?.value ?? "00",
    meridiem: (parts.find((part) => part.type === "dayPeriod")?.value ?? "").toUpperCase(),
  };
}

function clockText(parts: { hour: number; minute: string }): string {
  return parts.minute === "00" ? `${parts.hour}` : `${parts.hour}:${parts.minute}`;
}

/** "8 AM", "6:39 AM". */
export function formatClock12(iso: string, timezone: string): string {
  const parts = clockParts(iso, timezone);
  return `${clockText(parts)} ${parts.meridiem}`;
}

/** "8 to 11 AM", "11 AM to 2 PM", "6:39 to ~7:45 AM" (a tilde marks an estimated edge). */
export function formatWindowLabel(
  startIso: string,
  endIso: string,
  timezone: string,
  options: { approximateStart?: boolean; approximateEnd?: boolean; forBody?: boolean } = {},
): string {
  const start = clockParts(startIso, timezone);
  const end = clockParts(endIso, timezone);
  const startText = `${options.approximateStart ? "~" : ""}${clockText(start)}`;
  const endText = `${options.approximateEnd ? "~" : ""}${clockText(end)}`;
  const separator = options.forBody ? "–" : " to ";
  return start.meridiem === end.meridiem
    ? `${startText}${separator}${endText} ${end.meridiem}`
    : `${startText} ${start.meridiem}${separator}${endText} ${end.meridiem}`;
}

/** "4–5 ft at 15s WSW", the same height range the app shows. */
export function swellPhrase(forecast: ForecastNumbers): string {
  const height = numberOf(forecast.wave_height);
  // Period and direction qualify the size ("at 15s WSW"); alone they read as a broken phrase.
  if (height === null) return "";
  const period = numberOf(forecast.wave_period);
  const size = formatWaveHeightRange(height).replace("-", "–").replace(/ft$/, " ft");
  return [
    size,
    period === null ? null : `at ${Math.round(period)}s`,
    forecast.wave_direction?.trim() || null,
  ].filter(Boolean).join(" ");
}

export function windPhrase(forecast: ForecastNumbers): string {
  const speed = numberOf(forecast.wind_speed);
  // A missing wind is unknown, not light.
  if (speed === null) return "wind unknown";
  if (speed < LIGHT_WIND_MPH) return "light wind";
  return [`${Math.round(speed)} mph`, forecast.wind_direction?.trim() || null, "wind"].filter(Boolean).join(" ");
}

/** " with 8 mph NW wind" for the body; empty when the speed is unknown, so a push never prints a stand-in. */
export function windClause(forecast: ForecastNumbers): string {
  return numberOf(forecast.wind_speed) === null ? "" : ` with ${windPhrase(forecast)}`;
}

/**
 * The body's first sentence and its trailing space, from the known parts only
 * ("Bigger than OB today: 4–5 ft at 15s WSW with light wind. "); empty when no
 * part is known, so a body never starts with punctuation.
 */
export function openingSentence(comparison: string | null, forecast: ForecastNumbers): string {
  const swell = swellPhrase(forecast);
  const wind = windClause(forecast);
  const conditions = swell ? `${swell}${wind}` : wind && windPhrase(forecast);
  const sentence = comparison && conditions ? `${comparison}: ${conditions}` : comparison || conditions;
  return sentence ? `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}. ` : "";
}

function swingStartClock(iso: string, timezone: string): string {
  const clock = formatClock12(iso, timezone);
  return clock === "12 PM" ? "noon" : clock;
}

/**
 * A window the tide opens and closes moving one way: it entered the band over
 * one edge and leaves over the other. Only band crossings qualify (bandEdge is
 * set only with NEXT_PUBLIC_TIDE_SWING_ENABLED), so a direction-only change never claims
 * "too low" or "too full".
 */
function tideSwingSentence(drivers: readonly WindowDriver[], endClock: string, timezone: string): string | null {
  const start = drivers.find((driver) => driver.edge === "start");
  const end = drivers.find((driver) => driver.edge === "end");
  if (start?.kind !== "tide" || end?.kind !== "tide") return null;
  const falling = start.label.startsWith("falling") && end.label.startsWith("falling");
  const rising = start.label.startsWith("rising") && end.label.startsWith("rising");
  if (falling && start.bandEdge === "max" && end.bandEdge === "min") {
    return `Best on the drop from ${swingStartClock(start.at, timezone)} until it gets too low around ${endClock}.`;
  }
  if (rising && start.bandEdge === "min" && end.bandEdge === "max") {
    return `Best on the push from ${swingStartClock(start.at, timezone)} until it gets too full around ${endClock}.`;
  }
  return null;
}

/** What closes the window, read from the driver the refiner chose for its end. */
export function limitSentence(drivers: readonly WindowDriver[], endIso: string, timezone: string): string {
  const end = drivers.find((driver) => driver.edge === "end");
  const at = formatClock12(end?.at ?? endIso, timezone);
  const swing = tideSwingSentence(drivers, at, timezone);
  if (swing) return swing;
  switch (end?.kind) {
    case "tide":
      return end.label.startsWith("rising")
        ? `Best before the tide fills in around ${at}.`
        : `Best before the tide drops around ${at}.`;
    case "wind":
      return `Best before the wind picks up around ${at}.`;
    case "swell":
      return `Best before the swell angle shifts around ${at}.`;
    case "daylight":
      return `Good until dark around ${at}.`;
    default:
      return `Good until ${at}.`;
  }
}

interface AlsoGoodBeach {
  beach_name: string;
  window_local: string;
  wave_height_ft?: number | null;
  reason?: string;
}

/**
 * "Also good: Del Mar 5–6 PM (3–4 ft) and Scripps 2–6 PM (3–4 ft)."
 * A reason follows its beach: "Also good: Osprey 11 AM–1 PM (3–4 ft), with longer 14s swell."
 */
export function alsoGoodSentence(options: readonly AlsoGoodBeach[]): string {
  const items = options.map((option) => {
    const height = option.wave_height_ft;
    const size = height == null || !(height > 0) ? "" : ` (${swellPhrase({ wave_height: height })})`;
    // A push reads an estimated edge as a plain time.
    return `${option.beach_name} ${option.window_local.replace(/~/g, "")}${size}${option.reason ? `, ${option.reason}` : ""}`;
  });
  const list = items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items[0];
  return `Also good: ${list}.`;
}

interface ComparedBeach {
  forecast: ForecastNumbers;
  minutes: number;
}

/**
 * Why the winner beat the surfer's home beach, from their forecasts. Only called
 * when home produced its own go window, so both sides were evaluated.
 */
export function comparisonLine(winner: ComparedBeach, home: ComparedBeach & { name: string }): string {
  const height = (numberOf(winner.forecast.wave_height) ?? 0) - (numberOf(home.forecast.wave_height) ?? 0);
  const period = (numberOf(winner.forecast.wave_period) ?? 0) - (numberOf(home.forecast.wave_period) ?? 0);
  const homeWind = numberOf(home.forecast.wind_speed);
  const winnerWind = numberOf(winner.forecast.wind_speed);
  // Only compare wind when both forecasts have it.
  const wind = homeWind !== null && winnerWind !== null ? homeWind - winnerWind : 0;
  if (height >= BIGGER_BY_FT) return `Bigger than ${home.name} today`;
  if (period >= LONGER_PERIOD_BY_S) return `Longer-period swell than ${home.name} today`;
  if (wind >= LESS_WIND_BY_MPH) return `Less wind than ${home.name} today`;
  return `${UNNAMED_COMPARISON} ${home.name} today`;
}

/** True when the line names why the winner beat home (size, period or wind), not only that it did. */
export function comparisonNamesReason(line: string): boolean {
  return !line.startsWith(UNNAMED_COMPARISON);
}
