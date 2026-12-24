import type { ScoreLabel } from "@/lib/utils/score-color-utils";

/** Mexican Spanish: metric throughout, plus feet for wave height, which surfers there also use. */
const LOCALE = "es-MX";
const FEET_TO_METERS = 0.3048;
const MPH_TO_KMH = 1.609344;

function numbersIn(value: string | null | undefined): number[] {
  return value?.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
}

function meters(feet: number): string {
  return (feet * FEET_TO_METERS).toFixed(1);
}

/** "3-4 ft" -> "3–4 pies (0.9–1.2 m)". Null when there is no number to show. */
export function formatHeightEs(value: string | null | undefined): string | null {
  if (/^\s*flat\s*$/i.test(value ?? "")) return "Plano";
  const feet = numbersIn(value);
  if (feet.length === 0) return null;
  const metric = [...new Set(feet.map(meters))].join("–");
  const unit = feet.length === 1 && feet[0] === 1 ? "pie" : "pies";
  return `${feet.join("–")} ${unit} (${metric} m)`;
}

/** Tide can be below zero, so the sign is kept: "-0.4 ft" -> "-0.1 m". */
export function formatTideHeightEs(value: string | null | undefined): string | null {
  const feet = Number.parseFloat(value ?? "");
  if (!Number.isFinite(feet)) return null;
  const metric = (feet * FEET_TO_METERS).toFixed(1).replace(/^-0\.0$/, "0.0");
  return `${metric} m`;
}

/** Spanish compass points write west as "O" (oeste). */
export function formatDirectionEs(value: string | null | undefined): string | null {
  const direction = value?.trim().toUpperCase();
  return direction && /^[NSEW]{1,3}$/.test(direction) ? direction.replaceAll("W", "O") : null;
}

function formatPeriodEs(value: string | null | undefined): string | null {
  const [seconds] = numbersIn(value);
  return seconds ? `${seconds} s` : null;
}

export function formatSwellEs(
  height: string | null | undefined,
  period: string | null | undefined,
  direction: string | null | undefined,
): string | null {
  return (
    [formatHeightEs(height), formatPeriodEs(period), formatDirectionEs(direction)]
      .filter(Boolean)
      .join(" · ") || null
  );
}

/** Null when the forecast has no wind, so the page can say so instead of guessing. */
export function formatWindEs(
  speed: string | null | undefined,
  direction: string | null | undefined,
): string | null {
  if (speed && /calm/i.test(speed)) return "Calma";
  const mph = numbersIn(speed);
  if (mph.length === 0) return null;
  if (Math.max(...mph) === 0) return "Calma";
  const kmh = [...new Set(mph.map((value) => Math.round(value * MPH_TO_KMH)))].join("–");
  return [`${kmh} km/h`, formatDirectionEs(direction)].filter(Boolean).join(" ");
}

const TIDE_PHASES: Record<string, string> = {
  rising: "Subiendo",
  falling: "Bajando",
  high: "Pleamar",
  low: "Bajamar",
  "high slack": "Pleamar",
  "low slack": "Bajamar",
};

export function formatTidePhaseEs(value: string | null | undefined): string | null {
  return TIDE_PHASES[value?.trim().toLowerCase() ?? ""] ?? null;
}

export function formatNextTideEs(value: string | null | undefined): string | null {
  const next = value?.trim().toLowerCase();
  if (next === "high") return "sigue la pleamar";
  if (next === "low") return "sigue la bajamar";
  return null;
}

export function formatWaterTempEs(fahrenheit: number | null | undefined): string | null {
  return fahrenheit == null ? null : `${Math.round(((fahrenheit - 32) * 5) / 9)} °C`;
}

function formatDate(
  iso: string | null | undefined,
  timezone: string,
  options: Intl.DateTimeFormatOptions,
): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(LOCALE, { ...options, timeZone: timezone }).format(date);
}

export function formatTimeEs(iso: string | null | undefined, timezone: string): string | null {
  return formatDate(iso, timezone, { hour: "numeric", minute: "2-digit", hour12: true });
}

export function formatDayEs(iso: string | null | undefined, timezone: string): string | null {
  // Intl writes "jueves, 24 de diciembre"; Spanish takes no comma there.
  return (
    formatDate(iso, timezone, { weekday: "long", day: "numeric", month: "long" })?.replace(",", "") ??
    null
  );
}

export function formatDayTimeEs(iso: string | null | undefined, timezone: string): string | null {
  return formatDate(iso, timezone, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

export const SCORE_CALL_ES: Record<ScoreLabel, { label: string; action: string }> = {
  EPIC: { label: "Épico", action: "De los días raros" },
  GOOD: { label: "Bueno", action: "Vale la pena surfear" },
  FAIR: { label: "Regular", action: "Puede estar divertido" },
  RIDEABLE: { label: "Surfeable", action: "Hay poco, pero hay" },
  MEH: { label: "Flojo", action: "Mejor otro día" },
};

const SKILL_ES: Record<string, string> = {
  beginner: "Principiante",
  intermediate: "Intermedio",
  advanced: "Avanzado",
  expert: "Experto",
};

export function formatSkillEs(value: string | null | undefined): string | null {
  return SKILL_ES[value?.trim().toLowerCase() ?? ""] ?? null;
}

const BREAK_ES: Record<string, string> = {
  beach: "Playa (beach break)",
  point: "Punta (point break)",
  reef: "Arrecife (reef break)",
};

export function formatBreakEs(value: string | null | undefined): string | null {
  return BREAK_ES[value?.trim().toLowerCase() ?? ""] ?? null;
}
