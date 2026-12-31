import { onshoreWindPenaltyPoints } from '@/lib/scoring/onshore-wind-penalty';
import { nativeScoreInputsFromForecast, scoreNativeConditionBreakdown } from '@/lib/scoring/native-condition-score';
import type { EnhancedForecastEntity } from '@/types/forecast';

const WEST_FACING = { wind_offshore_deg: 90, wind_offshore_tol_deg: 30 };
const OFFSHORE = 90;
const SIDESHORE = 180;
const ONSHORE = 270;

describe('onshoreWindPenaltyPoints', () => {
  it('leaves calm and offshore wind alone', () => {
    for (const deg of [OFFSHORE, SIDESHORE, ONSHORE]) expect(onshoreWindPenaltyPoints(5, deg, WEST_FACING)).toBe(0);
    for (const mph of [8, 15, 25]) expect(onshoreWindPenaltyPoints(mph, OFFSHORE + 30, WEST_FACING)).toBe(0);
  });

  it('grows with speed and with angle, up to a cap', () => {
    const bySpeed = [6, 8, 10, 15, 20, 30].map((mph) => onshoreWindPenaltyPoints(mph, ONSHORE, WEST_FACING));
    expect(bySpeed).toEqual([2, 6, 10, 20, 30, 30]);
    const sideshore = onshoreWindPenaltyPoints(10, SIDESHORE, WEST_FACING);
    expect(sideshore).toBeGreaterThan(0);
    expect(sideshore).toBeLessThan(10);
  });

  it('reads the facing direction when no offshore bearing is stored', () => {
    expect(onshoreWindPenaltyPoints(10, 270, { aspect_deg: 270 })).toBe(10);
    expect(onshoreWindPenaltyPoints(10, 90, { aspect_deg: 270 })).toBe(0);
  });

  it('is zero when speed, direction or orientation is unknown', () => {
    expect(onshoreWindPenaltyPoints(null, ONSHORE, WEST_FACING)).toBe(0);
    expect(onshoreWindPenaltyPoints(15, null, WEST_FACING)).toBe(0);
    expect(onshoreWindPenaltyPoints(15, ONSHORE, {})).toBe(0);
    expect(onshoreWindPenaltyPoints(15, ONSHORE, null)).toBe(0);
  });
});

describe('displayed score', () => {
  const row = (mph: number, deg: number, waveFt = 3): EnhancedForecastEntity => ({
    wave_height: `${waveFt} ft`, swell_1_period: '9s', wind_speed: `${mph} mph`, wind_direction_deg: deg,
    tide_height: '2.5 ft', tide_status: 'Rising',
  }) as EnhancedForecastEntity;
  const score = (...args: Parameters<typeof row>) =>
    scoreNativeConditionBreakdown(nativeScoreInputsFromForecast(row(...args), null, WEST_FACING), 'intermediate');

  it('takes the penalty off onshore wind and shows it in the wind part', () => {
    expect(score(10, OFFSHORE).score - score(10, ONSHORE).score).toBe(10);
    expect(score(10, ONSHORE).components.wind).toBeLessThan(score(10, OFFSHORE).components.wind);
  });

  it('never goes below zero', () => {
    for (const waveFt of [0.5, 3, 12]) expect(score(30, ONSHORE, waveFt).score).toBeGreaterThanOrEqual(0);
  });
});
