import { resolveTideBand, TIDE_BAND_TOLERANCE_FT } from '@/lib/domains/scoring/tide-swing';
import { parseFiniteNumberOrNull } from '@/lib/utils/number-parsing';
import type { Beach } from '@/types/database';
import type { WindowSelectorOptions } from './types';
import { firstWindLimit } from './wind-limit';

const HOUR_MS = 3_600_000;

export function beachTideBand(beach: Beach): ReturnType<typeof resolveTideBand> {
  const min = beach.preferred_tide_ft_min;
  const max = beach.preferred_tide_ft_max;
  if (min == null || max == null || !(min < max)) return null;
  return resolveTideBand({ minHeightFt: min, maxHeightFt: max, explicitRange: true });
}

type TidePoint = [time: number, height: number];
type TideBand = NonNullable<ReturnType<typeof resolveTideBand>>;
type Interval = { start: number; end: number };
type ConditionWindow = { start: Date; end: Date; reason?: 'tide' | 'wind' };

/** Intersect each hourly segment with the beach range. Never join across a gap or excursion. */
function tideIntervals(points: TidePoint[], band: TideBand): Interval[] {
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
    if (previous && previous.end === start) previous.end = end;
    else intervals.push({ start, end });
  }
  return intervals;
}

/** A three-hour chord can miss an entire tide turn. Only name an end backed by hourly data. */
export function createConditionLimit({
  beach, forecasts, tideSeries,
}: Pick<WindowSelectorOptions, 'beach' | 'forecasts' | 'tideSeries'>): (start: Date, end: Date) => ConditionWindow | null {
  const rows = forecasts.filter((row) => row.beach_id === beach.id && Number.isFinite(Date.parse(row.forecast_at)))
    .sort((a, b) => Date.parse(a.forecast_at) - Date.parse(b.forecast_at));
  const band = beachTideBand(beach);
  const heights = new Map<number, number>();
  if (band) {
    for (const row of rows) {
      if (row.raw_forecast?.hourly_bridge?.tide_source === 'row_lerp') continue;
      const height = parseFiniteNumberOrNull(row.tide_height);
      if (height != null) heights.set(Date.parse(row.forecast_at), height);
    }
    for (const { ts, heightFt } of tideSeries ?? []) {
      const time = Date.parse(ts);
      if (Number.isFinite(time) && Number.isFinite(heightFt)) heights.set(time, heightFt);
    }
  }
  const intervals = band ? tideIntervals([...heights].sort(([a], [b]) => a - b), band) : null;
  return (start, end) => {
    const interval = intervals?.find((segment) => segment.end > start.getTime() && segment.start < end.getTime());
    if (intervals && !interval) return null;
    const from = interval ? new Date(Math.max(interval.start, start.getTime())) : start;
    const until = interval ? new Date(Math.min(interval.end, end.getTime())) : end;
    const windEnd = firstWindLimit(rows, beach, from, until);
    if (windEnd) return windEnd <= from ? null : { start: from, end: windEnd, reason: 'wind' };
    return { start: from, end: until, ...(until < end ? { reason: 'tide' as const } : {}) };
  };
}
