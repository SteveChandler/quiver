/**
 * Body-relative height bands, ported from quiver-native `src/lib/wave-height-bands.ts`
 * (WAVE_HEIGHT_BANDS, bandForFt, bandForSpanTop, forecastBandRange, bandRangeLabel), so a
 * web sentence names the same band the app shows for the same range. Keep the two in step.
 */

import { bracketFaceHeightFeet } from "@/lib/formatters/surf-data";

export type WaveHeightBandId =
  | "flat"
  | "ankle"
  | "knee"
  | "waist"
  | "chest"
  | "shoulder"
  | "head"
  | "overhead"
  | "double_overhead";

interface WaveHeightBand {
  id: WaveHeightBandId;
  label: string;
  phrase: string;
  minFt: number;
  maxFt: number;
}

/** Face-height feet for each band, in size order (native's table, unchanged). */
const WAVE_HEIGHT_BANDS: readonly WaveHeightBand[] = [
  { id: "flat", label: "Flat", phrase: "flat", minFt: 0, maxFt: 0 },
  { id: "ankle", label: "Ankle", phrase: "ankle", minFt: 0.5, maxFt: 1 },
  { id: "knee", label: "Knee", phrase: "knee", minFt: 1, maxFt: 2 },
  { id: "waist", label: "Waist", phrase: "waist", minFt: 2, maxFt: 3 },
  { id: "chest", label: "Chest", phrase: "chest", minFt: 3, maxFt: 4 },
  { id: "shoulder", label: "Shoulder", phrase: "shoulder", minFt: 4, maxFt: 5 },
  { id: "head", label: "Head", phrase: "head", minFt: 5, maxFt: 6 },
  { id: "overhead", label: "Overhead", phrase: "overhead", minFt: 6, maxFt: 8 },
  { id: "double_overhead", label: "2× overhead", phrase: "2× overhead", minFt: 10, maxFt: 12 },
];

export interface WaveHeightBandRange {
  low: WaveHeightBandId;
  high: WaveHeightBandId;
}

function bandIndex(id: WaveHeightBandId): number {
  return WAVE_HEIGHT_BANDS.findIndex((band) => band.id === id);
}

/** "Shoulder to head", "Chest". */
export function bandRangeLabel(range: WaveHeightBandRange): string {
  const low = WAVE_HEIGHT_BANDS[bandIndex(range.low)];
  if (range.low === range.high) return low.label;
  const high = WAVE_HEIGHT_BANDS[bandIndex(range.high)];
  return `${low.label} to ${high.phrase}`;
}

function distanceToBand(band: WaveHeightBand, ft: number): number {
  if (ft < band.minFt) return band.minFt - ft;
  if (ft > band.maxFt) return ft - band.maxFt;
  return 0;
}

function nearestBand(ft: number, preferHigher: boolean): WaveHeightBandId | null {
  if (!Number.isFinite(ft) || ft < 0) return null;
  let best: WaveHeightBand | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const band of WAVE_HEIGHT_BANDS) {
    const distance = distanceToBand(band, ft);
    if (preferHigher ? distance <= bestDistance : distance < bestDistance) {
      best = band;
      bestDistance = distance;
    }
  }
  return best?.id ?? null;
}

/** On a shared edge the higher band wins: "4–5 ft" starts at shoulder. */
function bandForFt(ft: number | null | undefined): WaveHeightBandId | null {
  if (ft == null) return null;
  return nearestBand(ft, true);
}

/** The top of a span: on a shared edge the lower band wins ("4–5 ft" ends at shoulder). */
function bandForSpanTop(ft: number): WaveHeightBandId | null {
  return nearestBand(ft, false);
}

/** The bands a range text ("4–6 ft") covers; without numbers, the height's own band. */
export function forecastBandRange(
  hint: string | null | undefined,
  forecastFt: number | null | undefined,
): WaveHeightBandRange | null {
  const numbers = hint?.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (numbers.length > 0) {
    const minFt = numbers[0];
    const maxFt = numbers[1] ?? numbers[0];
    const low = bandForFt(minFt);
    const high = maxFt > minFt ? bandForSpanTop(maxFt) : low;
    if (low && high) {
      return bandIndex(high) < bandIndex(low) ? { low, high: low } : { low, high };
    }
  }
  const band = bandForFt(forecastFt);
  return band ? { low: band, high: band } : null;
}

/**
 * The bands a size word names for a range text: null when it is flat, and a range that starts flat
 * names its top band alone ("0–1 ft" is ankle). The push body and the Home story both read this.
 */
export function sizeWordBands(range: string, heightFt: number): WaveHeightBandRange | null {
  const bands = forecastBandRange(range, heightFt);
  if (!bands || bands.high === "flat") return null;
  return bands.low === "flat" ? { low: bands.high, high: bands.high } : bands;
}

/**
 * The bands for a face span, read from the range the app shows for it (`bracketFaceHeightFeet`:
 * 3.6–4.4 ft shows 3–5 ft; one height, 4 ft, shows 3–4 ft), as the push reads its range.
 */
export function sizeWordBandsForSpan(minFt: number, maxFt: number): WaveHeightBandRange | null {
  return sizeWordBands(bracketFaceHeightFeet(minFt, maxFt), maxFt);
}

/** Every band from the range's low band to its high band, in size order. */
export function bandIdsInRange(range: WaveHeightBandRange): WaveHeightBandId[] {
  return WAVE_HEIGHT_BANDS.slice(bandIndex(range.low), bandIndex(range.high) + 1).map((band) => band.id);
}
