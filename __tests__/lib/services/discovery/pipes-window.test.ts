import { resolveTodayHeadline } from '@/lib/services/forecast/today-headline';
import type { WindowSelectorOptions } from '@/lib/services/discovery/window-selector';
import { selectBeachDayWindows, withImmediateDisplayWindow } from '@/lib/services/discovery/window-authority';
import { date, at, beach, forecasts } from './__fixtures__/pipes-window';

function options(time: string): WindowSelectorOptions & { now: Date } {
  return { beach, forecasts, userPrefs: null, horizonHours: 24, now: at(time) };
}

describe('Pipes on an unchanged three-hour forecast', () => {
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
      expect(window?.displayWindowEnd).toEqual(at('17:45'));
    }
  });

  it.each(['13:45', '13:46', '15:29', '15:30'])('keeps equal surf on the active row until expiry at %s', (time) => {
    const equalSurf = forecasts.map((row) => row.id === '16:00'
      ? { ...forecasts[1], id: row.id, forecast_at: row.forecast_at }
      : row);
    const best = resolveTodayHeadline({ ...options(time), forecasts: equalSurf });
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
    const args = { ...options('13:46'), forecasts: tideRows };
    const headline = resolveTodayHeadline(args);
    const scout = selectBeachDayWindows({ ...args, localDate: date, rowLiveness: 'until-next-row' });
    for (const window of [headline?.window, scout.bestDayWindow]) {
      expect(window?.sourceForecast?.id).toBe('13:00');
      expect(window?.score).toBeGreaterThanOrEqual(70);
      expect(window?.displayWindowEnd).toEqual(at('15:30'));
    }
  });

  it('does not recreate the final band at its exclusive end', () => {
    expect(resolveTodayHeadline(options('17:45'))).toBeNull();
  });
});
