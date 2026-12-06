import { parseSwellDirectionToDegrees, parseWaveHeightRangeFt } from "@/lib/alerts/forecast-parsers";
import { exposureDirectionOf, exposureFactor, exposureLabel, swellWindowForBeach } from "@/lib/alerts/swell-events/exposure";
import type { InternalRegionEvent, RatingRow, RegionBuild } from "@/lib/alerts/swell-events/regional";
import { CLOSING_OUT_FACE_FT, ratingWindow } from "@/lib/alerts/swell-events/regional-rating";
import { angleDifference } from "@/lib/domains/shared/angle-utils";
import { bandIdsInRange, sizeWordBandsForSpan, type WaveHeightBandId } from "@/lib/formatters/wave-height-bands";
import { resolveWindOrientation, type WindOrientationSource } from "@/lib/domains/shared/wind-orientation";
import { median } from "@/lib/utils/median";
import { parseWindSpeedOrNull } from "@/lib/utils/number-parsing";
import { getLocalDateStr, getLocalHour } from "./window-selector/time-slot-utils";
import type { RegionalSwellEvent } from "./week-scout-story-candidates";

export type SizeWord = "ankle" | "knee" | "waist" | "chest" | "shoulder" | "head" | "overhead" | "double overhead";
export interface FaceRange { min: number; max: number }
export interface WindHour { hour: number; relation: "offshore" | "onshore" | "cross" | null; mph: number | null }
export interface BreakerFacts { character: "pitching" | "crumbly" | null; feel: "punchy" | "soft" | null; closingOut: boolean }
export interface CandidateFacts {
  faceFt: FaceRange | null;
  sizes: SizeWord[];
  standoutFt?: FaceRange;
  standoutSizes?: SizeWord[];
  windHours?: WindHour[];
  breaker: BreakerFacts | null;
}

/** The story's word for each native band (`lib/formatters/wave-height-bands.ts`); flat has none. */
const SIZE_WORD: Record<Exclude<WaveHeightBandId, "flat">, SizeWord> = {
  ankle: "ankle", knee: "knee", waist: "waist", chest: "chest", shoulder: "shoulder", head: "head",
  overhead: "overhead", double_overhead: "double overhead",
};
export const LIGHT_WIND_MPH = 8;

function parsedRanges(waveHeights: ReadonlyArray<string | null>): FaceRange[] {
  return waveHeights.flatMap((height) => parseWaveHeightRangeFt(height) ?? []);
}

export function faceRangeFt(waveHeights: ReadonlyArray<string | null>): FaceRange | null {
  const ranges = parsedRanges(waveHeights);
  if (ranges.length === 0) return null;
  return { min: Math.round(Math.min(...ranges.map((range) => range.min))), max: Math.round(Math.max(...ranges.map((range) => range.max))) };
}

/**
 * The unrounded span the size words read. One range (one beach and window) is kept as it is, so the
 * push's flat rule holds; across several rows or beaches the low end is the lowest non-zero height,
 * so one flat row does not start the span at 0.
 */
export function sizeSpanFt(ranges: ReadonlyArray<FaceRange>): FaceRange | null {
  if (ranges.length === 0) return null;
  if (ranges.length === 1) return ranges[0];
  const max = Math.max(...ranges.map((range) => range.max));
  const positive = ranges.flatMap((range) => [range.min, range.max]).filter((ft) => ft > 0);
  return { min: positive.length ? Math.min(...positive) : 0, max };
}

/**
 * Every band word from the span's low band to its high band, read with the push's band functions
 * from the range the app shows for the span, so the story and the push name one band for one range.
 * Pass the unrounded span: 3.6–4.4 ft shows 3–5 ft, chest to shoulder.
 */
export function sizeWordsFor(range: FaceRange | null): SizeWord[] {
  if (!range) return [];
  const bands = sizeWordBandsForSpan(range.min, range.max);
  return bands ? bandIdsInRange(bands).flatMap((id) => id === "flat" ? [] : [SIZE_WORD[id]]) : [];
}

/** The size words for rows' wave heights, from their unrounded span. */
export function sizeWordsForHeights(waveHeights: ReadonlyArray<string | null>): SizeWord[] {
  return sizeWordsFor(sizeSpanFt(parsedRanges(waveHeights)));
}

export function breakerCharacter(kind: "swell" | "storm", periodS: number | null): BreakerFacts["character"] {
  if (kind === "storm") return "crumbly";
  if (periodS === null || !Number.isFinite(periodS)) return null;
  return periodS >= 13 ? "pitching" : periodS < 10 ? "crumbly" : null;
}

export function beachFeel(character: BreakerFacts["character"], punchiness: number | null): BreakerFacts["feel"] {
  if (character === null || punchiness === null || !Number.isFinite(punchiness)) return null;
  if (character === "pitching" && punchiness >= 0.2) return "punchy";
  return character === "crumbly" || punchiness <= -0.2 ? "soft" : null;
}

export function windHoursFor(
  rows: ReadonlyArray<{ forecast_at: string; wind_direction: string | null; wind_speed: string | null }>,
  beach: WindOrientationSource,
  timezone: string,
): WindHour[] {
  const { offshoreDeg, toleranceDeg } = resolveWindOrientation(beach);
  return [...rows].sort((left, right) => Date.parse(left.forecast_at) - Date.parse(right.forecast_at)).flatMap((row) => {
    const hour = getLocalHour(new Date(row.forecast_at), timezone);
    if (hour === null) return [];
    const direction = parseSwellDirectionToDegrees(row.wind_direction);
    const relation = direction === null || offshoreDeg === null ? null
      : angleDifference(direction, offshoreDeg) <= toleranceDeg ? "offshore"
        : angleDifference(direction, offshoreDeg + 180) <= toleranceDeg ? "onshore" : "cross";
    return [{ hour, relation, mph: parseWindSpeedOrNull(row.wind_speed) }];
  });
}

const rowsByBuild = new WeakMap<RegionBuild["rowsByBeach"], Map<string, Map<string, RatingRow[]>>>();

/** Daylight rows indexed once per beach and local date for this region build. */
export function beachRowsByLocalDate(build: RegionBuild, beachId: string): ReadonlyMap<string, readonly RatingRow[]> {
  let byBeach = rowsByBuild.get(build.rowsByBeach);
  if (!byBeach) {
    byBeach = new Map();
    rowsByBuild.set(build.rowsByBeach, byBeach);
  }
  const cached = byBeach.get(beachId);
  if (cached) return cached;
  const days = new Map<string, RatingRow[]>();
  for (const row of build.rowsByBeach[beachId] ?? []) {
    const at = new Date(row.forecast_at);
    if (!Number.isFinite(at.getTime())) continue;
    const date = getLocalDateStr(at, build.timezone);
    const rows = days.get(date);
    if (rows) rows.push(row);
    else days.set(date, [row]);
  }
  byBeach.set(beachId, days);
  return days;
}

function beachDayRows(build: RegionBuild, event: RegionalSwellEvent, beachId: string, localDate: string): RatingRow[] {
  const { startMs, endMs } = ratingWindow(event);
  return [...(beachRowsByLocalDate(build, beachId).get(localDate) ?? [])]
    .filter((row) => Date.parse(row.forecast_at) >= startMs && Date.parse(row.forecast_at) < endMs);
}

function exposure(build: RegionBuild, event: RegionalSwellEvent, beachId: string): "open" | "partial" | "shadowed" | null {
  const beach = build.beaches.find((item) => item.id === beachId);
  const factor = beach ? exposureFactor(event.memberDirections?.[beachId] ?? event.exposureDirectionDeg ?? event.directionDeg, swellWindowForBeach(beach)) : null;
  return factor === null ? null : exposureLabel(factor);
}

// A swell keeps the day's total only with a clear lead: two swells within this ratio would trade the
// lead on every forecast refresh, and each would keep flipping between the total and its own share.
const CLEAR_LEAD_RATIO = 1.25;

/** A swell's typical face at the beaches that size it: the median per-swell face at its open and partly sheltered members. */
function ownFaceFt(build: RegionBuild, event: InternalRegionEvent): number | null {
  const faces = Object.entries(event.memberFaceFt ?? {}).flatMap(([beachId, faceFt]) => {
    const beach = build.beaches.find((item) => item.id === beachId);
    const directionDeg = exposureDirectionOf(event, beachId);
    const factor = beach && directionDeg !== null ? exposureFactor(directionDeg, swellWindowForBeach(beach)) : null;
    const reached = factor === null ? null : exposureLabel(factor);
    return reached === "open" || reached === "partial" ? [faceFt] : [];
  });
  return faces.length ? median(faces) : null;
}

/**
 * The faces a swell gets for its own size: null when it leads its day, which keeps the total surf, as
 * it is what surfers see that day. It leads with a clear lead over every rival peaking that day; a
 * swell that is outranked, or that only ties, gets the detector's faces from it alone, so a small
 * south swell under a big NW one no longer takes the day's size. A storm never outranks a groundswell:
 * its 5–6 s partitions read big faces, and on Nov 14, 2026 a W 10 s storm would have cut LA's biggest
 * NW groundswell of the season to chest-high.
 */
function ownFacesUnlessLeader(build: RegionBuild, event: RegionalSwellEvent): Record<string, number> | null {
  const internal = build.events.find((item) => item.key === event.regionalKey);
  const own = internal?.memberFaceFt;
  if (!internal || !own || Object.keys(own).length === 0) return null;
  const mine = ownFaceFt(build, internal) ?? 0;
  const rivals = build.events.filter((other) => other !== internal && other.source === "forecast"
    && other.peakLocalDate === internal.peakLocalDate && (other.kind === internal.kind || other.kind === "swell"));
  const leads = rivals.every((other) => {
    const theirs = ownFaceFt(build, other);
    return theirs === null || mine >= CLEAR_LEAD_RATIO * theirs;
  });
  return leads ? null : own;
}

export function eventFactsFromBuild(build: RegionBuild, event: RegionalSwellEvent): CandidateFacts | null {
  const peakDate = getLocalDateStr(new Date(event.peakAt), build.timezone);
  const own = ownFacesUnlessLeader(build, event);
  const peaks = build.beaches.flatMap((beach) => {
    const reached = exposure(build, event, beach.id);
    if (reached !== "open" && reached !== "partial") return [];
    const ownFace = own ? own[beach.id] : undefined;
    if (own && ownFace === undefined) return [];
    const ranges = beachDayRows(build, event, beach.id, peakDate)
      .flatMap((row) => parseWaveHeightRangeFt(row.wave_height) ?? []);
    if (!ranges.length) return [];
    const peak = ranges.reduce((best, range) => range.max > best.max ? range : best);
    if (ownFace === undefined || peak.max <= 0) return [peak];
    // The total's range, scaled to this swell's share of it at this beach; never above the total.
    const share = Math.min(1, ownFace / peak.max);
    return [{ min: peak.min * share, max: peak.max * share }];
  });
  if (peaks.length < 3) return null;
  const faceFt = { min: Math.round(median(peaks.map((peak) => peak.min))), max: Math.round(median(peaks.map((peak) => peak.max))) };
  const standouts = [...peaks].sort((a, b) => b.max - a.max).slice(0, 2);
  const standoutFt = { min: Math.round(Math.min(...standouts.map((peak) => peak.min))), max: Math.round(Math.max(...standouts.map((peak) => peak.max))) };
  // Size words read the unrounded medians; a flat beach's 0 ft minimum does not pull the low end down.
  const positiveMins = peaks.map((peak) => peak.min).filter((ft) => ft > 0);
  const spanMax = median(peaks.map((peak) => peak.max));
  const span = { min: Math.min(positiveMins.length ? median(positiveMins) : 0, spanMax), max: spanMax };
  return { faceFt, sizes: sizeWordsFor(span),
    ...(standoutFt.max > faceFt.max ? { standoutFt, standoutSizes: sizeWordsFor(sizeSpanFt(standouts)) } : {}),
    breaker: { character: breakerCharacter(event.kind, event.periodS), feel: null,
      closingOut: Math.max(faceFt.max, standoutFt.max) >= CLOSING_OUT_FACE_FT } };
}

export function beachDayFactsFromBuild(build: RegionBuild, event: RegionalSwellEvent, beachId: string, localDate: string): CandidateFacts | null {
  const beach = build.beaches.find((item) => item.id === beachId);
  if (!beach) return null;
  const rows = beachDayRows(build, event, beachId, localDate);
  if (rows.length === 0) return null;
  const faceFt = faceRangeFt(rows.map((row) => row.wave_height));
  const character = breakerCharacter(event.kind, event.periodS);
  return { faceFt, sizes: faceFt ? sizeWordsForHeights(rows.map((row) => row.wave_height)) : [], windHours: windHoursFor(rows, beach, build.timezone),
    breaker: { character, feel: beachFeel(character, beach.punchiness),
      closingOut: exposure(build, event, beachId) === "open" && faceFt !== null && faceFt.max >= CLOSING_OUT_FACE_FT } };
}
