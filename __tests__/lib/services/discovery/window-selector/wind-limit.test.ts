import { firstWindLimit } from '@/lib/services/discovery/window-selector/wind-limit';
import type { Beach } from '@/types/database';
import type { EnhancedForecastEntity } from '@/types/forecast';

const at = (minutes: number): Date => new Date(Date.UTC(2026, 11, 24, 21, minutes));
const spot = (overrides: Partial<Beach> = {}): Beach => ({
  wind_offshore_deg: 90,
  wind_offshore_tol_deg: 45,
  max_wind_any_mph: 20,
  max_wind_onshore_mph: 12,
  ...overrides,
} as Beach);

function row(minutes: number, mph: number | null, direction: number | string | null = null): EnhancedForecastEntity {
  return {
    forecast_at: at(minutes).toISOString(),
    wind_speed: mph == null ? null : `${mph} mph`,
    wind_direction_deg: typeof direction === 'number' ? direction : null,
    wind_direction: typeof direction === 'string' ? direction : null,
  } as EnhancedForecastEntity;
}

describe('firstWindLimit', () => {
  it('does not invent a turn through onshore when bearings are opposite', () => {
    expect(firstWindLimit([row(0, 15, 0), row(180, 15, 180)], spot(), at(0), at(140))).toBeNull();
    expect(firstWindLimit([row(0, 15, 0), row(180, 25, 180)], spot(), at(0), at(140))).toEqual(at(90));
  });
  it('uses a bracketing row beyond the end and returns the start if already over', () => {
    const rows = [row(0, 14), row(180, 26)];
    expect(firstWindLimit(rows, spot(), at(20), at(120))).toEqual(at(90));
    expect(firstWindLimit(rows, spot(), at(100), at(120))).toEqual(at(100));
    expect(firstWindLimit(rows, spot(), at(0), at(90))).toBeNull();
  });

  it('uses the earlier onshore limit, with explicit mph preferred over legacy knots', () => {
    const rows = [row(0, 6, 'W'), row(180, 24, 270)];
    expect(firstWindLimit(rows, spot({ wind_onshore_bad_kt: 13 }), at(0), at(180))).toEqual(at(60));
    const legacy = spot({ max_wind_onshore_mph: null, wind_onshore_bad_kt: 10 });
    expect(firstWindLimit([row(0, 11, 'W')], legacy, at(0), at(60))).toBeNull();
    expect(firstWindLimit([row(0, 12, 'W')], legacy, at(0), at(60))).toEqual(at(0));
  });

  it('cuts at the turn from offshore into onshore even at constant speed', () => {
    const rows = [row(0, 15, 90), row(120, 15, 300)];
    expect(firstWindLimit(rows, spot(), at(0), at(120))).toEqual(at(108));
    expect(firstWindLimit(rows, spot(), at(0), at(90))).toBeNull();
  });

  it('takes the short arc across north and detects an onshore interval between two cross-shore readings', () => {
    const rows = [row(0, 16, 350), row(60, 16, 10)];
    const north = spot({ wind_offshore_deg: null, aspect_deg: 0, wind_offshore_tol_deg: 5 });
    expect(firstWindLimit(rows, north, at(0), at(60))).toEqual(at(15));
    expect(firstWindLimit(rows, north, at(30), at(60))).toEqual(at(30));
    expect(firstWindLimit(rows, spot(), at(0), at(60))).toBeNull();
  });

  it('does not infer a limit or orientation from missing spot data', () => {
    const rows = [row(0, 30, 'W')];
    expect(firstWindLimit(rows, spot({ max_wind_any_mph: null, max_wind_onshore_mph: null }), at(0), at(60))).toBeNull();
    expect(firstWindLimit(rows, spot({ max_wind_any_mph: null, wind_offshore_deg: null }), at(0), at(60))).toBeNull();
    expect(firstWindLimit([row(0, 18)], spot(), at(0), at(60))).toBeNull();
  });

  it('counts a new reading inside a sparse window without interpolating across a long gap', () => {
    const rows = [row(0, 10), row(181, 30)];
    expect(firstWindLimit(rows, spot(), at(0), at(181))).toBeNull();
    expect(firstWindLimit(rows, spot(), at(10), at(182))).toEqual(at(181));
    expect(firstWindLimit(rows, spot(), at(182), at(220))).toBeNull();
  });

  it('does not bridge a missing speed or a default wind reading', () => {
    const rows = [row(0, 10), row(60, null), { ...row(90, 25), wind_source: null }, row(120, 28)];
    expect(firstWindLimit(rows, spot(), at(0), at(180))).toEqual(at(120));
    expect(firstWindLimit([row(0, 10), row(60, null), row(120, 28)], spot(), at(0), at(120))).toBeNull();
  });

  it('requires both bearings to interpolate an onshore wind but still uses an explicit onshore reading', () => {
    const rows = [row(0, 16), row(60, 16, 'W')];
    expect(firstWindLimit(rows, spot(), at(10), at(90))).toEqual(at(60));
    expect(firstWindLimit(rows, spot(), at(60), at(90))).toEqual(at(60));
  });

  it('ignores gusts and allows steady wind exactly at the limit', () => {
    const rows = [{ ...row(0, 12, 'W'), wind_gust: '28 mph' }, row(60, 12, 'W')];
    expect(firstWindLimit(rows, spot(), at(0), at(120))).toBeNull();
  });
});
