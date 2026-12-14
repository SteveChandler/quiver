/**
 * Dominant swell partition picker.
 *
 * Single source of truth for "which of the three NOAA partitions
 * (swell_1 / swell_2 / wind_wave) defines the surf right now?"
 *
 * Selection rule: tallest height wins; on ties (within 20% of max
 * height) the longer-period component wins, since surfers feel longer
 * periods more strongly even at similar heights.
 *
 * Both `lib/services/forecast/forecast-builder.ts` (which writes
 * `wave_period` / `wave_direction` to `enhanced_forecasts`) and
 * `lib/domains/scoring/discovery-adapter.ts` (which builds the
 * scoring snapshot) consume this helper so the dominant identity
 * stays consistent across the pipeline.
 */

import { getDirectionDegrees } from '@/lib/utils/number-parsing';

export interface SwellPartition {
  readonly height: number;
  readonly period: number;
  readonly direction: number;
}

type DominantSource = 'swell_1' | 'swell_2' | 'wind_wave';

interface DominantSwell extends SwellPartition {
  readonly source: DominantSource;
}

export interface SwellPartitions {
  readonly swell_1: SwellPartition | null;
  readonly swell_2: SwellPartition | null;
  readonly wind_wave: SwellPartition | null;
}

/** Within this fraction of max height, longer period wins the tiebreak. */
const HEIGHT_TIEBREAK_FRACTION = 0.8;

function isMaterial(p: SwellPartition | null): p is SwellPartition {
  return p != null && p.height > 0 && p.period > 0;
}

/**
 * Pick the dominant partition from a set of swell components.
 * Returns `null` when no partition has a positive height + period.
 */
export function pickDominantSwell(parts: SwellPartitions): DominantSwell | null {
  const candidates: DominantSwell[] = [];

  if (isMaterial(parts.swell_1)) candidates.push({ ...parts.swell_1, source: 'swell_1' });
  if (isMaterial(parts.swell_2)) candidates.push({ ...parts.swell_2, source: 'swell_2' });
  if (isMaterial(parts.wind_wave)) candidates.push({ ...parts.wind_wave, source: 'wind_wave' });

  if (candidates.length === 0) return null;

  const maxHeight = Math.max(...candidates.map((c) => c.height));
  const sorted = candidates
    .filter((c) => c.height >= maxHeight * HEIGHT_TIEBREAK_FRACTION)
    .sort((a, b) => b.period - a.period);

  return sorted[0];
}

/** The stored partition columns `rowSwellPartitions` reads. A select that feeds it needs all nine. */
export const SWELL_PARTITION_COLUMNS = [
  'swell_1_height', 'swell_1_period', 'swell_1_direction',
  'swell_2_height', 'swell_2_period', 'swell_2_direction',
  'wind_wave_height', 'wind_wave_period', 'wind_wave_direction',
] as const;

type PartitionValue = string | number | null | undefined;

export type RowSwellPartitionFields = Partial<
  Record<(typeof SWELL_PARTITION_COLUMNS)[number], PartitionValue>
>;

/**
 * Parse one stored partition. Returns `null` when height, period, OR direction
 * is missing: a partition without a known direction can't be scored or shown
 * geometrically, and fabricating one would invent a phantom W swell.
 */
function parseRowPartition(
  height: PartitionValue,
  period: PartitionValue,
  direction: PartitionValue,
): SwellPartition | null {
  if (height == null || height === '' || period == null || period === '') return null;
  const h = parseFloat(String(height));
  const p = parseFloat(String(period).replace('s', ''));
  if (!Number.isFinite(h) || !Number.isFinite(p) || h <= 0 || p <= 0) return null;
  const cardinal = typeof direction === 'string' ? direction : null;
  const d = getDirectionDegrees(direction ?? null, cardinal);
  if (d == null) return null;
  return { height: h, period: p, direction: d };
}

/**
 * A stored forecast row's three partitions, parsed the one way the scoring
 * snapshot and the display swell both read them.
 */
export function rowSwellPartitions(row: RowSwellPartitionFields | null | undefined): SwellPartitions {
  return {
    swell_1: parseRowPartition(row?.swell_1_height, row?.swell_1_period, row?.swell_1_direction),
    swell_2: parseRowPartition(row?.swell_2_height, row?.swell_2_period, row?.swell_2_direction),
    wind_wave: parseRowPartition(row?.wind_wave_height, row?.wind_wave_period, row?.wind_wave_direction),
  };
}
