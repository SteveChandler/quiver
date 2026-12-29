import { resolveTodayHeadline } from '@/lib/services/forecast/today-headline';
import type { WindowSelectorOptions } from '@/lib/services/discovery/window-selector';
import { selectBeachDayWindows, withImmediateDisplayWindow } from '@/lib/services/discovery/window-authority';
import { date, at, beach, noTidePreference, forecasts, sunTimes, tideSeries } from './__fixtures__/pipes-window';

function options(time: string): WindowSelectorOptions & { now: Date } {
  return { beach: noTidePreference, forecasts, userPrefs: null, horizonHours: 24, now: at(time), sunTimesCache: new Map([[beach.id, sunTimes]]) };
}

describe('Pipes with hourly NOAA predictions', () => {
  it.each(['13:00', '13:04', '13:29'])('stops at the last full quarter hour before the tide leaves the band at %s', (time) => {
    const args = { ...options(time), beach, tideSeries };
    const headline = resolveTodayHeadline(args);
    const scout = selectBeachDayWindows({ ...args, localDate: date, rowLiveness: 'until-next-row' });
    for (const window of [headline?.window, scout.bestDayWindow]) {
      expect(window?.sourceForecast?.id).toBe('13:00');
      expect(window?.displayWindowStart).toEqual(at('12:15'));
      expect(window?.displayWindowEnd).toEqual(at('13:30'));
      expect(window?.displayEndReason).toBe('tide');
      expect(window?.end).toEqual(at('17:00'));
    }
  });

  it.each(['13:30', '14:37', '15:29', '16:08'])('does not revive the draining reef at %s', (time) => {
    expect(resolveTodayHeadline({ ...options(time), beach, tideSeries })).toBeNull();
  });

  it('keeps the whole tide pass stable each minute as the peak passes', () => {
    for (let minute = 0; minute < 93; minute++) {
      const now = new Date(at('11:57').getTime() + minute * 60_000);
      const best = resolveTodayHeadline({ ...options('11:57'), now, beach, tideSeries });
      expect(best?.window).toMatchObject({ displayWindowStart: at('12:15'), displayWindowEnd: at('13:30') });
    }
  });

  it('does not name a tide-sensitive end based on sparse data alone', () => {
    expect(resolveTodayHeadline({ ...options('13:04'), beach })?.window.currentConditionsEndStatus).toBe('unknown');
  });

  it('cuts the session at the wind limit before the tide limit', () => {
    const windRows = forecasts.map((row) => row.id === '16:00'
      ? { ...row, wind_direction: 'W', wind_speed: '44 mph' } : row);
    const window = resolveTodayHeadline({ ...options('13:04'), beach, forecasts: windRows, tideSeries })?.window;
    expect(window?.displayWindowEnd).toEqual(at('13:30'));
    expect(window?.displayEndReason).toBeUndefined();
  });

  it('opens at the first full mark after the rising tide enters range', () => {
    const rising = tideSeries.map((sample) => ({ ...sample, heightFt: sample.ts <= at('13:00').toISOString() ? 0.5 : 1.5 }));
    const window = resolveTodayHeadline({ ...options('13:04'), beach, tideSeries: rising })?.window;
    expect(window).toMatchObject({ displayWindowStart: at('13:15'), displayWindowEnd: at('15:30') });
  });
});

describe('Pipes clock control on the same grid without a tide limit', () => {
  it.each(['11:57', '13:00', '13:04', '13:46', '14:37', '15:29'])('keeps the selected surf and band at %s', (time) => {
    const args = options(time);
    const headline = resolveTodayHeadline(args);
    const scout = selectBeachDayWindows({ ...args, localDate: date, rowLiveness: 'until-next-row' });
    expect(headline?.display.forecastAt).toBe(at('13:00').toISOString());
    for (const window of [headline?.window, scout.bestDayWindow]) {
      expect(window?.displayWindowStart).toEqual(at('13:00'));
      expect(window?.displayWindowEnd).toEqual(at('15:30'));
      expect(window?.sourceForecast?.id).toBe('13:00');
      expect(window?.wind).toBe('5 mph W');
    }
    const best = headline!.window;
    const now = withImmediateDisplayWindow(best, undefined, best, { now: args.now, todayWindow: best });
    expect(now.currentConditionsEnd).toEqual(time < '13:00' ? undefined : at('15:30'));
  });

  it.each(['15:30', '15:31', '16:08'])('moves to a different live row only after the band ends at %s', (time) => {
    const args = options(time);
    const headline = resolveTodayHeadline(args);
    const scout = selectBeachDayWindows({ ...args, localDate: date, rowLiveness: 'until-next-row' });
    for (const window of [headline?.window, scout.bestDayWindow]) {
      expect(window?.sourceForecast?.id).toBe('16:00');
      expect(window?.displayWindowStart).toEqual(at('16:00'));
      expect(window?.displayWindowEnd).toEqual(at('17:00'));
      expect(window?.displayEndReason).toBe('light');
    }
  });

  it.each(['13:45', '13:46', '15:29', '15:30'])('keeps equal surf on the active row until expiry at %s', (time) => {
    const equalSurf = forecasts.map((row) => row.id === '16:00'
      ? { ...forecasts[1], id: row.id, forecast_at: row.forecast_at }
      : row);
    const args = { ...options(time), forecasts: equalSurf };
    const best = resolveTodayHeadline(args);
    const scout = selectBeachDayWindows({ ...args, localDate: date, rowLiveness: 'until-next-row', prioritizeActiveWindow: true });
    expect(scout.bestDayWindow?.sourceForecast?.id).toBe(time < '15:30' ? '13:00' : '16:00');
    expect(best?.display.forecastAt).toBe(at(time < '15:30' ? '13:00' : '16:00').toISOString());
  });

  it('still responds to a better forecast before the previous band expires', () => {
    const updated = forecasts.map((row) => row.id === '16:00'
      ? { ...row, wave_height: '4.5 ft', wind_direction: 'E', wind_speed: '4 mph', tide_height: '2.1 ft' }
      : row);
    const best = resolveTodayHeadline({ ...options('14:37'), forecasts: updated });
    expect(best?.display.forecastAt).toBe(at('16:00').toISOString());
    expect(best?.window.displayWindowStart).toEqual(at('16:00'));
  });

  it('keeps a lower-rated tide turn three hours away out of the selected session', () => {
    const tideRows = forecasts.map((row) => ({
      ...row,
      wave_height: row.id === '16:00' ? '2 ft' : '3.5 ft',
      wave_period: '12s', wind_speed: '3 mph', wind_direction: 'E',
      tide_height: '2 ft', tide_status: row.id === '13:00' ? 'Slack High' : 'Rising',
    }));
    const args = { ...options('13:46'), beach, forecasts: tideRows, tideSeries: tideSeries.map((sample) => ({ ...sample, heightFt: 2 })) };
    const headline = resolveTodayHeadline(args);
    const scout = selectBeachDayWindows({ ...args, localDate: date, rowLiveness: 'until-next-row' });
    for (const window of [headline?.window, scout.bestDayWindow]) {
      expect(window?.sourceForecast?.id).toBe('13:00');
      expect(window?.score).toBeGreaterThanOrEqual(70);
      expect(window?.displayWindowEnd).toEqual(at('15:30'));
    }
  });

  it('does not recreate the final band at its exclusive end', () => {
    expect(resolveTodayHeadline(options('17:00'))).toBeNull();
  });
});
