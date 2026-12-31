import { lightOffshoreShare, onshoreWindPenaltyPoints } from '@/lib/scoring/wind-direction-points';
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

describe('lightOffshoreShare', () => {
  it('is full near the ideal direction and gone at the edge of the cone', () => {
    expect(lightOffshoreShare(6, OFFSHORE, WEST_FACING)).toBe(1);
    expect(lightOffshoreShare(6, OFFSHORE + 22.5, WEST_FACING)).toBeCloseTo(0.5);
    for (const deg of [OFFSHORE + 30, SIDESHORE, ONSHORE]) expect(lightOffshoreShare(6, deg, WEST_FACING)).toBe(0);
  });

  it('fades out as the wind gets strong', () => {
    expect([10, 12.5, 15, 25].map((mph) => lightOffshoreShare(mph, OFFSHORE, WEST_FACING))).toEqual([1, 0.5, 0, 0]);
  });

  it('is zero when speed, direction or orientation is unknown', () => {
    expect(lightOffshoreShare(null, OFFSHORE, WEST_FACING)).toBe(0);
    expect(lightOffshoreShare(6, null, WEST_FACING)).toBe(0);
    expect(lightOffshoreShare(6, OFFSHORE, {})).toBe(0);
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
    expect(score(10, OFFSHORE + 30).score - score(10, ONSHORE).score).toBe(10);
    expect(score(10, ONSHORE).components.wind).toBeLessThan(score(10, OFFSHORE).components.wind);
  });

  it('rates light offshore above no wind, best in the ideal direction', () => {
    const calm = score(0, OFFSHORE).score;
    for (const mph of [4, 7, 10]) expect(score(mph, OFFSHORE).score).toBe(calm + 5);
    expect(score(7, OFFSHORE + 25).score).toBeLessThan(score(7, OFFSHORE).score);
    expect(score(16, OFFSHORE).score).toBeLessThan(calm);
  });

  it('stays between 0 and 100', () => {
    for (const waveFt of [3, 4, 5, 6]) expect(score(5, OFFSHORE, waveFt).score).toBeLessThanOrEqual(100);
    for (const waveFt of [0.5, 3, 12]) expect(score(30, ONSHORE, waveFt).score).toBeGreaterThanOrEqual(0);
  });
});
