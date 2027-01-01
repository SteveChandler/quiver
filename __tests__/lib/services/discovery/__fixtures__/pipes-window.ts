import type { Beach } from '@/types/database';
import type { EnhancedForecastEntity } from '@/types/forecast';

export const date = '2026-12-24';
export const at = (time: string): Date => new Date(`${date}T${time}:00-08:00`);
export const beach = {
  id: 'pipes', name: 'Pipes', lat: 33.0257, lon: -117.288029,
  timezone: 'America/Los_Angeles', break_type: 'reef', skill_level: 'intermediate',
  preferred_tide_ft_min: 1, preferred_tide_ft_max: 3, preferred_tide_direction: 'rising',
  aspect_deg: 248, wind_offshore_deg: 68, wind_offshore_tol_deg: 45, wind_onshore_bad_kt: 8, max_wind_onshore_mph: 12,
  max_wind_any_mph: 20, swell_window_min_deg: 140, swell_window_max_deg: 0,
  swell_window_center_deg: 250, swell_window_halfwidth_deg: 110,
} as Beach;

// Pipes, Dec 24 PST. The local snapshot had no sun_times row for this day.
// The 10:00 wind was E. It sits at the edge of the offshore cone here, where direction adds and takes
// nothing, so these cases stay about tide and time. pipes-window.test.ts covers the real E wind.
export const forecasts = [
  ['10:00', '9s',  '1.2 ft', '9s',  '0.6 ft', '17s', '5 mph',  'ESE', '7 ft',   'Falling'],
  ['13:00', '8s',  '1 ft',   '8s',  '0.7 ft', '17s', '5 mph',  'W',  '1.8 ft', 'Falling'],
  ['16:00', '16s', '1 ft',   '10s', '0.8 ft', '16s', '10 mph', 'NW', '-1 ft',  'Rising'],
  ['19:00', '15s', '0.9 ft', '15s', '0.9 ft', '10s', '5 mph',  'NW', '1.9 ft', 'Rising'],
].map(([time, wave_period, swell_1_height, swell_1_period, swell_2_height, swell_2_period,
  wind_speed, wind_direction, tide_height, tide_status]) => ({
  id: time, beach_id: beach.id, forecast_at: at(time).toISOString(),
  wave_height: '1.2 ft', wave_period, wave_direction: 'WNW',
  swell_1_height, swell_1_period, swell_1_direction: 'WNW',
  swell_2_height, swell_2_period, swell_2_direction: 'WNW',
  wind_speed, wind_direction, tide_height, tide_status, confidence_score: 82, data_source: 'OPEN_METEO',
} as EnhancedForecastEntity));

// Hourly NOAA predictions from the local tide_forecasts table, in feet.
export const tideSeries = [7.01444, 5.54134, 3.68766, 1.7979, 0.226378, -0.74147, -0.961286, -0.452756, 0.610236, 1.94554]
  .map((heightFt, index) => ({ ts: at(`${index + 10}:00`).toISOString(), heightFt }));

// Move only the tide. Keep the wave rows on the clock, including a missing tide before the first prediction.
export function shiftedPipes(minutes: number, matchAfternoonSurf = false): { forecasts: EnhancedForecastEntity[]; tideSeries: typeof tideSeries } {
  const samples = tideSeries.map(({ ts, heightFt }) => ({
    ts: new Date(Date.parse(ts) + minutes * 60_000).toISOString(), heightFt,
  }));
  const rows = forecasts.map((row) => {
    const hour = (Date.parse(row.forecast_at) - Date.parse(samples[0].ts)) / 3_600_000;
    if (hour < 0) return { ...row, tide_height: null, tide_status: null, tide_rate_ft_per_hour: null };
    const index = Math.min(Math.floor(hour), samples.length - 2);
    const rate = samples[index + 1].heightFt - samples[index].heightFt;
    const height = samples[index].heightFt + (hour - index) * rate;
    const surf = matchAfternoonSurf && row.id === '16:00' ? forecasts[1] : row;
    return {
      ...surf, id: row.id, forecast_at: row.forecast_at,
      tide_height: `${Number(height.toFixed(7))} ft`, tide_status: rate < 0 ? 'Falling' : 'Rising',
      tide_rate_ft_per_hour: Number(rate.toFixed(6)),
    };
  });
  return { forecasts: rows, tideSeries: samples };
}

export const { forecasts: laterForecasts, tideSeries: laterTideSeries } = shiftedPipes(75);

// Control for the clock-only regression. No site-specific tide cutoff.
export const noTidePreference = { ...beach, preferred_tide_ft_min: null, preferred_tide_ft_max: null };

// SunCalc at local noon. The local sun_times snapshot ends on Nov 28.
export const sunTimes = {
  sunrises: [new Date('2026-12-24T14:50:54.024Z')],
  sunsets: [new Date('2026-12-25T00:49:06.120Z')],
};
