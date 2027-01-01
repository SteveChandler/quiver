import { normalizeAngle, resolveWindDirection } from '@/lib/alerts/degree-utils';
import { createSpotProfile } from '@/lib/domains/spot-profile';
import { getDirectionDegrees, parseWindSpeedOrNull } from '@/lib/utils/number-parsing';
import type { Beach } from '@/types/database';
import type { EnhancedForecastEntity } from '@/types/forecast';

const MAX_GAP_MS = 3 * 60 * 60 * 1000;

function signedTurn(from: number, to: number): number {
  return normalizeAngle(to - from + 180) - 180;
}

function configured(value: number | null): boolean {
  return value != null && Number.isFinite(value) && value >= 0;
}

export function windLimitUnknown(row: EnhancedForecastEntity, beach: Beach): boolean {
  // Missing wind is not evidence of calm, even at a break without a local limit.
  const speed = row.wind_source === null ? null : parseWindSpeedOrNull(row.wind_speed);
  if (speed == null || speed < 0) return true;
  const onshore = configured(beach.max_wind_onshore_mph ?? beach.wind_onshore_bad_kt);
  // A calm or light wind cannot exceed the onshore limit at any bearing.
  if (!onshore || getDirectionDegrees(row.wind_direction_deg, row.wind_direction) != null) return false;
  return speed > createSpotProfile(beach).windThresholds.maxOnshoreMph;
}

/** First sustained-wind limit crossing in [start, end), using adjacent time-sorted rows. */
export function firstWindLimit(
  rows: readonly EnhancedForecastEntity[],
  beach: Beach,
  start: Date,
  end: Date,
): Date | null {
  const hasAny = configured(beach.max_wind_any_mph);
  const hasOnshore = configured(beach.max_wind_onshore_mph ?? beach.wind_onshore_bad_kt);
  if (!(start < end) || (!hasAny && !hasOnshore)) return null;

  // The profile converts legacy knots to mph. Its generic scoring defaults are not spot limits.
  const { maxAnyMph, maxOnshoreMph, offshoreDeg, offshoreToleranceDeg } = createSpotProfile(beach).windThresholds;
  const exceeds = (speed: number, direction: number | null): boolean =>
    (hasAny && speed > maxAnyMph) ||
    (hasOnshore && speed > maxOnshoreMph && direction != null &&
      resolveWindDirection(direction, offshoreDeg, offshoreToleranceDeg, beach.aspect_deg) === 'onshore');

  let prev: { at: number; speed: number; direction: number | null } | null = null;
  for (const row of rows) {
    const at = Date.parse(row.forecast_at);
    const speed = row.wind_source === null ? null : parseWindSpeedOrNull(row.wind_speed);
    if (!Number.isFinite(at) || speed == null || speed < 0) {
      prev = null;
      continue;
    }

    const direction = getDirectionDegrees(row.wind_direction_deg, row.wind_direction);
    const left = prev;
    prev = { at, speed, direction };
    if (at < start.getTime()) continue;
    const gap = left ? at - left.at : 0;
    if (left && gap > 0 && gap <= MAX_GAP_MS) {
      const from = Math.max(0, (start.getTime() - left.at) / gap);
      const to = Math.min(1, (end.getTime() - left.at) / gap);
      const rise = speed - left.speed;
      const delta = left.direction != null && direction != null ? signedTurn(left.direction, direction) : null;
      // Opposite bearings give no evidence for either direction of rotation.
      const turn = delta != null && Math.abs(delta) !== 180 ? delta : null;

      // The limit can change at a speed crossing or at either edge of a wind cone.
      // Test between edges too: both endpoint winds can be cross-shore.
      const cuts: number[] = [];
      if (rise !== 0) {
        if (hasAny) cuts.push((maxAnyMph - left.speed) / rise);
        if (hasOnshore) cuts.push((maxOnshoreMph - left.speed) / rise);
      }
      if (hasOnshore && turn && left.direction != null && offshoreDeg != null) {
        for (const center of [offshoreDeg, beach.aspect_deg ?? offshoreDeg + 180]) {
          for (const edge of [center - offshoreToleranceDeg, center + offshoreToleranceDeg]) {
            cuts.push(signedTurn(left.direction, edge) / turn);
          }
        }
      }
      const inside = cuts.filter(t => t > from && t < to).sort((a, b) => a - b);
      const points = [from, ...inside, to];
      for (let i = 0; i < points.length - 1; i++) {
        const t = points[i];
        for (const probe of [t, (t + points[i + 1]) / 2]) {
          const bearing = turn != null && left.direction != null ? left.direction + turn * probe : null;
          if (exceeds(left.speed + rise * probe, bearing)) {
            return new Date(Math.round(left.at + gap * t));
          }
        }
      }
    }
    if (at >= end.getTime()) break;
    if (exceeds(speed, direction)) return new Date(at);
  }
  return null;
}
