import { currentHourForecastRow } from '@/lib/services/current-conditions/current-row';
import { resolveNativeSkillLevel } from '@/lib/scoring/native-condition-score';
import { isFallbackForecastRow } from '@/lib/utils/forecast-row-source';
import { resolveForecastTime } from '@/lib/utils/forecast-time-resolver';
import { SCORE_THRESHOLDS } from '@/lib/utils/score-color-utils';
import type { EnhancedForecastEntity } from '@/types/forecast';
import { getLocalDateStr, scoreWindowConditionScore, type WindowSelectorOptions } from './window-selector';

// Immediate discovery anchors the reading to the bucket covering "right now".
// Keep this separate from daypart window selection so "now" cannot drift into
// a future best-window scan.
const IMMEDIATE_FORECAST_BUCKET_MAX_HOURS = 4;

interface ImmediateForecastBucket {
  forecast: EnhancedForecastEntity;
  start: Date;
  end: Date;
}

/** Selection skips model-less rows, but a countdown cannot claim surf through one. */
export function currentConditionsEnd(
  run: { start: Date; end: Date; score?: number | null },
  now: Date,
  forecasts: readonly EnhancedForecastEntity[],
  timezone: string,
): Date {
  // A coarse grid can switch to an upcoming poor row before it starts.
  // Its bucket lifetime says nothing about how long the current surf lasts.
  if (run.start > now && run.score != null && run.score < SCORE_THRESHOLDS.RIDEABLE) return run.start;
  let end = run.end;
  for (const row of forecasts) {
    if (!isFallbackForecastRow(row)) continue;
    const at = resolveForecastTime(row, timezone);
    if (at > run.start && at < end) end = at;
  }
  return end;
}

/** Raw score band of a reading; 0 below RIDEABLE. */
export function conditionScoreTier(score: number): number {
  // Raw score bands, not the display label: turning EPIC off must not stretch a window.
  return [
    SCORE_THRESHOLDS.EPIC,
    SCORE_THRESHOLDS.GOOD,
    SCORE_THRESHOLDS.FAIR,
    SCORE_THRESHOLDS.RIDEABLE,
  ].find((floor) => score >= floor) ?? 0;
}

/** The scorer the immediate run reads, so a caller can rate another row on the same scale. */
export function immediateConditionScorer(
  { beach, userSkillLevel, boardClasses = [] }: Pick<WindowSelectorOptions, 'beach' | 'userSkillLevel' | 'boardClasses'>,
): (forecast: EnhancedForecastEntity) => number {
  return (forecast) => scoreWindowConditionScore(
    forecast,
    beach,
    boardClasses.length > 0 ? userSkillLevel : resolveNativeSkillLevel(userSkillLevel),
    null,
    boardClasses,
  );
}

function findImmediateForecastBucket(
  forecasts: EnhancedForecastEntity[],
  beachTz: string,
  now: Date,
  scoreForecast: (forecast: EnhancedForecastEntity) => number,
): ImmediateForecastBucket | null {
  const sortedForecasts = forecasts
    .map((forecast) => ({
      forecast,
      forecastTime: resolveForecastTime(forecast, beachTz),
    }))
    .filter(({ forecastTime }) => Number.isFinite(forecastTime.getTime()))
    .sort((a, b) => a.forecastTime.getTime() - b.forecastTime.getTime());

  let activeBucket: ImmediateForecastBucket | null = null;
  let activeIndex = -1;
  const nowMs = now.getTime();

  for (let index = 0; index < sortedForecasts.length; index++) {
    const current = sortedForecasts[index];
    const next = sortedForecasts[index + 1];
    const fallbackEnd = new Date(
      current.forecastTime.getTime() + IMMEDIATE_FORECAST_BUCKET_MAX_HOURS * 60 * 60 * 1000
    );
    const gapHours = next
      ? (next.forecastTime.getTime() - current.forecastTime.getTime()) / (60 * 60 * 1000)
      : null;
    const bucketEnd =
      next && gapHours !== null && gapHours > 0 && gapHours <= IMMEDIATE_FORECAST_BUCKET_MAX_HOURS
        ? next.forecastTime
        : fallbackEnd;

    if (current.forecastTime.getTime() <= nowMs && bucketEnd.getTime() > nowMs) {
      activeIndex = index;
      activeBucket = {
        forecast: current.forecast,
        start: current.forecastTime,
        end: bucketEnd,
      };
    }
  }

  if (!activeBucket) return null;
  const hasConditions = (forecast: EnhancedForecastEntity): boolean => [
    forecast.wave_height,
    forecast.wind_speed,
    forecast.swell_1_period ?? forecast.wave_period,
  ].every((value) => value != null && Number.isFinite(parseFloat(String(value))));
  if (!hasConditions(activeBucket.forecast)) return activeBucket;
  const currentScore = scoreForecast(activeBucket.forecast);
  if (!Number.isFinite(currentScore)) return activeBucket;
  const threshold = conditionScoreTier(currentScore);
  if (threshold === 0) return activeBucket;

  // The next timestamp bounds a data bucket, not necessarily the surf window.
  // Keep the current reading; only extend through supported, contiguous ratings.
  for (let index = activeIndex + 1; index < sortedForecasts.length; index++) {
    const previous = sortedForecasts[index - 1];
    const next = sortedForecasts[index];
    const gapHours = (next.forecastTime.getTime() - previous.forecastTime.getTime()) / 3_600_000;
    if (gapHours <= 0) continue;
    if (gapHours > IMMEDIATE_FORECAST_BUCKET_MAX_HOURS) break;
    if (getLocalDateStr(next.forecastTime, beachTz) !== getLocalDateStr(now, beachTz)) break;

    activeBucket.end = next.forecastTime;
    if (!hasConditions(next.forecast)) break;
    const nextScore = scoreForecast(next.forecast);
    if (!Number.isFinite(nextScore) || nextScore < threshold) break;
  }

  return activeBucket;
}

export function resolveImmediateForecast(
  { forecasts: allForecasts, beach, userSkillLevel, boardClasses = [] }: Pick<
    WindowSelectorOptions, 'forecasts' | 'beach' | 'userSkillLevel' | 'boardClasses'
  >,
  beachTz: string,
  now: Date,
  rowRule: 'containing' | 'current-hour',
): (ImmediateForecastBucket & { score: number }) | null {
  // NOW reads the row every "now" surface reads: the one nearest the start of
  // the current hour. A FALLBACK row there is not scored, and no older row
  // stands in for it.
  const currentHourRow = rowRule === 'current-hour'
    ? currentHourForecastRow(allForecasts, now)
    : null;
  if (rowRule === 'current-hour' && (!currentHourRow || isFallbackForecastRow(currentHourRow))) {
    return null;
  }
  // FALLBACK rows carry no model wave data, so they are never "right now".
  const forecasts = allForecasts.filter((forecast) => !isFallbackForecastRow(forecast));
  if (forecasts.length === 0) return null;

  const scoreForecast = immediateConditionScorer({ beach, userSkillLevel, boardClasses });
  const bucketAt = currentHourRow ? resolveForecastTime(currentHourRow, beachTz) : now;
  const bucket = findImmediateForecastBucket(forecasts, beachTz, bucketAt, scoreForecast);
  return bucket ? { ...bucket, score: scoreForecast(bucket.forecast) } : null;
}
