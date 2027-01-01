import { resolveTideBand, TIDE_BAND_TOLERANCE_FT } from '@/lib/domains/scoring/tide-swing';
import { preferredTideRangeFt } from '@/lib/domains/shared/learned-conditions';
import { isFallbackForecastRow } from '@/lib/utils/forecast-row-source';
import { parseFiniteNumberOrNull, parseWindSpeedOrNull } from '@/lib/utils/number-parsing';
import type { Beach } from '@/types/database';
import type { EnhancedForecastEntity } from '@/types/forecast';
import type { WindowSelectorOptions } from './types';
import { conditionScoreTier, scoreWindowConditionScore } from './window-scorer';
import { firstWindLimit } from './wind-limit';

const HOUR_MS = 3_600_000;

export function beachTideBand(beach: Parameters<typeof preferredTideRangeFt>[0]): ReturnType<typeof resolveTideBand> {
  const { minFt: min, maxFt: max } = preferredTideRangeFt(beach);
  if (min == null || max == null || !(min < max)) return null;
  return resolveTideBand({ minHeightFt: min, maxHeightFt: max, explicitRange: true });
}

type TidePoint = [time: number, height: number];
type TideBand = NonNullable<ReturnType<typeof resolveTideBand>>;
type Interval = { start: number; end: number; exits: boolean };
type ConditionWindow = { start: Date; end: Date; reason?: 'tide' | 'wind'; unknownEnd?: boolean };
export type ConditionLimitOptions = Pick<WindowSelectorOptions,
  'beach' | 'forecasts' | 'tideSeries' | 'userSkillLevel' | 'rideabilityBand' | 'boardClasses'>;

/** Intersect each hourly segment with the beach range. Never join across a gap or excursion. */
export function tideIntervals(points: TidePoint[], band: TideBand): Interval[] {
  const low = band.minFt - TIDE_BAND_TOLERANCE_FT;
  const high = band.maxFt + TIDE_BAND_TOLERANCE_FT;
  const intervals: Interval[] = [];
  for (let i = 1; i < points.length; i++) {
    const [from, height] = points[i - 1];
    const [to, target] = points[i];
    if (to - from > HOUR_MS || Math.min(height, target) > high || Math.max(height, target) < low) continue;
    const crossing = (edge: number): number => from + (edge - height) * (to - from) / (target - height);
    const start = height < low ? crossing(low) : height > high ? crossing(high) : from;
    const end = target < low ? crossing(low) : target > high ? crossing(high) : to;
    if (start >= end) continue;
    const previous = intervals[intervals.length - 1];
    const exits = target < low || target > high;
    if (previous && previous.end === start) {
      previous.end = end;
      previous.exits = exits;
    } else intervals.push({ start, end, exits });
  }
  return intervals;
}

/** A three-hour chord can miss an entire tide turn. Only name an end backed by hourly data. */
export function createConditionLimit(options: ConditionLimitOptions, maxPassMs?: number): (start: Date, end: Date) => ConditionWindow | null {
  const { beach, forecasts, tideSeries, userSkillLevel, rideabilityBand, boardClasses } = options;
  const rows = forecasts.filter((row) => row.beach_id === beach.id && Number.isFinite(Date.parse(row.forecast_at)))
    .sort((a, b) => Date.parse(a.forecast_at) - Date.parse(b.forecast_at));
  const band = beachTideBand(beach);
  const heights = new Map<number, number>();
  const confirmed = new Set<number>();
  if (band) {
    for (const { ts, heightFt } of tideSeries ?? []) {
      const time = Date.parse(ts);
      if (!Number.isFinite(time) || !Number.isFinite(heightFt)) continue;
      heights.set(time, heightFt);
      confirmed.add(time);
    }
    // A rounded surf row between two hourly predictions can invent a second tide crossing.
    const predictions = [...heights].sort(([a], [b]) => a - b);
    let next = 0;
    for (const row of rows) {
      const time = Date.parse(row.forecast_at);
      if (confirmed.has(time)) continue;
      while (next < predictions.length && predictions[next][0] < time) next++;
      const before = predictions[next - 1];
      const after = predictions[next];
      if (before && after && after[0] - before[0] <= HOUR_MS) {
        const fraction = (time - before[0]) / (after[0] - before[0]);
        heights.set(time, before[1] + fraction * (after[1] - before[1]));
        confirmed.add(time);
        continue;
      }
      if (row.raw_forecast?.hourly_bridge?.tide_source === 'row_lerp') continue;
      const height = parseFiniteNumberOrNull(row.tide_height);
      if (height != null) heights.set(time, height);
    }
  }
  const points = [...heights].sort(([a], [b]) => a - b);
  const intervals = band ? tideIntervals(points, band) : null;
  // Compare surf at the same in-range tide. The earlier row's own tide can be hours outside the pass.
  const canJoin = (previous: EnhancedForecastEntity, current: EnhancedForecastEntity): boolean => {
    if ([previous, current].some((row) => isFallbackForecastRow(row) || row.wind_source === null ||
      parseWindSpeedOrNull(row.wind_speed) == null || parseFiniteNumberOrNull(row.wave_height) == null)) return false;
    const time = Date.parse(current.forecast_at);
    const height = heights.get(time);
    if (height == null) return false;
    const confirmedBand = confirmed.has(time) ? band : null;
    const tier = (row: EnhancedForecastEntity): number => conditionScoreTier(scoreWindowConditionScore({
      ...row, tide_height: `${height} ft`, tide_status: current.tide_status, tide_rate_ft_per_hour: current.tide_rate_ft_per_hour,
    }, beach, userSkillLevel, rideabilityBand, boardClasses, confirmedBand));
    const required = tier(current);
    return required > 0 && tier(previous) >= required;
  };
  return (start, end) => {
    const interval = intervals?.find((segment) => segment.end > start.getTime() && segment.start < end.getTime());
    if (intervals && !interval) {
      const known = points.some(([time], i) => i > 0 && start.getTime() < time && end.getTime() > points[i - 1][0] &&
        time - points[i - 1][0] <= HOUR_MS);
      if (known) return null;
      if (firstWindLimit(rows, beach, start, end)?.getTime() === start.getTime()) return null;
      return { start, end, unknownEnd: true };
    }
    // A short tide pass can straddle the break between two three-hour rows.
    // Keep it together only when the preceding surf and wind also support it.
    let from = interval ? new Date(Math.max(interval.start, start.getTime())) : start;
    const until = interval ? new Date(Math.min(interval.end, end.getTime())) : end;
    if (interval?.exits && interval.end - interval.start <= (maxPassMs ?? end.getTime() - start.getTime())) {
      const index = rows.findIndex((row) => Date.parse(row.forecast_at) > interval.start);
      const previous = rows[index - 1];
      const entry = new Date(interval.start);
      if (previous) {
        const anchor = new Date(rows[index].forecast_at);
        const previousTime = Date.parse(previous.forecast_at);
        const atAnchor = anchor.getTime() === start.getTime() && interval.end < end.getTime();
        const firstFragment = previousTime === start.getTime() && end <= anchor && start < entry;
        if ((atAnchor || firstFragment) && anchor.getTime() < interval.end && anchor.getTime() - previousTime <= 3 * HOUR_MS &&
            !firstWindLimit(rows, beach, entry, anchor) && canJoin(previous, rows[index])) {
          // The stronger earlier row must not replace the whole pass with just its opening minutes.
          if (firstFragment) return null;
          from = entry;
        }
      }
    }
    const windEnd = firstWindLimit(rows, beach, from, until);
    if (windEnd) {
      if (windEnd <= from) return null;
      const next = rows.findIndex((row) => Date.parse(row.forecast_at) >= windEnd.getTime());
      const precise = next > 0 && !rows[next].raw_forecast?.hourly_bridge && !rows[next - 1].raw_forecast?.hourly_bridge &&
        Date.parse(rows[next].forecast_at) - Date.parse(rows[next - 1].forecast_at) <= HOUR_MS;
      // Keep a conservative ranking bound, but a three-hour wind change has no reliable surf clock.
      return precise ? { start: from, end: windEnd, reason: 'wind' } : { start: from, end: windEnd, unknownEnd: true };
    }
    if (until < end && !interval?.exits) return { start: from, end: until, unknownEnd: true };
    return { start: from, end: until, ...(until < end ? { reason: 'tide' as const } : {}) };
  };
}
