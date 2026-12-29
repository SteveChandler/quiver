import { TIDE_BAND_TOLERANCE_FT } from '@/lib/domains/scoring/tide-swing';
import type { ScoringDecisionEffect } from '@/lib/domains/scoring/types';
import { currentHourForecastRow } from '@/lib/services/current-conditions/current-row';
import type { TideSeriesSample } from '@/lib/services/tide-series-loader';
import { SCORE_THRESHOLDS } from '@/lib/utils/score-color-utils';
import type { Beach } from '@/types/database';
import type { EnhancedForecastEntity } from '@/types/forecast';
import { beachTideBand } from './window-selector/condition-limit';

const HOUR_MS = 3_600_000;
export const CURRENT_TIDE_SKIP = 'current_tide_outside_band';
export type CurrentTideSkip = ScoringDecisionEffect & { verdictCeiling: number };

type Point = { time: number; height: number };

/** The prediction at this instant, without extrapolating or crossing a missing hour. */
function tideAt(series: readonly TideSeriesSample[], now: number): { height: number; rate: number | null } | null {
  let before: Point | undefined;
  let after: Point | undefined;
  let exact: number | undefined;
  for (const { ts, heightFt: height } of series) {
    const time = Date.parse(ts);
    if (!Number.isFinite(height) || !Number.isFinite(time) || Math.abs(now - time) > HOUR_MS) continue;
    if (time === now) exact = height;
    if (time < now && (!before || time > before.time)) before = { time, height };
    if (time > now && (!after || time < after.time)) after = { time, height };
  }
  if (exact != null) {
    const rate = after ? (after.height - exact) * HOUR_MS / (after.time - now)
      : before ? (exact - before.height) * HOUR_MS / (now - before.time) : null;
    return { height: exact, rate };
  }
  if (!before || !after || after.time - before.time > HOUR_MS) return null;
  const rate = (after.height - before.height) / (after.time - before.time);
  return { height: before.height + rate * (now - before.time), rate: rate * HOUR_MS };
}

/** Keep the grid used to rank sessions intact. Only the present rating uses the tide at request time. */
export function withCurrentTide(
  forecasts: EnhancedForecastEntity[],
  beach: Beach,
  series: readonly TideSeriesSample[] | undefined,
  now: Date,
): { forecasts: EnhancedForecastEntity[]; skip: CurrentTideSkip | null } {
  const band = beachTideBand(beach);
  const tide = band && series ? tideAt(series, now.getTime()) : null;
  const row = tide && currentHourForecastRow(forecasts, now);
  if (!band || !tide || !row) return { forecasts, skip: null };

  // Compare before rounding for display. A quarter foot beyond either edge still qualifies.
  const { height, rate } = tide;
  const side = height < band.minFt - TIDE_BAND_TOLERANCE_FT ? 'low'
    : height > band.maxFt + TIDE_BAND_TOLERANCE_FT ? 'high' : null;
  const current = {
    ...row,
    tide_height: `${height.toFixed(2)} ft`,
    tide_status: rate == null || rate === 0 ? 'Unknown' : rate > 0 ? 'Rising' : 'Falling',
    tide_rate_ft_per_hour: rate,
  };
  return {
    forecasts: forecasts.map((forecast) => forecast === row ? current : forecast),
    skip: side ? {
      code: CURRENT_TIDE_SKIP,
      severity: 'material',
      verdictCeiling: SCORE_THRESHOLDS.RIDEABLE - 1,
      message: `Tide is too ${side} for this spot right now.`,
    } : null,
  };
}
