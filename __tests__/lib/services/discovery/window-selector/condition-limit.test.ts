import { createConditionLimit } from '@/lib/services/discovery/window-selector/condition-limit';
import type { TideSeriesSample } from '@/lib/services/tide-series-loader';
import type { EnhancedForecastEntity } from '@/types/forecast';
import { at, beach, forecasts, noTidePreference, tideSeries } from '../__fixtures__/pipes-window';

function tide(time: string, heightFt: number): TideSeriesSample {
  return { ts: at(time).toISOString(), heightFt };
}

function row(time: string, tideHeight: string | null, wind = '5 mph'): EnhancedForecastEntity {
  return { ...forecasts[1], forecast_at: at(time).toISOString(), tide_height: tideHeight, wind_speed: wind };
}

describe('createConditionLimit', () => {
  it('uses the hourly Pipes predictions over rounded rows as the tide falls through 0.75 ft', () => {
    const limit = createConditionLimit({ beach, forecasts, tideSeries });
    const cutoff = limit(at('13:00'), at('15:30'));
    expect(Math.abs(cutoff!.end.getTime() - at('13:40').getTime())).toBeLessThan(1000);
    expect(limit(at('13:45'), at('15:30'))).toBeNull();
  });

  it('withholds a precise end on a three-hour grid, including synthetic hourly rows', () => {
    const bridge = { from: forecasts[1].forecast_at, to: forecasts[2].forecast_at, t: 1 / 3, tide_source: 'row_lerp' as const };
    const synthetic = { ...row('14:00', '1.5 ft'), raw_forecast: { hourly_bridge: bridge } };
    for (const grid of [forecasts, [...forecasts, synthetic]]) {
      expect(createConditionLimit({ beach, forecasts: grid })(at('13:00'), at('15:30'))?.unknownEnd).toBe(true);
    }
  });

  it('catches a rising excursion between two in-band rows and allows later reentry', () => {
    const limit = createConditionLimit({
      beach,
      forecasts: [row('13:00', '2.5 ft'), row('16:00', '2.5 ft')],
      tideSeries: [tide('15:00', 4), tide('14:00', 3)],
    });
    expect(limit(at('13:00'), at('16:00'))?.end).toEqual(at('14:15'));
    expect(limit(at('14:30'), at('16:00'))?.start).toEqual(at('15:30'));
    expect(limit(at('15:45'), at('16:00'))?.end).toEqual(at('16:00'));
  });

  it('does not mistake interpolated wind for independent hourly forecasts', () => {
    const bridge = { from: forecasts[1].forecast_at, to: forecasts[2].forecast_at, t: 1 / 3, tide_source: 'row_lerp' as const };
    const first = row('13:00', null, '8 mph');
    const high = row('14:00', null, '16 mph');
    const crossing = (next: EnhancedForecastEntity) =>
      createConditionLimit({ beach: noTidePreference, forecasts: [first, next] })(at('13:00'), at('14:00'));
    expect(crossing(high)).toMatchObject({ reason: 'wind', end: at('13:30') });
    const inferred = crossing({ ...high, raw_forecast: { hourly_bridge: bridge } });
    expect(inferred?.unknownEnd).toBe(true);
    expect(inferred?.reason).toBeUndefined();
  });

  it('allows the exact tolerance edges without extrapolating a rise past the last prediction', () => {
    const limit = createConditionLimit({
      beach, forecasts: [], tideSeries: [tide('13:00', 0.75), tide('14:00', 2), tide('15:00', 3.25)],
    });
    expect(limit(at('13:00'), at('16:00'))?.end).toEqual(at('15:00'));
  });

  it('ignores invalid samples and other beaches, and never bridges a gap longer than three hours', () => {
    const limit = createConditionLimit({
      beach,
      forecasts: [
        row('16:01', '-1 ft'),
        row('15:00', 'unknown'),
        { ...row('14:00', '8 ft', '23 mph'), beach_id: 'elsewhere' },
        row('13:00', '2 ft'),
      ],
      tideSeries: [{ ts: 'invalid', heightFt: 8 }, tide('14:00', Number.NaN)],
    });
    expect(limit(at('13:00'), at('16:00'))?.unknownEnd).toBe(true);
    expect(limit(at('13:00'), at('17:00'))?.unknownEnd).toBe(true);
  });

  it.each([
    ['wind', '20 mph', '13:20'],
    ['tide', '14 mph', '13:30'],
  ])('uses the earlier cutoff when %s limits a window', (reason, wind, expected) => {
    const limit = createConditionLimit({
      beach,
      forecasts: [row('13:00', '1.25 ft', '8 mph'), row('14:00', '0.25 ft', wind)],
    });
    expect(limit(at('13:00'), at('14:00'))).toMatchObject({ end: at(expected), reason });
  });

  it('skips missing, inverted and any-tide bands without disabling wind limits', () => {
    for (const spot of [
      noTidePreference,
      { ...beach, preferred_tide_ft_min: 4 },
      { ...beach, preferred_tide_ft_min: -2, preferred_tide_ft_max: 8 },
    ]) {
      const limit = createConditionLimit({
        beach: spot, forecasts: [row('13:00', '9 ft', '8 mph'), row('14:00', '9 ft', '16 mph')],
      });
      expect(limit(at('13:00'), at('14:00'))?.end).toEqual(at('13:30'));
    }
  });
});
