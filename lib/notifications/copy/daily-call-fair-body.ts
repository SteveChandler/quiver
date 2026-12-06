import { createHash } from "node:crypto";

import type { WindowDriver } from "@/lib/alerts/window-refiner";
import {
  conditionsParts,
  DAILY_CALL_BODY_MAX_CHARS,
  heightWordTopBand,
  localMinutes,
  rowWindSide,
  shownPeriodSeconds,
  tideStatement,
  type DailyCallBodyInput,
  type DailyCallBodyRow,
} from "@/lib/notifications/copy/daily-call-body";
import { formatClock12, LIGHT_WIND_MPH } from "@/lib/notifications/copy/daily-call-copy";
import { zonedFormatter } from "@/lib/utils/zoned-formatter";

/**
 * The fair-day Daily Call body (DAILY_CALL_FAIR_DAY_ENABLED): decent, not great. It reuses the v2
 * conditions and tide sentences and adds a verdict, at most one proved reason, and a close. Every part
 * has a stable id; the runner stores the ids so the next fair push rotates to parts used least recently.
 */

const NOON_MINUTES = 12 * 60;
const EARLY_END_MINUTES = 11 * 60;
const QUICK_WINDOW_MINUTES = 120;
const HOUR_WINDOW_MINUTES = 60;
/** Below this the push does not name the period (the v2 rule), and only below it is a swell "short". */
const SHORT_PERIOD_S = 10;
/**
 * A score part can be the reason only at or under 65% of its own points; the lowest share whose fact
 * holds wins. A 9 s swell earns 12 of 20 period points (60%).
 */
const WEAK_PART_MAX_FRACTION = 0.65;

const COMPONENT_MAX_POINTS = { waveFit: 45, period: 20, wind: 25, tide: 10, swellAlignment: 15 } as const;

const TIDE_EFFECTS = new Set(["tide_outside_band", "tide_swing"]);
const WIND_EFFECTS = new Set(["cap_small_onshore", "cap_wind_chop", "wind_chop"]);

/** The score facts of the source row, as scoreWindowConditionDetails returns them. */
export interface FairScoreFacts {
  components: {
    waveFit: number;
    period: number;
    wind: number;
    tide: number;
    windQuality?: number;
    swellAlignment?: number;
  };
  appliedEffects: readonly string[];
  idealMinFt: number;
  idealMaxFt: number;
  /** True when the score band says "Worth it" and the condition character lowers it to "Maybe". */
  characterGated?: boolean;
}

export interface DailyCallFairBodyInput extends DailyCallBodyInput {
  /** The title sent with the body; "fallback" (the short {beach} {window} form) forces the verdict-first shape. */
  titleId: string;
  /** Null when the runner could not prove the facts; the body then has no reason clause. */
  facts: FairScoreFacts | null;
  /** The surfer's fair part ids from the last 30 days, most recent first. */
  recentFairParts: readonly string[];
  /** userId + alertDate: the same surfer and day always get the same body. */
  seed: string;
}

export interface DailyCallFairBody {
  body: string;
  /** The ids of the shape, verdict, reason and close the body kept. */
  parts: string[];
  /** Always false: a fair body without a tide sentence is not written (Steven: the tide is required). */
  tideMissing: false;
}

export type FairShapeId = "s-verdict" | "s-reason" | "s-size";

export interface FairPartChoice {
  shape: FairShapeId;
  verdict: string;
  reason: string | null;
  /** Null when no close fits this window and title; the body then ends after the tide (or the hazard). */
  close: string | null;
}

interface ReasonText {
  clause: string;
  sentence: string;
  /** The clause says the wind itself, so the conditions sentence leaves its wind clause out. */
  replacesWind: boolean;
}

export const FAIR_VERDICTS: Readonly<Record<string, string>> = {
  "v-decent": "Decent, not great.",
  "v-good-enough": "Good enough to go.",
  "v-fun": "Fun, not epic.",
  "v-nothing-special": "Nothing special, still surf.",
  "v-get-a-few": "You'll get a few.",
  "v-average": "Average day. Average is fine.",
  "v-desk": "Beats the desk.",
};

/** Closes without a time; each says "fair" on its own. */
export const FAIR_PLAIN_CLOSES: Readonly<Record<string, string>> = {
  "c-hour": "Go if you have the hour.",
  "c-quick": "A quick one does it.",
  "c-early": "Go early, keep it short.",
};

export const FAIR_TIMED_CLOSE_IDS = ["c-good-enough", "c-get-a-few"] as const;

export const FAIR_REASON_IDS = [
  "r-short-at", "r-short-jumbled", "r-wind-by", "r-wind-onshore",
  "r-tide-mid", "r-tide-soft", "r-small-side", "r-small-slow",
] as const;

/** Parts that would repeat the title's key words. */
const TITLE_EXCLUDES: Readonly<Record<string, readonly string[]>> = {
  f01: ["v-good-enough", "c-good-enough"],
  f02: ["v-decent"],
  f03: ["v-fun"],
  f04: ["v-get-a-few", "c-get-a-few"],
  f05: ["c-quick"],
  f07: ["v-fun"],
  f08: ["c-early"],
  f09: ["r-tide-mid"],
  f10: ["v-desk"],
};

/** Verdict and close pairs that would say one phrase twice. */
const PART_CONFLICTS: Readonly<Record<string, string>> = {
  "v-good-enough": "c-good-enough",
  "v-get-a-few": "c-get-a-few",
};

function numberOf(value: unknown): number | null {
  const parsed = Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function driver(window: DailyCallBodyInput["window"], edge: "start" | "end"): WindowDriver | undefined {
  return window.drivers.find((value) => value.edge === edge);
}

function windowMinutes(window: DailyCallBodyInput["window"]): number {
  return (Date.parse(window.end) - Date.parse(window.start)) / 60_000;
}

const weekdayFormatter = zonedFormatter("en-US", { weekday: "short" });

/** Monday to Friday by the beach's own date at the window's start, not the server's or the surfer's. */
export function isBeachWeekday(windowStart: string, timezone: string): boolean {
  const day = weekdayFormatter(timezone).format(new Date(windowStart));
  return day !== "Sat" && day !== "Sun";
}

function endsBefore(window: DailyCallBodyInput["window"], timezone: string, minutes: number): boolean {
  const start = localMinutes(window.start, timezone);
  const end = localMinutes(window.end, timezone);
  return start <= end && end < minutes;
}

function effectFamily(effects: readonly string[]): "tide" | "wind" | "other" | null {
  if (effects.length === 0) return null;
  if (effects.every((code) => TIDE_EFFECTS.has(code))) return "tide";
  if (effects.every((code) => WIND_EFFECTS.has(code))) return "wind";
  return "other";
}

/** The window's size facts behind the "Fun size." title: the height word is waist high or smaller, and no bigger than ideal. */
function isFunSize(input: Pick<DailyCallBodyInput, "sourceForecast">, facts: FairScoreFacts | null): boolean {
  const height = numberOf(input.sourceForecast.wave_height);
  if (height === null || facts === null || height > facts.idealMaxFt) return false;
  return ["flat", "ankle", "knee", "waist"].includes(heightWordTopBand(height));
}

/** The daily_fair title tags whose facts hold; "generic" is always one. */
export function fairTitleTags(input: {
  sourceForecast: DailyCallBodyRow;
  window: DailyCallBodyInput["window"];
  timezone: string;
  isHomeBeach: boolean;
  facts: FairScoreFacts | null;
}): string[] {
  const { window, timezone, facts } = input;
  const tags = ["generic"];
  if (windowMinutes(window) <= QUICK_WINDOW_MINUTES) tags.push("quick");
  if (input.isHomeBeach) tags.push("home-beach");
  if (isFunSize(input, facts)) tags.push("fun-size");
  if (driver(window, "end")?.kind === "wind" && endsBefore(window, timezone, EARLY_END_MINUTES)) tags.push("early-wind");
  if (isMidTideWindow(window)) tags.push("mid-tide");
  if (isBeachWeekday(window.start, timezone)) tags.push("weekday");
  return tags;
}

/**
 * The tide opens and closes the window while it moves one way, so the window sits around the mid tide.
 * With one edge rising and the other falling, the window is around a high or a low instead.
 */
function isMidTideWindow(window: DailyCallBodyInput["window"]): boolean {
  const start = driver(window, "start");
  const end = driver(window, "end");
  if (start?.kind !== "tide" || end?.kind !== "tide") return false;
  return (start.label.startsWith("rising") && end.label.startsWith("rising"))
    || (start.label.startsWith("falling") && end.label.startsWith("falling"));
}

type ScorePart = keyof typeof COMPONENT_MAX_POINTS;
/** The order of parts tied at the same share. */
const TIE_ORDER: readonly ScorePart[] = ["period", "wind", "tide", "waveFit", "swellAlignment"];

/**
 * The score parts at or under 65% of their own maximum, lowest share first (ties in TIE_ORDER).
 * The reason is the first of these whose fact holds.
 */
export function weakScoreParts(facts: FairScoreFacts, windKnown: boolean): ScorePart[] {
  const { components } = facts;
  const fractions: Array<{ part: ScorePart; fraction: number }> = [
    { part: "waveFit", fraction: components.waveFit / COMPONENT_MAX_POINTS.waveFit },
    { part: "period", fraction: components.period / COMPONENT_MAX_POINTS.period },
    { part: "tide", fraction: components.tide / COMPONENT_MAX_POINTS.tide },
  ];
  // The wind part is a placeholder when the speed is unknown; with direction scoring the scored term is windQuality.
  if (windKnown) fractions.push({ part: "wind", fraction: (components.windQuality ?? components.wind) / COMPONENT_MAX_POINTS.wind });
  if (components.swellAlignment !== undefined) {
    fractions.push({ part: "swellAlignment", fraction: components.swellAlignment / COMPONENT_MAX_POINTS.swellAlignment });
  }
  return fractions
    .filter(({ fraction }) => Number.isFinite(fraction) && fraction <= WEAK_PART_MAX_FRACTION)
    .sort((left, right) => left.fraction - right.fraction || TIE_ORDER.indexOf(left.part) - TIE_ORDER.indexOf(right.part))
    .map(({ part }) => part);
}

/** "an" before 8, 11 and 18 (and 80–89); "a" before every other speed. */
function article(value: number): string {
  return /^8/.test(String(value)) || value === 11 || value === 18 ? "an" : "a";
}

/** The reasons whose stored fact holds for one cause; empty when none does. */
function factReasons(
  input: DailyCallFairBodyInput,
  facts: FairScoreFacts,
  wanted: "short" | "small" | "wind" | "onshore" | "tide",
): Map<string, ReasonText> {
  const reasons = new Map<string, ReasonText>();
  const { window, timezone, sourceForecast: source } = input;
  const end = driver(window, "end");
  if (wanted === "short") {
    const period = shownPeriodSeconds(source, input.beach);
    const shown = period === null ? null : Math.round(period);
    if (shown !== null && shown > 0 && shown < SHORT_PERIOD_S) {
      reasons.set("r-short-at", { clause: `but the swell is short at ${shown}s`, sentence: `The swell is short at ${shown}s.`, replacesWind: false });
      reasons.set("r-short-jumbled", { clause: `on a short ${shown}s swell, so a bit jumbled`, sentence: `A short ${shown}s swell, so a bit jumbled.`, replacesWind: false });
    }
  }
  if (wanted === "small") {
    const height = numberOf(source.wave_height);
    if (height !== null && height < facts.idealMinFt) {
      reasons.set("r-small-side", { clause: "but on the small side", sentence: "On the small side.", replacesWind: false });
      reasons.set("r-small-slow", { clause: "but small and slow between sets", sentence: "Small and slow between sets.", replacesWind: false });
    }
  }
  if (wanted === "wind" || wanted === "onshore") {
    if (wanted === "wind" && end?.kind === "wind" && Number.isFinite(Date.parse(end.at))) {
      const at = formatClock12(end.at, timezone);
      reasons.set("r-wind-by", { clause: `but the wind gets on it by ${at}`, sentence: `The wind gets on it by ${at}.`, replacesWind: false });
    }
    const windSpeed = numberOf(source.wind_speed);
    const rows = input.servingForecasts && input.servingForecasts.length > 0 ? input.servingForecasts : [source];
    const speed = windSpeed === null ? null : Math.round(windSpeed);
    const onshore = rowWindSide(source, input.beach) === "onshore"
      && rows.every((row) => rowWindSide(row, input.beach) === "onshore");
    if (speed !== null && speed >= LIGHT_WIND_MPH && onshore) {
      const wind = `${article(speed)} ${speed} mph onshore wind`;
      reasons.set("r-wind-onshore", { clause: `with some bump from ${wind}`, sentence: `Some bump from ${wind}.`, replacesWind: true });
    }
  }
  if (wanted === "tide") {
    if (isMidTideWindow(window)) {
      reasons.set("r-tide-mid", { clause: "but only around the mid tide", sentence: "Only around the mid tide.", replacesWind: false });
    }
    if (end?.kind === "tide" && end.label.startsWith("rising")) {
      reasons.set("r-tide-soft", { clause: "but it goes soft when the tide fills in", sentence: "It goes soft when the tide fills in.", replacesWind: false });
    }
  }
  return reasons;
}

/** Each reason a stored fact proves, by id. */
export function provedReasons(input: DailyCallFairBodyInput): Map<string, ReasonText> {
  const { facts, sourceForecast: source } = input;
  if (!facts) return new Map();
  const family = effectFamily(facts.appliedEffects);
  let reasons: Map<string, ReasonText>;
  if (family !== null) {
    // A binding ceiling is the reason, or there is none.
    reasons = family === "tide" || family === "wind" ? factReasons(input, facts, family) : new Map();
  } else if (facts.characterGated) {
    // The character gate made the day a Maybe: a short swell, else an onshore wind, else no clause.
    const period = shownPeriodSeconds(source, input.beach);
    const shown = period === null ? null : Math.round(period);
    reasons = factReasons(input, facts, shown !== null && shown > 0 && shown < SHORT_PERIOD_S ? "short" : "onshore");
  } else {
    // The weak parts, lowest share first: the first one whose fact holds is the reason.
    reasons = new Map();
    for (const part of weakScoreParts(facts, numberOf(source.wind_speed) !== null)) {
      const wanted = part === "period" ? "short" : part === "waveFit" ? "small" : part === "wind" ? "wind" : part === "tide" ? "tide" : null;
      if (!wanted) continue;
      reasons = factReasons(input, facts, wanted);
      if (reasons.size > 0) break;
    }
  }
  for (const excluded of TITLE_EXCLUDES[input.titleId] ?? []) reasons.delete(excluded);
  return reasons;
}

function eligibleVerdicts(input: DailyCallFairBodyInput): string[] {
  const excluded = new Set(TITLE_EXCLUDES[input.titleId] ?? []);
  return Object.keys(FAIR_VERDICTS).filter((id) =>
    !excluded.has(id) && (id !== "v-desk" || isBeachWeekday(input.window.start, input.timezone)));
}

export function eligibleCloses(input: DailyCallFairBodyInput, verdict: string | null, reason: string | null = null): string[] {
  const excluded = new Set(TITLE_EXCLUDES[input.titleId] ?? []);
  if (verdict && PART_CONFLICTS[verdict]) excluded.add(PART_CONFLICTS[verdict]);
  const minutes = windowMinutes(input.window);
  // The wind reason already gives the time the window ends.
  const closes: string[] = reason === "r-wind-by" ? [] : [...FAIR_TIMED_CLOSE_IDS];
  if (minutes >= HOUR_WINDOW_MINUTES) closes.push("c-hour");
  if (minutes <= QUICK_WINDOW_MINUTES) closes.push("c-quick");
  if (endsBefore(input.window, input.timezone, NOON_MINUTES)) closes.push("c-early");
  return closes.filter((id) => !excluded.has(id));
}

function hashIndex(value: string, length: number): number {
  return createHash("sha256").update(value).digest().readUInt32BE(0) % length;
}

/** The option used least recently (never used first); ties break by the seed. Null for an empty pool. */
function leastRecent(options: readonly string[], recent: readonly string[], seed: string, pool: string): string | null {
  if (options.length === 0) return null;
  const lastUse = (id: string): number => {
    const index = recent.indexOf(id);
    return index === -1 ? Number.POSITIVE_INFINITY : index;
  };
  const oldest = Math.max(...options.map(lastUse));
  const tied = options.filter((id) => lastUse(id) === oldest);
  return tied[hashIndex(`${seed}:${pool}`, tied.length)];
}

/** Picks the shape, verdict, reason and close from the facts, the title and the surfer's recent parts. */
export function chooseFairParts(input: DailyCallFairBodyInput): FairPartChoice | null {
  const reasons = provedReasons(input);
  const recent = input.recentFairParts;
  const reason = leastRecent([...reasons.keys()], recent, input.seed, "reason");
  const shapes: FairShapeId[] = reason && input.titleId !== "fallback" ? ["s-verdict", "s-reason", "s-size"] : ["s-verdict"];
  const shape = leastRecent(shapes, recent, input.seed, "shape") as FairShapeId;
  const verdict = leastRecent(eligibleVerdicts(input), recent, input.seed, "verdict");
  if (!verdict) return null;
  const close = leastRecent(eligibleCloses(input, verdict, reason), recent, input.seed, "close");
  return { shape, verdict, reason, close };
}

function closeText(id: string, input: DailyCallBodyInput): string | null {
  if (FAIR_PLAIN_CLOSES[id]) return FAIR_PLAIN_CLOSES[id];
  if (!Number.isFinite(Date.parse(input.window.end))) return null;
  const end = formatClock12(input.window.end, input.timezone);
  if (id === "c-good-enough") return `Good enough to go until ${end}.`;
  if (id === "c-get-a-few") return `Get a few before ${end}.`;
  return null;
}

/** The station sentence without its clock time: "High tide mid-window.", "Rising tide the whole window." */
export function tideWithoutTime(tide: string): string {
  return tide
    .replace(/^(High|Low) tide at [^,]+, mid-window\.$/, "$1 tide mid-window.")
    .replace(/^(Rising|Dropping) tide the whole window, (?:high|low) at [^.]+\.$/, "$1 tide the whole window.");
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

interface Keep {
  close: boolean;
  reason: boolean;
  verdict: boolean;
  tideTime: boolean;
  hazard: boolean;
}

/**
 * Writes the body for explicit parts; null when the size, wind or tide cannot be said, a part is not
 * proved for this input, or no fair marker fits in 240 characters.
 */
export function composeFairBody(input: DailyCallFairBodyInput, choice: FairPartChoice): DailyCallFairBody | null {
  const conditions = conditionsParts(input);
  if (!conditions) return null;
  const tide = tideStatement(input);
  // The tide sentence is required; a fair push without it is not sent.
  if (!tide) return null;
  const reasons = provedReasons(input);
  const reason = choice.reason ? reasons.get(choice.reason) : undefined;
  if (choice.reason && !reason) return null;
  if (choice.shape !== "s-verdict" && !reason) return null;
  if (!FAIR_VERDICTS[choice.verdict] || !eligibleVerdicts(input).includes(choice.verdict)) return null;
  if (choice.close !== null && !eligibleCloses(input, choice.verdict, choice.reason).includes(choice.close)) return null;
  const close = choice.close === null ? null : closeText(choice.close, input);
  if (choice.close !== null && !close) return null;

  const render = (shape: FairShapeId, keep: Keep): { body: string; parts: string[] } => {
    const kept = keep.reason ? reason : undefined;
    const sentences: string[] = [];
    const parts: string[] = [shape];
    const sizeWithWind = kept?.replacesWind ? conditions.size : `${conditions.size}, ${conditions.wind}`;
    if (shape === "s-verdict") {
      if (keep.verdict) {
        sentences.push(FAIR_VERDICTS[choice.verdict]);
        parts.push(choice.verdict);
      }
      sentences.push(kept ? `${conditions.size}, ${kept.replacesWind ? kept.clause : `${conditions.wind}, ${kept.clause}`}.` : `${conditions.size}, ${conditions.wind}.`);
    } else if (shape === "s-reason" && kept) {
      sentences.push(kept.sentence, `Still ${lowerFirst(sizeWithWind)}.`);
    } else if (kept) {
      sentences.push(`${sizeWithWind}.`, kept.sentence);
    }
    if (kept && choice.reason) parts.push(choice.reason);
    sentences.push(keep.tideTime ? tide : tideWithoutTime(tide));
    if (keep.close && close && choice.close) {
      sentences.push(close);
      parts.push(choice.close);
    }
    if (keep.hazard && input.hazardSentence) sentences.push(input.hazardSentence);
    return { body: sentences.join(" "), parts };
  };

  const hasMarker = (keep: Keep, shape: FairShapeId): boolean =>
    (shape === "s-verdict" && keep.verdict) || (keep.reason && reason !== undefined)
    || (keep.close && choice.close !== null && FAIR_PLAIN_CLOSES[choice.close] !== undefined);

  const fit = (shape: FairShapeId): { body: string; parts: string[] } | null => {
    const keep: Keep = { close: choice.close !== null, reason: true, verdict: true, tideTime: true, hazard: true };
    // Close, then reason, then verdict (a fair word must stay; a fallback title keeps the verdict), then the tide's time, then the hazard.
    const order: Array<keyof Keep> = ["close", "reason", "verdict", "tideTime", "hazard"];
    for (const step of [null, ...order]) {
      if (step) {
        // The other shapes have no sentence without their reason: past the close they give way to verdict-first.
        if (shape !== "s-verdict" && step !== "close") return null;
        if (step === "verdict" && input.titleId === "fallback") continue;
        if (!keep[step]) continue;
        keep[step] = false;
        if (!hasMarker(keep, shape)) {
          keep[step] = true;
          continue;
        }
      }
      const rendered = render(shape, keep);
      if (rendered.body.length <= DAILY_CALL_BODY_MAX_CHARS) return rendered;
    }
    return null;
  };

  // A reason-first or size-first body that cannot fit falls back to the verdict-first shape.
  const written = fit(choice.shape) ?? (choice.shape === "s-verdict" ? null : fit("s-verdict"));
  return written ? { ...written, tideMissing: false } : null;
}

/** The fair body for this input, or null when it cannot be written; the runner then sends nothing. */
export function writeDailyCallFairBody(input: DailyCallFairBodyInput): DailyCallFairBody | null {
  const choice = chooseFairParts(input);
  return choice ? composeFairBody(input, choice) : null;
}
