import { resolveTodayHeadline } from '@/lib/services/forecast/today-headline';
import type { WindowSelectorOptions } from '@/lib/services/discovery/window-selector';
import { createRankedWindowDisplay, liveWindowSelection, selectBeachDayWindows, withImmediateDisplayWindow } from '@/lib/services/discovery/window-authority';
import { withCurrentTide } from '@/lib/services/discovery/current-tide';
import { resolveImmediateForecast } from '@/lib/services/discovery/immediate-forecast';
import { date, at, beach, noTidePreference, forecasts, sunTimes, tideSeries, laterTideSeries, laterForecasts, shiftedPipes } from './__fixtures__/pipes-window';

function options(time: string): WindowSelectorOptions & { now: Date } {
  return { beach: noTidePreference, forecasts, userPrefs: null, horizonHours: 24, now: at(time), sunTimesCache: new Map([[beach.id, sunTimes]]) };
}

describe('Pipes with hourly NOAA predictions', () => {
  it.each([
    ...Array.from({ length: 13 }, (_, index) => ({ shift: index * 15, match: false })),
    ...[105, 120, 135, 150, 165, 180].map((shift) => ({ shift, match: true })),
  ])('keeps the supported pass at +$shift minutes (matching afternoon surf $match)', ({ shift, match }) => {
    const grid = shiftedPipes(shift, match);
    const start = new Date(at('12:15').getTime() + shift * 60_000);
    const tideEnd = new Date(at('13:30').getTime() + shift * 60_000);
    // The original 16:00 row is below the rideable tier even with an in-range tide.
    const weakNextRow = !match && tideEnd > at('15:00');
    const end = weakNextRow ? at('15:00') : tideEnd;
    const args = { ...options('11:57'), beach, ...grid };
    const instants = [75, 120, 150].includes(shift)
      ? Array.from({ length: 75 }, (_, minute) => new Date(start.getTime() + minute * 60_000))
      : [start, new Date(tideEnd.getTime() - 60_000)];
    for (const now of [at('11:57'), ...instants]) {
      const best = resolveTodayHeadline({ ...args, now })?.window;
      const scout = selectBeachDayWindows({
        ...args, now, localDate: date, rowLiveness: 'until-next-row', prioritizeActiveWindow: true,
      });
      const tooShortForTrip = now < start && end.getTime() - start.getTime() < 45 * 60_000;
      const expected = tooShortForTrip || now >= end ? { belowFloor: true } : {
        belowFloor: false, score: 41, displayWindowStart: start, displayWindowEnd: end,
        currentConditionsEndStatus: undefined, displayEndReason: weakNextRow ? 'forecast' : 'tide',
      };
      for (const window of [best, scout.bestDayWindow]) {
        expect({
          belowFloor: (window?.score ?? 0) < 40,
          score: window?.score,
          displayWindowStart: window?.displayWindowStart,
          displayWindowEnd: window?.displayWindowEnd,
          currentConditionsEndStatus: window?.currentConditionsEndStatus,
          displayEndReason: window?.displayEndReason,
        }).toMatchObject(expected);
      }
    }
    expect(resolveTodayHeadline({ ...args, now: tideEnd })).toBeNull();
  });

  it.each(['12:30', '13:04', '13:30', '14:37', '14:44'])('names a pass between surf rows when the tide shifts 75 minutes later at %s', (time) => {
    const args = { ...options(time), beach, forecasts: laterForecasts, tideSeries: laterTideSeries };
    const best = resolveTodayHeadline(args);
    const scout = selectBeachDayWindows({ ...args, localDate: date, rowLiveness: 'until-next-row', prioritizeActiveWindow: true });
    for (const window of [best?.window, scout.bestDayWindow]) {
      expect(window).toMatchObject({
        displayWindowStart: at('13:30'), displayWindowEnd: at('14:45'), displayEndReason: 'tide',
        sourceForecast: {
          id: '13:00', forecast_at: at('13:00').toISOString(), wave_height: '1.2 ft', wind_speed: '5 mph',
          tide_height: '2.03 ft', tide_status: 'Falling',
        },
        score: 41,
      });
    }
    expect(laterForecasts[1].tide_height).toBe('4.15108 ft');
  });

  it('drops the shifted pass at the exclusive end', () => {
    expect(resolveTodayHeadline({ ...options('14:45'), beach, forecasts: laterForecasts, tideSeries: laterTideSeries })).toBeNull();
  });

  it('can still join the rows when the prediction lies between samples at 13:00', () => {
    const shifted = tideSeries.map(({ ts, heightFt }) => ({ ts: new Date(Date.parse(ts) + 15 * 60_000).toISOString(), heightFt }));
    const args = { ...options('12:15'), beach, tideSeries: shifted };
    expect(resolveTodayHeadline(args)?.window).toMatchObject({
      displayWindowStart: at('12:30'), displayWindowEnd: at('13:45'), displayEndReason: 'tide',
    });
  });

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

  it.each([
    ['1.2 ft', 'false'], ['1.1 ft', 'false'], ['1.2 ft', 'true'], ['1.1 ft', 'true'],
  ])('keeps the tide pass stable on the daily call and Week Scout for 93 minutes (earlier surf %s, tide swing %s)', (height, flag) => {
    const grid = forecasts.map((row) => row.id === '10:00' ? { ...row, wave_height: height } : row);
    const original = process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED;
    process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = flag;
    try {
      for (let minute = 0; minute < 93; minute++) {
        const now = new Date(at('11:57').getTime() + minute * 60_000);
        const args = { ...options('11:57'), forecasts: grid, now, beach, tideSeries };
        const best = resolveTodayHeadline(args);
        expect(best?.window).toMatchObject({
          displayWindowStart: at('12:15'), displayWindowEnd: at('13:30'), displayEndReason: 'tide',
          sourceForecast: { id: '13:00' },
        });
        const scout = selectBeachDayWindows({
          ...args, localDate: date, rowLiveness: 'until-next-row', prioritizeActiveWindow: true,
        });
        expect(scout.bestDayWindow).toMatchObject({
          displayWindowStart: at('12:15'), displayWindowEnd: at('13:30'), displayEndReason: 'tide',
          sourceForecast: { id: '13:00' },
        });
      }
    } finally {
      if (original == null) delete process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED;
      else process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = original;
    }
  });

  it('uses the curated band with tide swing off only for a current prediction at a beach with an explicit range', () => {
    const original = process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED;
    process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = 'false';
    try {
      const now = at('13:00');
      const grid = forecasts.map((row) => row.id === '13:00' ? { ...row, tide_height: '1.01 ft' } : row);
      const series = [{ ts: now.toISOString(), heightFt: 1.01 }, { ts: at('14:00').toISOString(), heightFt: 0.1 }];
      for (const [spot, samples, expected] of [
        [beach, series, 41], [beach, [], 38], [noTidePreference, series, 38],
      ] as const) {
        const present = withCurrentTide(grid, spot, samples, now);
        const current = resolveImmediateForecast({
          forecasts: present.forecasts, beach: spot, userSkillLevel: 'intermediate', currentTideBand: present.band,
        }, beach.timezone!, now, 'current-hour');
        expect(current?.score).toBe(expected);
      }
    } finally {
      if (original == null) delete process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED;
      else process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = original;
    }
  });

  it.each(['11:57', '12:15', '12:29'])('allows stronger surf on the earlier row to support the pass at %s', (time) => {
    const grid = forecasts.map((row) => row.id === '10:00' ? { ...row, wave_height: '3 ft', swell_1_period: '14s' } : row);
    const best = resolveTodayHeadline({ ...options(time), beach, tideSeries, forecasts: grid });
    expect(best?.window).toMatchObject({ displayWindowStart: at('12:15'), displayWindowEnd: at('13:30') });
  });

  it('does not extend a session over an earlier row with worse surf', () => {
    const grid = forecasts.map((row) => row.id === '10:00' ? { ...row, wave_height: '0.1 ft' } : row);
    const best = resolveTodayHeadline({ ...options('13:04'), beach, tideSeries, forecasts: grid });
    expect(best?.window).toMatchObject({ displayWindowStart: at('13:00'), displayWindowEnd: at('13:30') });
  });

  it('does not name a tide-sensitive end based on sparse data alone', () => {
    expect(resolveTodayHeadline({ ...options('13:04'), beach })?.window.currentConditionsEndStatus).toBe('unknown');
  });

  it('cuts the session at the wind limit before the tide limit', () => {
    const windRows = forecasts.map((row) => row.id === '16:00'
      ? { ...row, wind_direction: 'W', wind_speed: '44 mph' } : row);
    const window = resolveTodayHeadline({ ...options('13:04'), beach, forecasts: windRows, tideSeries })?.window;
    expect(window?.displayWindowEnd).toEqual(at('13:30'));
    expect(window?.currentConditionsEndStatus).toBe('unknown');
    expect(window?.displayEndReason).toBeUndefined();
  });

  it('opens at the first full mark after the rising tide enters range', () => {
    const rising = tideSeries.map((sample) => ({ ...sample, heightFt: sample.ts <= at('13:00').toISOString() ? 0.5 : 1.5 }));
    const window = resolveTodayHeadline({ ...options('13:04'), beach, tideSeries: rising })?.window;
    expect(window).toMatchObject({ displayWindowStart: at('13:15'), displayWindowEnd: at('15:00') });
  });
});

describe('Pipes with the wind and tide rules that ratings share', () => {
  it('names the light offshore morning over the onshore afternoon', () => {
    const grid = forecasts.map((row) => row.id === '10:00' ? { ...row, wind_direction: 'E' } : row);
    const window = resolveTodayHeadline({ ...options('10:15'), forecasts: grid })?.window;
    expect(window?.sourceForecast?.id).toBe('10:00');
    expect(window!.displayWindowEnd!.getTime() - window!.displayWindowStart!.getTime()).toBeLessThanOrEqual(150 * 60_000);
  });

  it('closes the window on the tide range surfers taught, not on the catalog range', () => {
    const learned = { ...beach, preferred_tide_ft_min: -2, preferred_tide_ft_max: 0, learned_conditions: { tide_min_ft: 1, tide_max_ft: 3 } };
    expect(resolveTodayHeadline({ ...options('13:04'), beach: learned, tideSeries })?.window).toMatchObject({
      displayWindowStart: at('12:15'), displayWindowEnd: at('13:30'), displayEndReason: 'tide',
    });
  });

  it('never ends a window on a tide range that only moves the rating', () => {
    const ratingOnly = { ...noTidePreference, learned_conditions: { tide_min_ft: 1, tide_max_ft: 3, tide_rating_only: true } };
    const window = resolveTodayHeadline({ ...options('13:04'), beach: ratingOnly, tideSeries })?.window;
    expect(window).toBeDefined();
    expect(window?.displayEndReason).not.toBe('tide');
  });
});

describe('Pipes clock control on the same grid without a tide limit', () => {
  const noWindLimit = {
    ...noTidePreference, max_wind_any_mph: null, max_wind_onshore_mph: null, wind_onshore_bad_kt: null,
  };

  it.each([
    { speed: '15 mph', limits: true, unknown: true },
    { speed: null, limits: true, unknown: true },
    { speed: '0 mph', limits: true, unknown: false },
    { speed: '12 mph', limits: true, unknown: false },
    { speed: null, limits: false, unknown: true },
    { speed: '15 mph', limits: false, unknown: false },
  ])('checks timing without a bearing at $speed, limits = $limits', ({ speed, limits, unknown }) => {
    const source = { ...forecasts[1], wind_speed: speed, wind_direction: null, wind_direction_deg: null };
    const args = { ...options('13:04'), forecasts: [source], beach: limits ? noTidePreference : noWindLimit };
    const selection = liveWindowSelection(createRankedWindowDisplay(args), args.now, args);
    const window = selection.refineDisplay!({
      start: at('13:00'), end: at('15:00'), sourceForecast: source, score: 51,
      waveHeight: '1.2 ft', wavePeriod: '8s', wind: speed ?? '', tide: 'Falling',
      dataSource: 'OPEN_METEO', confidence: 82, timezone: 'America/Los_Angeles',
    });
    expect(window?.displayWindowEnd).toEqual(at('15:00'));
    expect(window?.currentConditionsEndStatus).toBe(unknown ? 'unknown' : undefined);
    expect(window?.displayEndReason).toBeUndefined();
  });

  it.each(['missing', 'fallback', 'missing wind', 'missing wind without limits'])('withholds a weakening claim when the next model row is %s', (reason) => {
    // The 10:00 model can stand in for the 13:00 hour, but not the 14:00 hour.
    const source = reason === 'missing' ? { ...forecasts[1], forecast_at: at('10:00').toISOString() } : forecasts[1];
    const rows = [source];
    if (reason === 'fallback') rows.push({
      ...source, forecast_at: at('14:00').toISOString(), wave_height: null, data_source: 'FALLBACK',
    });
    if (reason.startsWith('missing wind')) rows.push({
      ...source, forecast_at: at('14:00').toISOString(), wind_source: null, wind_speed: null,
    });
    const args = { ...options('13:15'), forecasts: rows };
    if (reason === 'missing wind without limits') args.beach = noWindLimit;
    const selection = liveWindowSelection(createRankedWindowDisplay(args), args.now, args);
    const refined = selection.refineDisplay!({
      start: at('13:00'), end: at('15:00'), sourceForecast: source, score: 41,
      waveHeight: '1.2 ft', wavePeriod: '8s', wind: '5 mph W', tide: 'Falling',
      dataSource: 'OPEN_METEO', confidence: 82, timezone: 'America/Los_Angeles',
    });
    expect(refined).toMatchObject({
      displayWindowStart: at('13:00'), displayWindowEnd: at('14:00'), currentConditionsEndStatus: 'unknown',
    });
    expect(refined?.currentConditionsEnd).toBeUndefined();
    expect(refined?.displayEndReason).toBeUndefined();
  });

  it.each([true, false])('trims the weak lead and stops at the downgrade with wind known = %s', (known) => {
    const weak = { ...forecasts[0], wave_height: '0.1 ft' };
    const source = known ? forecasts[1] : { ...forecasts[1], wind_speed: null, wind_source: null };
    const rows = [
      weak,
      { ...weak, beach_id: 'other', forecast_at: at('12:00').toISOString() },
      source,
      { ...weak, forecast_at: at('14:00').toISOString() },
    ];
    const args = { ...options('11:45'), forecasts: rows };
    const selection = liveWindowSelection(createRankedWindowDisplay(args), args.now, args);
    const refined = selection.refineDisplay!({
      start: at('10:00'), end: at('16:00'), sourceForecast: source, score: 41,
      waveHeight: '1.2 ft', wavePeriod: '8s', wind: '5 mph W', tide: 'Falling',
      dataSource: 'OPEN_METEO', confidence: 82, timezone: 'America/Los_Angeles',
    });
    expect(refined).toMatchObject({ displayWindowStart: at('12:00'), displayWindowEnd: at('14:00') });
    expect(refined?.displayEndReason).toBe(known ? 'forecast' : undefined);
    expect(refined?.currentConditionsEndStatus).toBe(known ? undefined : 'unknown');
  });

  it('does not attribute an earlier wind cutoff across a three-hour gap to last light', () => {
    const grid = forecasts.map((row) => row.id === '16:00'
      ? { ...row, wind_speed: '5 mph', wind_direction: 'W' }
      : row.id === '19:00' ? { ...row, wind_speed: '33 mph', wind_direction: 'W' } : row);
    const best = resolveTodayHeadline({ ...options('16:08'), forecasts: grid });
    expect(best?.window.displayWindowEnd).toEqual(at('16:45'));
    expect(best?.window.currentConditionsEndStatus).toBe('unknown');
    expect(best?.window.displayEndReason).toBeUndefined();
  });
  it.each(['11:57', '13:00', '13:04', '13:46', '14:37', '14:59'])('keeps the selected surf and band at %s', (time) => {
    const args = options(time);
    const headline = resolveTodayHeadline(args);
    const scout = selectBeachDayWindows({ ...args, localDate: date, rowLiveness: 'until-next-row' });
    expect(headline?.display.forecastAt).toBe(at('13:00').toISOString());
    for (const window of [headline?.window, scout.bestDayWindow]) {
      expect(window?.displayWindowStart).toEqual(at('13:00'));
      expect(window?.displayWindowEnd).toEqual(at('15:00'));
      expect(window?.displayEndReason).toBe('forecast');
      expect(window?.sourceForecast?.id).toBe('13:00');
      expect(window?.wind).toBe('5 mph W');
    }
    const best = headline!.window;
    const now = withImmediateDisplayWindow(best, undefined, best, { now: args.now, todayWindow: best });
    expect(now.currentConditionsEnd).toEqual(time < '13:00' ? undefined : at('15:00'));
  });

  it.each(['15:00', '15:29', '15:30', '15:31', '16:08'])('moves to a different live row only after the band ends at %s', (time) => {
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
      expect(window?.displayWindowEnd).toEqual(at('15:00'));
    }
  });

  it('does not recreate the final band at its exclusive end', () => {
    expect(resolveTodayHeadline(options('17:00'))).toBeNull();
  });
});
