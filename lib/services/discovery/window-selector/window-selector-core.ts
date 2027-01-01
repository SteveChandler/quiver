/**
 * Window Selector Core
 *
 * Main algorithm for selecting the best surf window from forecast data.
 *
 * ALGORITHM:
 * 1. Score all forecasts upfront and filter past times
 * 2. For each valid forecast window start:
 *    - Skip if score is below MIN_SCORE_THRESHOLD
 *    - Wait for the preferred tide only while the surf stays about as good until it opens
 *    - End when the score degrades, wind ruins the surf, the tide leaves the preferred
 *      range, or MAX_WINDOW_HOURS is reached
 *    - Keep only windows whose interval overlaps usable local light
 * 3. Apply time-decay penalty for ranking
 * 4. Select highest adjusted score
 *
 * @module lib/services/discovery/window-selector/window-selector-core
 */

import { preferredTideRangeFt } from "@/lib/domains/shared/learned-conditions";
import type { Beach } from '@/types/database';
import type { EnhancedForecastEntity } from '@/types/forecast';
import {
  TIME_SLOT_RANGES,
  type CandidateRejection,
  type PersonalizedForecastWindow,
  type TimeSlot,
} from '@/types/personalization';
import type { getUserSurfPreferences } from '@/lib/services/preference-learning-service';
import type { BoardClass, RideabilityBand } from '@/lib/domains/rideability';
import type { SkillLevel } from '@/lib/domains/user-preferences/skill-level';
import { resolveBeachTimezone } from '@/lib/utils/timezone-utils';
import { createContextLogger } from '@/lib/logger';
import { resolveForecastTime } from '@/lib/utils/forecast-time-resolver';
import {
  clampToLiveUsableLight,
  clampToUsableLight,
  forecastRowIntervalEnd,
  forecastRowLiveEnds,
  isDaylightInterval,
  sunTimesForForecasts,
  usableLightIntervalForDate,
} from '../daylight-eligibility';

import type { WindowSelectorOptions, CandidateWindow, ScoredForecast, WindowSelectionRank } from './types';
import {
  TIME_DECAY_PER_HOUR,
  MAX_TIME_DECAY_HOURS,
  SOON_BONUS_2HR,
  SOON_BONUS_4HR,
  UNDERWAY_BONUS,
  MIN_SESSION_HOURS,
  MIN_SCORE_THRESHOLD,
  MIN_SCORE_THRESHOLD_MORNING,
  MAX_TIDE_WAIT_SCORE_DROP,
  MAX_WINDOW_HOURS,
  FORECAST_WINDOW_DURATION_MINUTES,
  PAST_WINDOW_TOLERANCE_MINUTES,
  MORNING_CUTOFF_HOUR,
  TODAY_BONUS_POINTS,
  MORNING_TIME_BONUS,
  EVENING_CUTOFF_HOUR,
} from './constants';
import {
  getLocalDateStr,
  getLocalDateFormatter,
  getLocalHourFormatter,
  getLocalTimeLabelFormatter,
  getTimeSlotRange,
  capEndTimeToTimeSlot,
  getLocalHour,
} from './time-slot-utils';
import { calculateTideDrivenBoundaries, findTideRangeExit } from './tide-boundary-calculator';
import { findPeakRowWithinWindow } from './peak-finder';
import { applySubHourRefinement } from './window-refiner';
import { isWindRuined, scoreWindowConditionScore, scoreWindowForSelection } from './window-scorer';
import { beachTideBand } from './condition-limit';
import { moreInformativeRejection } from './rejection-evidence';
import { isFallbackForecastRow } from '@/lib/utils/forecast-row-source';

const log = createContextLogger('WindowSelector');

/** Dawn patrol starts at first light (isDaylightInterval) and ends here, local time. */
const DAWN_PATROL_END_HOUR = TIME_SLOT_RANGES['dawn-patrol'].endHour;
type RowLiveness = NonNullable<WindowSelectorOptions['rowLiveness']>;

// ============================================================================
// Helper Functions
// ============================================================================
// resolveForecastTime and localDateTimeToUTC imported from lib/utils/forecast-time-resolver.ts

/**
 * Score all forecasts and filter out past times.
 */
function prepareForecasts(
  forecasts: EnhancedForecastEntity[],
  beach: Beach,
  beachTz: string,
  now: Date,
  todayDateStr: string,
  rideabilityBand: RideabilityBand | null,
  boardClasses: readonly BoardClass[],
  userSkillLevel: SkillLevel | string | null,
  rowLiveness: RowLiveness,
  tidePassForecasts?: WindowSelectorOptions['tidePassForecasts'],
): ScoredForecast[] {
  const scoredForecasts = forecasts
    // FALLBACK rows carry no model wave data; a null height would score as a
    // flat slot and could surface as the below-floor fallback window.
    .filter((forecast) => !isFallbackForecastRow(forecast))
    .map((forecast) => {
      // Interpret forecast_date + forecast_time as LOCAL time in the beach timezone.
      // This avoids UTC boundary bugs where forecast_time stores local hours.
      const forecastTime = resolveForecastTime(forecast, beachTz);
      const ratingForecast = tidePassForecasts?.get(forecast.forecast_at)?.rating;
      const confirmedBand = ratingForecast ? beachTideBand(beach) : null;
      const selectionScore = scoreWindowForSelection(
        ratingForecast ?? forecast,
        beach,
        rideabilityBand,
        userSkillLevel,
        boardClasses,
        confirmedBand,
      );
      const score = rideabilityBand || boardClasses.length > 0
        ? scoreWindowConditionScore(
            ratingForecast ?? forecast,
            beach,
            userSkillLevel,
            rideabilityBand,
            boardClasses,
            confirmedBand,
          )
        : selectionScore;

      // Check if forecast is for today (in beach timezone)
      let isToday = false;
      let localHourStr = '';
      try {
        const forecastDateStr = getLocalDateFormatter(beachTz).format(forecastTime);
        isToday = forecastDateStr === todayDateStr;
        localHourStr = getLocalTimeLabelFormatter(beachTz).format(forecastTime);
      } catch {
        // Default to not today if timezone conversion fails
      }

      return {
        forecast,
        ...(ratingForecast ? { ratingForecast } : {}),
        forecastTime,
        score,
        selectionScore,
        isToday,
        localHourStr,
      };
    })
    .filter(({ forecastTime }) => {
      if (rowLiveness === 'until-next-row') return true;
      // Only show windows that are still in progress or just ended.
      const windowDurationMs = FORECAST_WINDOW_DURATION_MINUTES * 60 * 1000;
      const toleranceMs = PAST_WINDOW_TOLERANCE_MINUTES * 60 * 1000;
      const windowEndTime = new Date(forecastTime.getTime() + windowDurationMs);
      const cutoffTime = new Date(now.getTime() - toleranceMs);
      return windowEndTime >= cutoffTime;
    })
    .sort((a, b) => a.forecastTime.getTime() - b.forecastTime.getTime());

  if (rowLiveness === 'default') return scoredForecasts;
  // Cadence must include elapsed rows, before daypart or liveness filtering.
  const rowEnds = forecastRowLiveEnds(scoredForecasts.map(({ forecastTime }) => forecastTime.getTime()));
  return scoredForecasts.filter(({ forecastTime }) => (
    (rowEnds.get(forecastTime.getTime()) ?? -Infinity) > now.getTime()
  ));
}

/**
 * Filter forecasts by time slot to enforce strict time slot boundaries.
 */
function filterByTimeSlot(
  forecasts: ScoredForecast[],
  timeSlot: TimeSlot | undefined,
  sunrises: Date[],
  sunsets: Date[],
  beachTz: string
): ScoredForecast[] {
  if (!timeSlot || timeSlot === 'any') {
    return forecasts;
  }

  return forecasts.filter(({ forecastTime }, index) => {
    try {
      if (timeSlot === 'dawn-patrol') {
        const rowEnd = forecastRowIntervalEnd(forecastTime, forecasts[index + 1]?.forecastTime);
        const localHour = parseInt(getLocalHourFormatter(beachTz).format(forecastTime), 10);
        return localHour < DAWN_PATROL_END_HOUR && isDaylightInterval(
          forecastTime,
          rowEnd,
          beachTz,
          { sunrises, sunsets },
        );
      }

      const localHour = parseInt(
        getLocalHourFormatter(beachTz).format(forecastTime),
        10
      );

      const slotRange = getTimeSlotRange(timeSlot, sunrises, forecastTime, beachTz);
      return localHour >= slotRange.startHour && localHour < slotRange.endHour;
    } catch {
      return false;
    }
  });
}

function timingBonus(start: Date, now: Date, limitToDefaultLifetime: boolean): number {
  const defaultLifetimeMs = (FORECAST_WINDOW_DURATION_MINUTES + PAST_WINDOW_TOLERANCE_MINUTES) * 60_000;
  const deltaMs = start.getTime() - now.getTime();
  if (limitToDefaultLifetime && deltaMs < -defaultLifetimeMs) return 0;
  if (deltaMs < 0) return SOON_BONUS_2HR + UNDERWAY_BONUS;
  if (deltaMs <= 2 * 3_600_000) return SOON_BONUS_2HR;
  return deltaMs <= 4 * 3_600_000 ? SOON_BONUS_4HR : 0;
}

/**
 * Calculate the adjusted score for ranking windows.
 */
function calculateAdjustedScore(
  startScore: number,
  startTime: Date,
  now: Date,
  isToday: boolean,
  isMorning: boolean,
  beachTz: string,
  limitToDefaultLifetime: boolean,
): number {
  const rawHoursAhead = (startTime.getTime() - now.getTime()) / (1000 * 60 * 60);
  const hoursAhead = Math.max(0, rawHoursAhead);

  // Time decay
  const cappedHours = Math.min(hoursAhead, MAX_TIME_DECAY_HOURS);
  const timeDecay = cappedHours * TIME_DECAY_PER_HOUR;

  // Morning priority
  const todayBonus = (isMorning && isToday) ? TODAY_BONUS_POINTS : 0;

  // Morning time bonus
  let morningTimeBonus = 0;
  if (isMorning && isToday) {
    try {
      const forecastLocalHour = parseInt(
        getLocalHourFormatter(beachTz).format(startTime),
        10
      );
      if (forecastLocalHour < EVENING_CUTOFF_HOUR) {
        morningTimeBonus = MORNING_TIME_BONUS;
      }
    } catch {
      // If timezone conversion fails, no bonus
    }
  }

  return startScore - timeDecay + todayBonus + morningTimeBonus + timingBonus(startTime, now, limitToDefaultLifetime);
}

/**
 * Calculate window end time: `latestEnd`, or sooner when the score drops below the
 * threshold or a clean start turns into wind-ruined surf.
 */
function calculateWindowEnd(
  startIdx: number,
  effectiveThreshold: number,
  filteredForecasts: ScoredForecast[],
  getLocalDateStrForBeach: (d: Date) => string,
  latestEnd: Date,
  isRuined: (row: ScoredForecast) => boolean,
): Date {
  let endTime = latestEnd;
  const startsClean = !isRuined(filteredForecasts[startIdx]);

  for (let j = startIdx; j < filteredForecasts.length - 1; j++) {
    const current = filteredForecasts[j];
    const next = filteredForecasts[j + 1];

    // Stop if next forecast is on a different date
    const currentLocalDate = getLocalDateStrForBeach(current.forecastTime);
    const nextLocalDate = getLocalDateStrForBeach(next.forecastTime);
    if (currentLocalDate !== nextLocalDate) break;

    const currentSelectionScore = getSelectionScore(current);
    const nextSelectionScore = getSelectionScore(next);

    if (currentSelectionScore >= effectiveThreshold && nextSelectionScore < effectiveThreshold) {
      // Linear interpolation to find precise degradation time
      const dropAmount = currentSelectionScore - nextSelectionScore;
      if (dropAmount <= 0) break;
      const thresholdDiff = currentSelectionScore - effectiveThreshold;
      const fractionOfHour = dropAmount > 0 ? thresholdDiff / dropAmount : 0;

      const degradationTime = new Date(
        current.forecastTime.getTime() + fractionOfHour * 60 * 60 * 1000
      );

      if (degradationTime < endTime) {
        endTime = degradationTime;
      }
      break;
    }

    // Stop extending if we've gone past the latest end
    if (next.forecastTime >= latestEnd) break;

    if (startsClean && isRuined(next)) {
      endTime = next.forecastTime;
      break;
    }
  }

  return endTime;
}

/** The last row at or before `time`, never earlier than `fromIdx`. */
function rowIndexAt(rows: readonly ScoredForecast[], time: Date, fromIdx: number): number {
  let index = fromIdx;
  while (index + 1 < rows.length && rows[index + 1].forecastTime <= time) index += 1;
  return index;
}

/**
 * Apply sunset cap to window end time.
 */
function applySunsetCap(
  endTime: Date,
  effectiveStartTime: Date,
  sunTimes: { sunrises: Date[]; sunsets: Date[] } | undefined,
  beachTz: string,
  getLocalDateStrForBeach: (d: Date) => string
): Date {
  const localDate = getLocalDateStrForBeach(effectiveStartTime);
  const lastLight = usableLightIntervalForDate(localDate, beachTz, sunTimes).end;
  return lastLight < endTime ? lastLight : endTime;
}

/**
 * Plain wind reading for display: speed first, direction only alongside it.
 * Empty when the speed is unknown, because wind is then not shown at all.
 */
function formatWindForWindow(forecast: EnhancedForecastEntity): string {
  const speed = forecast.wind_speed?.trim();
  if (!speed) return '';
  const direction = forecast.wind_direction?.trim();
  return direction ? `${speed} ${direction}` : speed;
}

/**
 * Build the final PersonalizedForecastWindow result.
 */
function buildResult(
  bestWindow: CandidateWindow,
  filteredForecasts: ScoredForecast[],
  beach: Beach,
  beachTz: string,
  now: Date,
  peakSearchEnd: Date | null = null,
  rowLiveness: RowLiveness = 'default',
): PersonalizedForecastWindow {
  const peakCandidates = filteredForecasts.map((scoredForecast) => ({
    forecastTime: scoredForecast.forecastTime,
    score:
      getSelectionScore(scoredForecast) +
      getPeakTimeTideAdjustment(scoredForecast.ratingForecast ?? scoredForecast.forecast, beach),
  }));
  const peakEnd = peakSearchEnd && bestWindow.start < peakSearchEnd && peakSearchEnd < bestWindow.end
    ? peakSearchEnd
    : bestWindow.end;
  const peakRows = peakEnd === bestWindow.end
    ? filteredForecasts
    : filteredForecasts.filter(({ forecastTime }) => forecastTime < peakEnd);

  // Pass `now` through so the peak finder can clamp past peaks to the
  // current time — a still-open window must never report a best time that
  // has already elapsed. See peak-finder.ts for the full rationale.
  // Until-next-row keeps only live rows, so the row under way at `now` can
  // still be the best one left; the peak time stays clamped to `now`.
  const { peakTime: foundPeak, rowTime: peakRowTime } = findPeakRowWithinWindow(
    bestWindow.start,
    peakEnd,
    peakCandidates,
    now,
    { startedRowsEligible: rowLiveness === 'until-next-row' },
  );
  // Interpolation can lean past either edge. A limited peak stays inside its part of the
  // window, strictly before peakEnd: that instant already belongs to the next daypart.
  const peakTime = peakEnd === bestWindow.end
    ? foundPeak
    : new Date(Math.min(Math.max(foundPeak.getTime(), bestWindow.start.getTime()), peakEnd.getTime() - 1));

  // Tide boundaries can move the window hours past its original candidate.
  // Keep the returned conditions and score on the row the peak will open.
  // A peak clamped to `now` can sit nearer the next row than its own, so
  // until-next-row grades from the row the peak was found on.
  const foundRow = rowLiveness === 'until-next-row' && peakRowTime
    ? peakRows.find(({ forecastTime }) => forecastTime.getTime() === peakRowTime.getTime())
    : undefined;
  const peakForecast = foundRow ?? (peakRows.length > 0 ? peakRows : filteredForecasts).reduce((closest, candidate) => (
    Math.abs(candidate.forecastTime.getTime() - peakTime.getTime())
      < Math.abs(closest.forecastTime.getTime() - peakTime.getTime())
      ? candidate : closest
  ));

  return {
    start: bestWindow.start,
    end: bestWindow.end,
    tide: (peakForecast.ratingForecast ?? peakForecast.forecast).tide_status || 'Unknown',
    wind: formatWindForWindow(peakForecast.forecast),
    waveHeight: peakForecast.forecast.wave_height || 'Unknown',
    wavePeriod: peakForecast.forecast.wave_period || 'Unknown',
    dataSource: peakForecast.forecast.data_source || 'FALLBACK',
    confidence: peakForecast.forecast.confidence_score || 50,
    timezone: beachTz,
    usedTideBoundaries: bestWindow.usedTideBoundaries,
    score: peakForecast.score,
    peakTime,
    sourceForecast: peakForecast.ratingForecast ?? peakForecast.forecast,
  };
}

interface NormalizedWindowSelectorOptions {
  tidePassForecasts?: WindowSelectorOptions['tidePassForecasts'];
  onRejection?: (rejection: CandidateRejection) => void;
  forecasts: EnhancedForecastEntity[];
  beach: Beach;
  userPrefs: Awaited<ReturnType<typeof getUserSurfPreferences>> | null;
  horizonHours: number | undefined;
  sunTimesCache: Map<string, { sunrises: Date[]; sunsets: Date[] }> | undefined;
  timeSlot: TimeSlot | undefined;
  now: Date;
  maxWindows: number;
  rowLiveness: RowLiveness;
  refineDisplay?: WindowSelectorOptions['refineDisplay'];
  prioritizeActiveWindow?: boolean;
  acceptWindowStart?: WindowSelectorOptions['acceptWindowStart'];
  peakSearchEnd?: WindowSelectorOptions['peakSearchEnd'];
  disableBelowFloorFallback: boolean;
  forecastPreparationCache?: WindowSelectorOptions['forecastPreparationCache'];
  onWindowRanked?: WindowSelectorOptions['onWindowRanked'];
  rideabilityBand: RideabilityBand | null;
  boardClasses: readonly BoardClass[];
  userSkillLevel: SkillLevel | string | null;
}

interface RankedCandidateWindow extends CandidateWindow {
  adjustedScore: number;
}

const DEFAULT_MAX_WINDOWS = 3;

function getSelectionScore(
  scored: Pick<ScoredForecast | CandidateWindow, 'score' | 'selectionScore'>
): number {
  return scored.selectionScore ?? scored.score;
}

function normalizeWindowSelectorOptions(
  optionsOrForecasts: WindowSelectorOptions | EnhancedForecastEntity[],
  beach?: Beach,
  userPrefs?: Awaited<ReturnType<typeof getUserSurfPreferences>> | null,
  horizonHours?: number,
  sunTimesCache?: Map<string, { sunrises: Date[]; sunsets: Date[] }>,
  timeSlot?: TimeSlot,
  now?: Date,
  maxWindows?: number
): NormalizedWindowSelectorOptions {
  if (Array.isArray(optionsOrForecasts)) {
    return {
      forecasts: optionsOrForecasts,
      beach: beach!,
      userPrefs: userPrefs ?? null,
      horizonHours,
      sunTimesCache,
      timeSlot,
      now: now ?? new Date(),
      maxWindows: maxWindows ?? DEFAULT_MAX_WINDOWS,
      rowLiveness: 'default',
      disableBelowFloorFallback: false,
      rideabilityBand: null,
      boardClasses: [],
      userSkillLevel: null,
    };
  }

  return {
    forecasts: optionsOrForecasts.forecasts,
    tidePassForecasts: optionsOrForecasts.tidePassForecasts,
    onRejection: optionsOrForecasts.onRejection,
    beach: optionsOrForecasts.beach,
    userPrefs: optionsOrForecasts.userPrefs,
    horizonHours: optionsOrForecasts.horizonHours,
    sunTimesCache: optionsOrForecasts.sunTimesCache,
    timeSlot: optionsOrForecasts.timeSlot,
    now: optionsOrForecasts.now ?? new Date(),
    maxWindows: optionsOrForecasts.maxWindows ?? DEFAULT_MAX_WINDOWS,
    rowLiveness: optionsOrForecasts.rowLiveness ?? 'default',
    refineDisplay: optionsOrForecasts.refineDisplay,
    prioritizeActiveWindow: optionsOrForecasts.prioritizeActiveWindow,
    acceptWindowStart: optionsOrForecasts.rowLiveness === 'until-next-row' ? optionsOrForecasts.acceptWindowStart : undefined,
    peakSearchEnd: optionsOrForecasts.rowLiveness === 'until-next-row' ? optionsOrForecasts.peakSearchEnd : undefined,
    disableBelowFloorFallback: optionsOrForecasts.rowLiveness === 'until-next-row' && optionsOrForecasts.disableBelowFloorFallback === true,
    forecastPreparationCache: optionsOrForecasts.rowLiveness === 'until-next-row' ? optionsOrForecasts.forecastPreparationCache : undefined,
    onWindowRanked: optionsOrForecasts.rowLiveness === 'until-next-row' ? optionsOrForecasts.onWindowRanked : undefined,
    rideabilityBand: optionsOrForecasts.rideabilityBand ?? null,
    boardClasses: optionsOrForecasts.boardClasses ?? [],
    userSkillLevel: optionsOrForecasts.userSkillLevel ?? null,
  };
}

export function compareRankedWindows(
  a: WindowSelectionRank,
  b: WindowSelectionRank
): number {
  const adjustedScoreDelta = b.adjustedScore - a.adjustedScore;
  if (adjustedScoreDelta !== 0) return adjustedScoreDelta;

  const scoreDelta = b.score - a.score;
  if (scoreDelta !== 0) return scoreDelta;

  const startDelta = a.start.getTime() - b.start.getTime();
  if (startDelta !== 0) return startDelta;

  return a.forecast.id.localeCompare(b.forecast.id);
}

function windowsOverlap(
  a: PersonalizedForecastWindow,
  b: PersonalizedForecastWindow
): boolean {
  return a.start.getTime() < b.end.getTime() && b.start.getTime() < a.end.getTime();
}

function getPeakTimeTideAdjustment(
  forecast: EnhancedForecastEntity,
  beach: Beach
): number {
  const status = (forecast.tide_status ?? '').toLowerCase();
  const tideHeight = parseFloat(forecast.tide_height ?? '0');
  const preferredDirection = parsePreferredTideDirection(
    beach.preferred_tide_direction
  );

  let adjustment = 0;

  const isRising = status.includes('rising') || status.includes('incoming');
  const isFalling = status.includes('falling') || status.includes('outgoing');
  const isSlackHigh = status.includes('high');
  const isSlackLow = status.includes('low');

  // Peak-time selection should avoid labeling the exact tide turn as "best"
  // when the broader window is still surfable. Keep the penalty modest so we
  // bias the label, not the entire window choice.
  if (isSlackHigh) adjustment -= 14;
  else if (isSlackLow) adjustment -= 7;

  if (preferredDirection === 'rising') {
    if (isRising) adjustment += 7;
    else if (isFalling || isSlackHigh || isSlackLow) adjustment -= 8;
  } else if (preferredDirection === 'falling') {
    if (isFalling) adjustment += 5;
    else if (isRising || isSlackHigh || isSlackLow) adjustment -= 6;
  } else if (preferredDirection === 'slack') {
    if (isSlackHigh || isSlackLow) adjustment += 4;
    else if (isRising || isFalling) adjustment -= 4;
  }

  if (!Number.isNaN(tideHeight)) {
    const { minFt: minTide, maxFt: maxTide } = preferredTideRangeFt(beach);

    if (maxTide != null && tideHeight > maxTide) {
      adjustment -= Math.min(8, Math.round((tideHeight - maxTide) * 4));
    }

    if (minTide != null && tideHeight < minTide) {
      adjustment -= Math.min(4, Math.round((minTide - tideHeight) * 2));
    }
  }

  return adjustment;
}

function parsePreferredTideDirection(
  direction: string | null | undefined
): 'rising' | 'falling' | 'either' | 'slack' {
  const normalized = direction?.toLowerCase().trim();
  if (
    normalized === 'rising' ||
    normalized === 'falling' ||
    normalized === 'either' ||
    normalized === 'slack'
  ) {
    return normalized;
  }

  if (normalized === 'any') {
    return 'either';
  }

  return 'either';
}

// ============================================================================
// Main Export
// ============================================================================

/**
 * Select best surf window from forecast using composite scoring with time-priority.
 * Uses shared usable-light intervals to select and cap daylight windows.
 *
 * @param options - Window selection options including forecasts, beach, user prefs
 * @returns Best window or null if none viable
 */
export function selectBestWindow(
  options: WindowSelectorOptions
): PersonalizedForecastWindow | null;

/**
 * Select best surf window from forecast using composite scoring with time-priority.
 * (Legacy overload with positional parameters)
 *
 * @param forecasts - Array of forecast entities for the beach
 * @param beach - Beach metadata for wind/tide preferences
 * @param userPrefs - User surf preferences (optional)
 * @param horizonHours - Optional max hours ahead to consider
 * @param sunTimesCache - Optional Map of beach_id -> { sunrises, sunsets }
 * @param timeSlot - Optional time slot filter
 * @returns Best window or null if none viable
 */
export function selectBestWindow(
  forecasts: EnhancedForecastEntity[],
  beach: Beach,
  userPrefs: Awaited<ReturnType<typeof getUserSurfPreferences>> | null,
  horizonHours?: number,
  sunTimesCache?: Map<string, { sunrises: Date[]; sunsets: Date[] }>,
  timeSlot?: TimeSlot
): PersonalizedForecastWindow | null;

export function selectBestWindow(
  optionsOrForecasts: WindowSelectorOptions | EnhancedForecastEntity[],
  beach?: Beach,
  userPrefs?: Awaited<ReturnType<typeof getUserSurfPreferences>> | null,
  horizonHours?: number,
  sunTimesCache?: Map<string, { sunrises: Date[]; sunsets: Date[] }>,
  timeSlot?: TimeSlot
): PersonalizedForecastWindow | null {
  if (Array.isArray(optionsOrForecasts)) {
    return selectBestWindows(
      optionsOrForecasts,
      beach!,
      userPrefs ?? null,
      horizonHours,
      sunTimesCache,
      timeSlot
    )[0] ?? null;
  }

  return selectBestWindows(optionsOrForecasts)[0] ?? null;
}

/**
 * Select ranked, non-overlapping surf windows from forecast data.
 *
 * @param options - Window selection options including forecasts, beach, user prefs
 * @returns Ranked windows or an empty array if none are viable
 */
export function selectBestWindows(
  options: WindowSelectorOptions
): PersonalizedForecastWindow[];

/**
 * Select ranked, non-overlapping surf windows from forecast data.
 * (Legacy-style overload with positional parameters)
 */
export function selectBestWindows(
  forecasts: EnhancedForecastEntity[],
  beach: Beach,
  userPrefs: Awaited<ReturnType<typeof getUserSurfPreferences>> | null,
  horizonHours?: number,
  sunTimesCache?: Map<string, { sunrises: Date[]; sunsets: Date[] }>,
  timeSlot?: TimeSlot,
  now?: Date,
  maxWindows?: number
): PersonalizedForecastWindow[];

export function selectBestWindows(
  optionsOrForecasts: WindowSelectorOptions | EnhancedForecastEntity[],
  beach?: Beach,
  userPrefs?: Awaited<ReturnType<typeof getUserSurfPreferences>> | null,
  horizonHours?: number,
  sunTimesCache?: Map<string, { sunrises: Date[]; sunsets: Date[] }>,
  timeSlot?: TimeSlot,
  now?: Date,
  maxWindows?: number
): PersonalizedForecastWindow[] {
  const normalizedOptions = normalizeWindowSelectorOptions(
    optionsOrForecasts,
    beach,
    userPrefs,
    horizonHours,
    sunTimesCache,
    timeSlot,
    now,
    maxWindows,
  );
  const {
    forecasts,
    beach: actualBeach,
    horizonHours: actualHorizonHours,
    sunTimesCache: actualSunTimesCache,
    timeSlot: actualTimeSlot,
    now: actualNow,
    maxWindows: actualMaxWindows,
    rowLiveness,
    refineDisplay,
    acceptWindowStart,
    peakSearchEnd,
    disableBelowFloorFallback,
    forecastPreparationCache,
    onWindowRanked,
    rideabilityBand: actualRideabilityBand,
    boardClasses: actualBoardClasses,
    userSkillLevel: actualUserSkillLevel,
    onRejection,
  } = normalizedOptions;

  const windowLimit = Math.max(0, Math.floor(actualMaxWindows));
  if (windowLimit === 0) {
    onRejection?.({ gate: 'window_selection' });
    return [];
  }

  if (forecasts.length === 0) {
    onRejection?.({ gate: 'forecast_rows', observed: { count: 0 } });
    log.debug(`[selectBestWindows] ${actualBeach.name}: No forecasts provided`);
    return [];
  }

  const beachTz = resolveBeachTimezone(actualBeach.timezone);

  // Local date by instant: the window loops ask for the same row times again and again.
  const localDateByMs = new Map<number, string>();
  const getLocalDateStrForBeach = (time: Date): string => {
    const ms = time.getTime();
    let localDate = localDateByMs.get(ms);
    if (localDate === undefined) {
      localDate = getLocalDateStr(time, beachTz);
      localDateByMs.set(ms, localDate);
    }
    return localDate;
  };

  // Check if it's "morning" (before noon) in beach timezone
  let isMorning = false;
  let todayDateStr = '';
  try {
    const localHourNow = parseInt(
      getLocalHourFormatter(beachTz).format(actualNow),
      10
    );
    isMorning = localHourNow < MORNING_CUTOFF_HOUR;
    todayDateStr = getLocalDateFormatter(beachTz).format(actualNow);
  } catch {
    // If timezone conversion fails, default to not morning priority
  }

  // Score and prepare forecasts
  const scoredForecasts = forecastPreparationCache?.get(forecasts) ?? prepareForecasts(
    forecasts,
    actualBeach,
    beachTz,
    actualNow,
    todayDateStr,
    actualRideabilityBand,
    actualBoardClasses,
    actualUserSkillLevel,
    rowLiveness,
    normalizedOptions.tidePassForecasts,
  );
  forecastPreparationCache?.set(forecasts, scoredForecasts);
  if (scoredForecasts.length === 0) {
    onRejection?.({ gate: 'past_forecast', observed: { count: forecasts.length } });
    log.debug(`[selectBestWindows] ${actualBeach.name}: No scored forecasts after filtering past times`);
    return [];
  }

  // Get sun times
  const cachedSunTimes = actualSunTimesCache?.get(actualBeach.id);
  const sunTimes = normalizedOptions.prioritizeActiveWindow
    ? sunTimesForForecasts(actualBeach, forecasts, cachedSunTimes)
    : cachedSunTimes;
  const sunsets = sunTimes?.sunsets || [];
  const sunrises = sunTimes?.sunrises || [];
  const clampWindow = (start: Date, end: Date): ReturnType<typeof clampToUsableLight> => (
    rowLiveness === 'until-next-row'
      ? clampToLiveUsableLight(start, end, beachTz, actualNow, sunTimes)
      : clampToUsableLight(start, end, beachTz, sunTimes)
  );

  // Filter by time slot
  const filteredForecasts = filterByTimeSlot(
    scoredForecasts,
    actualTimeSlot,
    sunrises,
    sunsets,
    beachTz,
  );
  if (filteredForecasts.length === 0) {
    onRejection?.({ gate: 'time_slot', observed: { count: scoredForecasts.length }, detail: actualTimeSlot });
    log.debug(`[selectBestWindows] ${actualBeach.name}: No forecasts after time slot filter (slot=${actualTimeSlot || 'any'})`);
    return [];
  }

  log.debug(`[selectBestWindows] ${actualBeach.name}: ${filteredForecasts.length} forecasts to evaluate, isMorning=${isMorning}`);

  // Coverage alone earns no timing bonus. An open display band keeps its
  // priority until expiry, including when the next row has an equal score.
  const limitToDefaultLifetime = rowLiveness === 'until-next-row' && !normalizedOptions.prioritizeActiveWindow;
  let candidateWindows: RankedCandidateWindow[] = [];
  const refinements = new Map<CandidateWindow, ReturnType<typeof applySubHourRefinement>>();
  const refineCandidate = (candidate: CandidateWindow): ReturnType<typeof applySubHourRefinement> => {
    const cached = refinements.get(candidate);
    if (cached) return cached;
    const refined = applySubHourRefinement(
      candidate,
      filteredForecasts.map((row) => ({ ...row, score: getSelectionScore(row) })),
      forecasts, sunsets, sunrises, actualBeach, beachTz,
    );
    refinements.set(candidate, refined);
    return refined;
  };
  const ruinedByRow = new Map<ScoredForecast, boolean>();
  const isRuined = (row: ScoredForecast): boolean => {
    let ruined = ruinedByRow.get(row);
    if (ruined === undefined) {
      ruined = isWindRuined(row.forecast, actualBeach);
      ruinedByRow.set(row, ruined);
    }
    return ruined;
  };
  let decisiveRejection: CandidateRejection | null = null;
  const reject = (rejection: CandidateRejection): void => {
    decisiveRejection = moreInformativeRejection(decisiveRejection, rejection);
  };

  for (let i = 0; i < filteredForecasts.length; i++) {
    const {
      forecast,
      forecastTime: startTime,
      score: startScore,
      isToday,
    } = filteredForecasts[i];
    const startSelectionScore = getSelectionScore(filteredForecasts[i]);

    // Determine threshold
    const shouldApplyThreshold = !actualTimeSlot || actualTimeSlot === 'any';
    const effectiveThreshold = shouldApplyThreshold
      ? (isMorning && isToday) ? MIN_SCORE_THRESHOLD_MORNING : MIN_SCORE_THRESHOLD
      : 0;

    if (startSelectionScore < effectiveThreshold) {
      if (onRejection && isDaylightInterval(
        startTime,
        forecastRowIntervalEnd(startTime, filteredForecasts[i + 1]?.forecastTime),
        beachTz,
        sunTimes,
      )) {
        reject({ gate: 'score_floor', observed: { score: startSelectionScore }, allowed: { minimumScore: effectiveThreshold } });
      }
      log.debug(`[selectBestWindow] ${actualBeach.name}: Forecast ${i} selectionScore=${startSelectionScore} < threshold=${effectiveThreshold}, skipping`);
      continue;
    }

    // Horizon constraint
    const rawHoursAhead = (startTime.getTime() - actualNow.getTime()) / (1000 * 60 * 60);
    const hoursAhead = Math.max(0, rawHoursAhead);
    if (actualHorizonHours && hoursAhead > actualHorizonHours) {
      reject({ gate: 'horizon', observed: { hoursAhead }, allowed: { maximumHoursAhead: actualHorizonHours } });
      continue;
    }

    let effectiveStartTime = startTime;

    // Stay on this row while its tide is already right for a usable session. Otherwise wait for
    // the next tide window, but only if the surf is about as good when it opens: the wait
    // must not put this row's score on hours with different wind.
    const tideExit = findTideRangeExit(forecasts, actualBeach, startTime);
    const inTideRange = tideExit !== null
      && tideExit.getTime() - startTime.getTime() >= MIN_SESSION_HOURS * 3_600_000;
    const nextTideWindow = inTideRange ? null : calculateTideDrivenBoundaries(forecasts, actualBeach, startTime);
    const tideRowIdx = nextTideWindow ? rowIndexAt(filteredForecasts, nextTideWindow.start, i) : i;
    // The tide opens partway through its row, so the row after it can be the first one in range.
    const tideRows = nextTideWindow
      ? filteredForecasts.slice(tideRowIdx, tideRowIdx + 2).filter(({ forecastTime }) => forecastTime < nextTideWindow.end)
      : [];
    const tideBoundaries = nextTideWindow
      && startSelectionScore - Math.max(...tideRows.map(getSelectionScore)) <= MAX_TIDE_WAIT_SCORE_DROP
      && (isRuined(filteredForecasts[i]) || !tideRows.some(isRuined))
      ? nextTideWindow
      : null;
    let useTideBoundaries = !!tideBoundaries;
    let skipThisForecast = false;

    if (tideBoundaries) {
      // Validate tide boundaries against time slot
      if (actualTimeSlot && actualTimeSlot !== 'any') {
        try {
          const tideStartHour = parseInt(
            getLocalHourFormatter(beachTz).format(tideBoundaries.start),
            10
          );
          if (actualTimeSlot === 'dawn-patrol') {
            if (tideStartHour >= DAWN_PATROL_END_HOUR) useTideBoundaries = false;
          } else {
            const slotRange = getTimeSlotRange(actualTimeSlot, sunrises, startTime, beachTz);
            if (tideStartHour < slotRange.startHour || tideStartHour >= slotRange.endHour) {
              const forecastStartHour = parseInt(
                getLocalHourFormatter(beachTz).format(startTime),
                10
              );

              if (forecastStartHour >= slotRange.startHour && forecastStartHour < slotRange.endHour) {
                useTideBoundaries = false;
              } else {
                skipThisForecast = true;
              }
            }
          }
        } catch {
          useTideBoundaries = false;
        }
      }

      // Reject tide boundaries that leave the source forecast's calendar day.
      // The original overnight-span check caught start/end straddling midnight,
      // but a window living entirely on the NEXT day (e.g. direction-based
      // fallback in tide-interpolation.ts walks forward to tomorrow's low when
      // today has no qualifying rise) passes that check and produces a
      // start/forecast day mismatch downstream — the UI then renders today's
      // forecast numbers under a "Tomorrow's…" label.
      if (useTideBoundaries && !skipThisForecast) {
        const forecastDateStr = getLocalDateStrForBeach(startTime);
        const tideStartDate = getLocalDateStrForBeach(tideBoundaries.start);
        const tideEndDate = getLocalDateStrForBeach(tideBoundaries.end);
        if (tideStartDate !== forecastDateStr || tideStartDate !== tideEndDate) {
          useTideBoundaries = false;
        }
      }
    }

    if (skipThisForecast) {
      reject({ gate: 'time_slot', detail: actualTimeSlot });
      continue;
    }

    let latestEnd: Date;
    if (tideBoundaries && useTideBoundaries) {
      effectiveStartTime = tideBoundaries.start;
      latestEnd = tideBoundaries.end;
    } else {
      latestEnd = new Date(startTime.getTime() + MAX_WINDOW_HOURS * 3_600_000);
      if (inTideRange && tideExit < latestEnd) latestEnd = tideExit;
    }
    let endTime = calculateWindowEnd(
      useTideBoundaries ? tideRowIdx : i, effectiveThreshold, filteredForecasts, getLocalDateStrForBeach, latestEnd, isRuined,
    );
    // A score drop on a later row must not erase the verified tide pass before that row.
    const pass = useTideBoundaries ? undefined : normalizedOptions.tidePassForecasts?.get(forecast.forecast_at)?.support;
    if (pass && pass.rowEnd > endTime) endTime = pass.rowEnd;

    // Apply sunset cap
    endTime = applySunsetCap(endTime, effectiveStartTime, sunTimes, beachTz, getLocalDateStrForBeach);

    // Cap at time slot end (only for non-tide-driven)
    if (!tideBoundaries || !useTideBoundaries) {
      endTime = capEndTimeToTimeSlot(effectiveStartTime, endTime, actualTimeSlot, beachTz);
    }

    const lit = clampWindow(effectiveStartTime, endTime);
    if (!lit) {
      reject({ gate: 'daylight', observed: { count: filteredForecasts.length } });
      log.debug(`[selectBestWindow] ${actualBeach.name}: Forecast ${i} window does not overlap usable light`);
      continue;
    }
    effectiveStartTime = lit.start;
    endTime = lit.end;

    // Validate minimum session length
    const durationHours = (endTime.getTime() - effectiveStartTime.getTime()) / (1000 * 60 * 60);
    if (durationHours < MIN_SESSION_HOURS) {
      reject({ gate: 'session_duration', observed: { durationHours }, allowed: { minimumDurationHours: MIN_SESSION_HOURS } });
      log.debug(`[selectBestWindow] ${actualBeach.name}: Forecast ${i} session too short (${durationHours.toFixed(1)}h < ${MIN_SESSION_HOURS}h)`);
      continue;
    }

    // Calculate adjusted score
    const adjustedScore = calculateAdjustedScore(
      startSelectionScore,
      startTime,
      actualNow,
      isToday,
      isMorning,
      beachTz,
      limitToDefaultLifetime,
    );

    candidateWindows.push({
      forecast,
      start: effectiveStartTime,
      end: endTime,
      score: startScore,
      selectionScore: startSelectionScore,
      usedTideBoundaries: useTideBoundaries,
      adjustedScore,
    });
  }

  if (acceptWindowStart) {
    candidateWindows = candidateWindows.filter((candidate) => {
      // Refinement scans forward within an hour. Keep boundary-adjacent rows,
      // but avoid refining candidates that cannot reach the requested daypart.
      if (!acceptWindowStart(candidate.start)
        && (candidate.usedTideBoundaries
          || !acceptWindowStart(new Date(candidate.start.getTime() + 3_600_000)))) return false;
      return acceptWindowStart(refineCandidate(candidate).start);
    });
  }

  // Log main loop result
  if (candidateWindows.length > 0) {
    log.debug(`[selectBestWindows] ${actualBeach.name}: Main loop found ${candidateWindows.length} candidate windows`);
  } else {
    log.debug(`[selectBestWindows] ${actualBeach.name}: Main loop found no valid window, trying fallback...`);
  }

  // Fallback: if no forecasts passed threshold, use the best available anyway
  if (!disableBelowFloorFallback && candidateWindows.length === 0 && filteredForecasts.length > 0) {
    const fallbackWindow = selectFallbackWindow(
      filteredForecasts,
      sunTimes,
      actualTimeSlot,
      actualHorizonHours,
      actualNow,
      beachTz,
      isMorning,
      getLocalDateStrForBeach,
      actualBeach.name, // Pass beach name for logging
      isRuined,
      reject,
      limitToDefaultLifetime,
      rowLiveness === 'until-next-row' ? clampWindow : undefined,
      acceptWindowStart,
    );
    if (fallbackWindow) {
      candidateWindows.push({
        ...fallbackWindow,
        adjustedScore: getSelectionScore(fallbackWindow),
      });
    }
  }

  if (candidateWindows.length === 0) {
    onRejection?.(decisiveRejection ?? { gate: 'window_selection', observed: { count: filteredForecasts.length } });
    log.debug(`[selectBestWindows] ${actualBeach.name}: Both main loop and fallback returned null - NO WINDOW SELECTED`);
    return [];
  }

  const expiredForecasts = new Set<EnhancedForecastEntity>();
  const refinedWindows = candidateWindows
    .sort(compareRankedWindows)
    .map((candidateWindow) => {
      const refinedTimes = refineCandidate(candidateWindow);

      const lit = clampWindow(refinedTimes.start, refinedTimes.end);
      if (!lit) {
        expiredForecasts.add(candidateWindow.forecast);
        return [];
      }
      if (acceptWindowStart && !acceptWindowStart(lit.start)) return [];
      const result = buildResult(
        { ...candidateWindow, start: lit.start, end: lit.end },
        filteredForecasts, actualBeach, beachTz, actualNow, peakSearchEnd?.(lit.start) ?? null, rowLiveness,
      );
      const ranked = refineDisplay ? refineDisplay(result) : result;
      if (!ranked) {
        expiredForecasts.add(candidateWindow.forecast);
        return [];
      }
      onWindowRanked?.(ranked, candidateWindow);
      return [ranked];
    })
    .flat();

  // Refinement can expire all above-threshold candidates and hide a live fallback.
  if (rowLiveness === 'until-next-row' && refinedWindows.length === 0 && expiredForecasts.size > 0) {
    return selectBestWindows({
      ...normalizedOptions,
      forecasts: forecasts.filter((forecast) => !expiredForecasts.has(forecast)),
    });
  }

  const nonOverlappingWindows: PersonalizedForecastWindow[] = [];
  for (const candidateWindow of refinedWindows) {
    if (nonOverlappingWindows.some((selectedWindow) => windowsOverlap(selectedWindow, candidateWindow))) {
      continue;
    }
    nonOverlappingWindows.push(candidateWindow);
    if (nonOverlappingWindows.length >= windowLimit) break;
  }

  if (nonOverlappingWindows.length === 0) onRejection?.({ gate: 'window_selection', observed: { count: filteredForecasts.length } });
  return nonOverlappingWindows;
}

/**
 * Select a fallback window when no forecasts pass the threshold.
 */
function selectFallbackWindow(
  filteredForecasts: ScoredForecast[],
  sunTimes: { sunrises: Date[]; sunsets: Date[] } | undefined,
  timeSlot: TimeSlot | undefined,
  horizonHours: number | undefined,
  now: Date,
  beachTz: string,
  isMorning: boolean,
  getLocalDateStrForBeach: (d: Date) => string,
  beachName: string,
  isRuined: (row: ScoredForecast) => boolean,
  reject?: (rejection: CandidateRejection) => void,
  limitToDefaultLifetime = false,
  clampWindow?: (start: Date, end: Date) => ReturnType<typeof clampToUsableLight>,
  acceptWindowStart?: WindowSelectorOptions['acceptWindowStart'],
): CandidateWindow | null {
  const logPrefix = `[selectFallbackWindow] ${beachName}`;
  const daylightForecasts = filteredForecasts.filter(({ forecastTime }, index) => {
    // Time slot filter
    if (timeSlot && timeSlot !== 'any') {
      try {
        const localHour = parseInt(
          getLocalHourFormatter(beachTz).format(forecastTime),
          10
        );
        if (timeSlot === 'dawn-patrol') {
          if (localHour >= DAWN_PATROL_END_HOUR) return false;
        } else {
          const slotRange = getTimeSlotRange(timeSlot, sunTimes?.sunrises ?? [], forecastTime, beachTz);
          if (localHour < slotRange.startHour || localHour >= slotRange.endHour) return false;
        }
      } catch {
        return false;
      }
    }

    const isLit = isDaylightInterval(
      forecastTime,
      forecastRowIntervalEnd(forecastTime, filteredForecasts[index + 1]?.forecastTime),
      beachTz,
      sunTimes,
    );
    if (!isLit || !clampWindow) return isLit;
    const end = capEndTimeToTimeSlot(
      forecastTime,
      new Date(forecastTime.getTime() + MAX_WINDOW_HOURS * 3_600_000),
      timeSlot,
      beachTz,
    );
    const lit = clampWindow(forecastTime, end);
    return lit !== null && (!acceptWindowStart || acceptWindowStart(lit.start));
  });

  if (daylightForecasts.length === 0) {
    reject?.({ gate: 'daylight', observed: { count: filteredForecasts.length } });
    log.debug(`${logPrefix}: No daylight forecasts available after filtering ${filteredForecasts.length} input forecasts`);
    return null;
  }

  log.debug(`${logPrefix}: ${daylightForecasts.length} daylight forecasts available for fallback selection`);

  // Calculate adjusted score for fallback selection
  const getAdjustedScore = (f: ScoredForecast) => {
    let bonus = 0;
    if (isMorning && f.isToday) {
      bonus += TODAY_BONUS_POINTS;
      try {
        const localHour = parseInt(
          getLocalHourFormatter(beachTz).format(f.forecastTime),
          10
        );
        if (localHour < EVENING_CUTOFF_HOUR) {
          bonus += MORNING_TIME_BONUS;
        }
      } catch {
        // No bonus on error
      }
    }

    return getSelectionScore(f) + bonus + timingBonus(f.forecastTime, now, limitToDefaultLifetime);
  };

  // Constrain to the horizon BEFORE picking a winner. Selecting the globally
  // best slot and then rejecting it for being out of horizon throws away
  // perfectly good in-horizon slots, leaving the beach with no window at all.
  const inHorizonForecasts = horizonHours
    ? daylightForecasts.filter(
        (f) =>
          (f.forecastTime.getTime() - now.getTime()) / (1000 * 60 * 60) <=
          horizonHours
      )
    : daylightForecasts;

  if (inHorizonForecasts.length === 0) {
    reject?.({ gate: 'horizon', observed: { hoursAhead: Math.max(0, (daylightForecasts[0].forecastTime.getTime() - now.getTime()) / 3_600_000) }, allowed: { maximumHoursAhead: horizonHours } });
    log.debug(`${logPrefix}: No daylight forecasts within horizon of ${horizonHours}h (${daylightForecasts.length} daylight forecasts beyond it)`);
    return null;
  }

  const ranked = [...inHorizonForecasts].sort((a, b) => getAdjustedScore(b) - getAdjustedScore(a));
  let firstRejection: CandidateRejection | null = null;

  for (const best of ranked) {
    let effectiveStartTime = best.forecastTime;
    // This is the only window the beach has, so a low score never cuts it short. Wind that
    // ruins a clean start still does, down to a usable session.
    const conditionsEnd = calculateWindowEnd(
      filteredForecasts.indexOf(best),
      0,
      filteredForecasts,
      getLocalDateStrForBeach,
      new Date(effectiveStartTime.getTime() + MAX_WINDOW_HOURS * 3_600_000),
      isRuined,
    );
    const cutByWind = !isRuined(best) && filteredForecasts.some(
      (row) => row.forecastTime.getTime() === conditionsEnd.getTime() && isRuined(row),
    );
    let endTime = new Date(Math.max(
      conditionsEnd.getTime(),
      effectiveStartTime.getTime() + MIN_SESSION_HOURS * 3_600_000,
    ));
    endTime = applySunsetCap(endTime, effectiveStartTime, sunTimes, beachTz, getLocalDateStrForBeach);

    // Cap at time slot end
    endTime = capEndTimeToTimeSlot(effectiveStartTime, endTime, timeSlot, beachTz);

    const lit = clampToUsableLight(effectiveStartTime, endTime, beachTz, sunTimes);
    const durationHours = lit ? (lit.end.getTime() - lit.start.getTime()) / (1000 * 60 * 60) : 0;
    if (!lit || durationHours < MIN_SESSION_HOURS) {
      firstRejection ??= lit
        ? { gate: 'session_duration', observed: { durationHours }, allowed: { minimumDurationHours: MIN_SESSION_HOURS } }
        : { gate: 'daylight', observed: { count: inHorizonForecasts.length } };
      log.debug(`${logPrefix}: Fallback session too short (${durationHours.toFixed(1)}h < ${MIN_SESSION_HOURS}h), start=${effectiveStartTime.toISOString()}, end=${endTime.toISOString()}`);
      // Wind left too little of the best start, but a later one may still hold a full session.
      if (cutByWind) continue;
      break;
    }
    effectiveStartTime = lit.start;
    endTime = lit.end;

    log.debug(`${logPrefix}: Fallback selected window with score=${best.score}, selectionScore=${getSelectionScore(best)}, duration=${durationHours.toFixed(1)}h`);

    return {
      forecast: best.forecast,
      start: effectiveStartTime,
      end: endTime,
      score: best.score,
      selectionScore: getSelectionScore(best),
      usedTideBoundaries: false,
    };
  }

  if (firstRejection) reject?.(firstRejection);
  return null;
}
