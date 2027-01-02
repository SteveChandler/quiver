import { zonedFormatter } from "@/lib/utils/zoned-formatter";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type { RegionBeachRating, RegionSwellConfidence, RegionSwellEvent } from "@/types/region-swell-events";
import { SKILL_WAVE_RANGES, type SkillLevel } from "@/lib/domains/user-preferences";
import { CLOSEOUT_SIZE_EFFECT_CODE } from "@/lib/domains/scoring/closeout-size";
import { STRONG_WIND_EFFECT_CODE } from "@/lib/domains/scoring/strong-wind";
import { TIDE_OUTSIDE_BAND_EFFECT_CODE } from "@/lib/domains/scoring/tide-swing";
import { formatWindowLabel } from "@/lib/notifications/copy/daily-call-copy";
import {
  nativeScoreInputsFromForecast,
} from "@/lib/scoring/native-condition-score";
import { getLocalDateStr, getLocalHour } from "@/lib/services/discovery/window-selector/time-slot-utils";
import { rateForecastHourDetails } from "@/lib/services/discovery/window-selector/hour-rating";
import type { WindowConditionScoreDetails } from "@/lib/services/discovery/window-selector/window-scorer";
import { formatCompactWaveHeight } from "@/lib/surf-summary-display";
import { scoreLabel } from "@/lib/utils/score-color-utils";

import { swellPartitionFaceHeightFt } from "./detector";
import { SWELL_EVENT_THRESHOLDS, exposureDirectionOf, exposureFactor, exposureLabel, swellWindowForBeach } from "./exposure";
import type { InternalRegionEvent, RatingRow, RegionBeach, RegionBuild } from "./regional";

type Exposure = RegionBeachRating["exposure"];
type ScoreInputs = ReturnType<typeof nativeScoreInputsFromForecast>;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// Without an arrival or fade, rate from 12 h before the peak to 24 h after it.
const WINDOW_BEFORE_PEAK_MS = 12 * HOUR_MS;
const WINDOW_AFTER_PEAK_MS = 24 * HOUR_MS;
// Without a fade, an event stays current until 12 h after its peak, as in isSwellEventCurrent.
const CURRENT_AFTER_PEAK_MS = 12 * HOUR_MS;
const MAX_WORKING = 5;
const MAX_NOT_WORKING = 3;
export const CLOSING_OUT_FACE_FT = 8;
// Early looks have no rating: an open beach is "likely" to work.
const LIKELY = "LIKELY";
const EARLY_LOOK = "EARLY LOOK";
/** Working labels, best first. EPIC only appears if the label is ever switched on. */
const WORKING_RANK: Readonly<Record<string, number>> = { EPIC: 0, GOOD: 1, FAIR: 2, [LIKELY]: 3 };
// Each component's ceiling in the condition score, so components compare as shares, not raw points.
const COMPONENT_MAX = { waveFit: 45, period: 20, wind: 25, tide: 10 } as const;

/** A not-working reason: the wind is the rating's weakest component. */
export const BLOWN_OUT = "blown out";
const TOO_BIG = "too big for most";
const SHELTERED = "small, sheltered";
const CLOSING_OUT = "closing out";
const WRONG_TIDE = "wrong tide";
const EXPOSURE_UNKNOWN = "exposure unknown";
const REASON_ORDER = [BLOWN_OUT, TOO_BIG, SHELTERED, CLOSING_OUT, WRONG_TIDE, EXPOSURE_UNKNOWN];

interface ScoredHour {
  row: RatingRow;
  localDate: string;
  inputs: ScoreInputs;
  breakdown: Pick<WindowConditionScoreDetails, "score" | "components" | "appliedEffects">;
  label: string;
}

/** A beach's rating plus what orders it: the score, or the exposure factor for an early look. */
interface RankedRating extends RegionBeachRating {
  rank: number;
}

export type RegionRatingsByEvent = ReadonlyMap<string, ReadonlyMap<string, RegionBeachRating>>;

type EventTimes = Pick<InternalRegionEvent, "arrivalAt" | "peakAt" | "fadeAt">;

const weekdayFormatter = zonedFormatter("en-US", { weekday: "short" });

/** The span a beach is rated over: arrival (or peak − 12 h) up to, not including, the fade (or peak + 24 h). */
export function ratingWindow(event: EventTimes): { startMs: number; endMs: number } {
  const peakMs = Date.parse(event.peakAt);
  return {
    startMs: event.arrivalAt ? Date.parse(event.arrivalAt) : peakMs - WINDOW_BEFORE_PEAK_MS,
    endMs: event.fadeAt ? Date.parse(event.fadeAt) : peakMs + WINDOW_AFTER_PEAK_MS,
  };
}

/** Still in the water: before its fade, or without one, within 12 h of its peak. */
export function isEventCurrent(event: EventTimes, now: Date): boolean {
  const endMs = event.fadeAt ? Date.parse(event.fadeAt) : Date.parse(event.peakAt) + CURRENT_AFTER_PEAK_MS;
  return now.getTime() < endMs;
}

/** Lead days from the region's local today to the peak date: 0-4, 5-9, 10-14. */
export function confidenceFor(leadDays: number): RegionSwellConfidence {
  if (leadDays <= 4) return "on_the_way";
  if (leadDays <= 9) return "likely";
  return "early_look";
}

export function isWorking(label: string): boolean {
  return WORKING_RANK[label] !== undefined;
}

function exposureOf(beach: RegionBeach, directionDeg: number | null): { label: Exposure; factor: number } {
  const factor = directionDeg === null ? null : exposureFactor(directionDeg, swellWindowForBeach(beach));
  return factor === null ? { label: null, factor: 0 } : { label: exposureLabel(factor), factor };
}

/** "3-4 ft", the face the app shows for that hour. */
function faceText(waveHeight: RatingRow["wave_height"]): string | null {
  return formatCompactWaveHeight(waveHeight)?.replace(/\s*ft$/i, " ft") ?? null;
}

/**
 * Why a rated beach isn't working: the wind, close-out or tide limit that lowered it, else its weakest
 * score component and its exposure, in this order: wind, size over the skill's range, unknown exposure, sheltered, big on an open beach.
 * Null when none fits.
 */
function notWorkingReason(hour: ScoredHour, exposure: Exposure, skill: SkillLevel): string | null {
  const { components, appliedEffects } = hour.breakdown;
  // A limit that lowered the rating is the reason, whatever the components say.
  if (appliedEffects.includes(STRONG_WIND_EFFECT_CODE)) return BLOWN_OUT;
  if (appliedEffects.includes(CLOSEOUT_SIZE_EFFECT_CODE)) return CLOSING_OUT;
  if (appliedEffects.includes(TIDE_OUTSIDE_BAND_EFFECT_CODE)) return WRONG_TIDE;
  const windKnown = hour.inputs.windSpeedMph !== null;
  const sizeShare = components.waveFit / COMPONENT_MAX.waveFit;
  const windShare = components.wind / COMPONENT_MAX.wind;
  // Unknown wind is reported at half marks; it says nothing about the wind, so it can't be weakest.
  const weakest = Math.min(
    sizeShare,
    components.period / COMPONENT_MAX.period,
    components.tide / COMPONENT_MAX.tide,
    windKnown ? windShare : Infinity,
  );
  const faceFt = hour.inputs.waveHeightFt;
  if (windKnown && windShare === weakest) return BLOWN_OUT;
  if (sizeShare === weakest && faceFt > SKILL_WAVE_RANGES[skill].ideal.max) return TOO_BIG;
  if (exposure === null) return EXPOSURE_UNKNOWN;
  if (exposure === "shadowed") return SHELTERED;
  if (exposure === "open" && faceFt >= CLOSING_OUT_FACE_FT) return CLOSING_OUT;
  return null;
}

/**
 * Where the last row of a run stops counting: at the next row that day, else one row spacing later
 * (rows are hourly or 3-hourly) but never past the end of daylight.
 */
function runEndMs(hours: readonly ScoredHour[], last: number, timezone: string): number {
  const next = hours[last + 1];
  if (next && next.localDate === hours[last].localDate) return Date.parse(next.row.forecast_at);
  const lastMs = Date.parse(hours[last].row.forecast_at);
  const previous = hours[last - 1];
  const spacingMs = previous && previous.localDate === hours[last].localDate
    ? lastMs - Date.parse(previous.row.forecast_at)
    : HOUR_MS;
  const hour = getLocalHour(new Date(lastMs), timezone) ?? SWELL_EVENT_THRESHOLDS.daylightEndHour - 1;
  return lastMs + Math.max(HOUR_MS, Math.min(spacingMs, (SWELL_EVENT_THRESHOLDS.daylightEndHour - hour) * HOUR_MS));
}

interface RatingWindow {
  /** "Mon 9 AM–3 PM" */
  label: string;
  startAt: string;
  endAt: string;
}

/** "Mon 9 AM–3 PM": the longest run of rows at `label` within one day (the earliest on a tie), with its bounds. */
function windowFor(hours: readonly ScoredHour[], label: string, timezone: string): RatingWindow | null {
  let run: { first: number; last: number } | null = null;
  for (let index = 0; index < hours.length; index += 1) {
    if (hours[index].label !== label) continue;
    let last = index;
    while (
      last + 1 < hours.length
      && hours[last + 1].label === label
      && hours[last + 1].localDate === hours[index].localDate
    ) last += 1;
    if (!run || last - index > run.last - run.first) run = { first: index, last };
    index = last;
  }
  if (!run) return null;
  const startAt = new Date(hours[run.first].row.forecast_at).toISOString();
  const endAt = new Date(runEndMs(hours, run.last, timezone)).toISOString();
  const weekday = weekdayFormatter(timezone).format(new Date(startAt));
  return { label: `${weekday} ${formatWindowLabel(startAt, endAt, timezone, { forBody: true })}`, startAt, endAt };
}

/**
 * The best daylight hour in the event's window, scored for this skill. Null without rows there, or
 * when the best hour has no usable height: every component reads 0 then, which would say "blown out".
 */
function rateBeach(
  beach: RegionBeach,
  rows: readonly RatingRow[],
  event: InternalRegionEvent,
  skill: SkillLevel,
  timezone: string,
): RankedRating | null {
  if (rows.length === 0) return null;
  const hours: ScoredHour[] = [...rows]
    .sort((left, right) => Date.parse(left.forecast_at) - Date.parse(right.forecast_at))
    .map((row) => {
      const ratingBeach = beach.ratingBeach ?? beach;
      const inputs = nativeScoreInputsFromForecast(row as EnhancedForecastEntity, null, ratingBeach);
      const breakdown = rateForecastHourDetails(row as EnhancedForecastEntity, ratingBeach, skill);
      const localDate = getLocalDateStr(new Date(row.forecast_at), timezone);
      return { row, localDate, inputs, breakdown, label: scoreLabel(breakdown.score) };
    });
  const best = hours.reduce((max, hour) => (hour.breakdown.score > max.breakdown.score ? hour : max));
  if (best.inputs.waveHeightFt <= 0) return null;
  const exposure = exposureOf(beach, exposureDirectionOf(event, beach.id)).label;
  const working = isWorking(best.label);
  const window = windowFor(hours, best.label, timezone);
  return {
    beachId: beach.id,
    beachName: beach.name,
    label: best.label,
    window: window?.label ?? null,
    windowStartAt: window?.startAt ?? null,
    windowEndAt: window?.endAt ?? null,
    faceFt: faceText(best.row.wave_height),
    // A working beach's own line still says when its exposure is unknown; its `working` row won't.
    reason: working ? (exposure === null ? EXPOSURE_UNKNOWN : null) : notWorkingReason(best, exposure, skill),
    exposure,
    rank: best.breakdown.score,
  };
}

/**
 * The offshore swell through the beach's terrain and model-swell factor, as the detector projects a
 * partition, so it reads on the same ruler as the stored forecast the swell will reach. A beach without
 * terrain only gets one when its swell window is open to the swell; otherwise its shelter is unknown.
 */
function earlyLookFace(beach: RegionBeach, event: InternalRegionEvent, exposure: Exposure): string | null {
  const heightFt = event.offshoreHeightFt ?? null;
  // A storm's early-look height is mostly short-period local sea, which the swell projection overstates.
  if (event.kind === "storm" || !beach.terrain || heightFt === null || event.periodS === null || event.directionDeg === null) return null;
  if (!beach.terrain.terrain_enabled && exposure !== "open") return null;
  const faceFt = swellPartitionFaceHeightFt(
    [{ heightFt, periodS: event.periodS, directionDeg: event.directionDeg }],
    beach.terrain,
  );
  return faceFt === null || faceFt <= 0 ? null : faceText(`${faceFt.toFixed(1)} ft`);
}

/**
 * No forecast rows reach an early look, so exposure sets the label: open beaches are likely to work.
 * The face is only an estimate from the offshore swell.
 */
function earlyLookRating(beach: RegionBeach, event: InternalRegionEvent): RankedRating {
  const exposure = exposureOf(beach, exposureDirectionOf(event, beach.id));
  return {
    beachId: beach.id,
    beachName: beach.name,
    label: exposure.label === "open" ? LIKELY : EARLY_LOOK,
    window: null,
    windowStartAt: null,
    windowEndAt: null,
    faceFt: null,
    estimatedFaceFt: earlyLookFace(beach, event, exposure.label),
    reason: exposure.label === null ? EXPOSURE_UNKNOWN : exposure.label === "shadowed" ? SHELTERED : null,
    exposure: exposure.label,
    rank: exposure.factor,
  };
}

function publicRating({ rank: _rank, ...rating }: RankedRating): RegionBeachRating {
  return rating;
}

function byRank(left: RankedRating, right: RankedRating): number {
  return right.rank - left.rank || left.beachName.localeCompare(right.beachName);
}

/** One row per reason first, so three beaches don't all say "blown out", then the rest by score. */
function notWorkingList(ratings: readonly RegionBeachRating[]): RegionBeachRating[] {
  const candidates = ratings.filter((rating) => !isWorking(rating.label) && rating.reason !== null);
  const picked = REASON_ORDER.flatMap((reason) => candidates.find((rating) => rating.reason === reason) ?? []);
  return [...picked, ...candidates.filter((rating) => !picked.includes(rating))].slice(0, MAX_NOT_WORKING);
}

/** Whole days from one local date to another, negative when `to` is earlier. */
export function localDayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/**
 * Rows in the event's window whose hour hasn't passed: an event still in the water is rated on what
 * is left of it, never on a window already over.
 */
function rowsInWindow(rows: readonly RatingRow[], event: EventTimes, now: Date): RatingRow[] {
  const { startMs, endMs } = ratingWindow(event);
  const nowMs = now.getTime();
  return rows.filter((row) => {
    const atMs = Date.parse(row.forecast_at);
    return atMs >= startMs && atMs < endMs && atMs + HOUR_MS > nowMs;
  });
}

/**
 * The card's drop rule for a forecast event past its peak, without a user: some region beach still has an
 * hour of it left to rate. A beach rates an event only on an hour in its window with a wave in it, whatever
 * the skill, and the card drops a past-peak event that no beach rates.
 */
export function hasHoursLeftToRate(build: RegionBuild, event: EventTimes, now: Date): boolean {
  if (Date.parse(event.peakAt) >= now.getTime()) return true;
  return build.beaches.some((beach) => rowsInWindow(build.rowsByBeach[beach.id] ?? [], event, now)
    .some((row) => nativeScoreInputsFromForecast(row as EnhancedForecastEntity).waveHeightFt > 0));
}

/** Requested region beaches, ordered by score (exposure for early looks), then name. */
export function rateEventBeaches(
  build: RegionBuild,
  event: InternalRegionEvent,
  beachIds: readonly string[],
  skill: SkillLevel,
  now: Date,
): Map<string, RegionBeachRating> {
  const requested = new Set(beachIds);
  const ratings = build.beaches.flatMap((beach) => {
    if (!requested.has(beach.id)) return [];
    const rating = event.source === "wam"
      ? earlyLookRating(beach, event)
      : rateBeach(beach, rowsInWindow(build.rowsByBeach[beach.id] ?? [], event, now), event, skill, build.timezone);
    return rating ? [rating] : [];
  });
  return new Map(ratings.sort(byRank).map((rating) => [rating.beachId, publicRating(rating)]));
}

/**
 * Rates every region beach for every event with this user's skill. Re-checked at serve time, since
 * the build is cached: an event drops out once it fades, and one still in the water past its peak
 * day counts 0 lead days.
 */
export function rateRegionEventsWithRatings(
  built: RegionBuild,
  input: { beachId: string; skill: SkillLevel; now: Date },
): { events: RegionSwellEvent[]; ratingsByEvent: RegionRatingsByEvent } {
  const today = getLocalDateStr(input.now, built.timezone);
  const beachRatings = new Map<string, ReadonlyMap<string, RegionBeachRating>>();
  const events = built.events.flatMap((event): RegionSwellEvent[] => {
    if (!isEventCurrent(event, input.now)) return [];
    const leadDays = Math.max(0, localDayDiff(today, event.peakLocalDate));
    const byBeach = rateEventBeaches(built, event, built.beaches.map((beach) => beach.id), input.skill, input.now);
    const ratings = [...byBeach.values()];
    const here = ratings.find((rating) => rating.beachId === input.beachId);
    const working = ratings
      .filter((rating) => isWorking(rating.label))
      .sort((left, right) => WORKING_RANK[left.label] - WORKING_RANK[right.label])
      .slice(0, MAX_WORKING);
    const notWorking = event.source === "wam" ? [] : notWorkingList(ratings);
    if (event.source === "forecast" && Date.parse(event.peakAt) < input.now.getTime() && !here && working.length === 0 && notWorking.length === 0) {
      return [];
    }
    beachRatings.set(event.key, byBeach);
    return [{
      key: event.key,
      kind: event.kind,
      source: event.source,
      confidence: confidenceFor(leadDays),
      leadDays,
      directionLabel: event.directionLabel,
      periodS: event.periodS,
      arrivalAt: event.arrivalAt,
      peakAt: event.peakAt,
      fadeAt: event.fadeAt,
      peakLocalDate: event.peakLocalDate,
      offshoreFt: event.offshoreFt,
      history: event.history,
      here: here ?? null,
      working: working.map((rating) => ({ ...rating, reason: null })),
      notWorking,
    }];
  });
  return { events, ratingsByEvent: beachRatings };
}

/** Public card events; route callers that also build a watch can retain the returned ratings explicitly. */
export function rateRegionEvents(
  built: RegionBuild,
  input: { beachId: string; skill: SkillLevel; now: Date },
): RegionSwellEvent[] {
  return rateRegionEventsWithRatings(built, input).events;
}
