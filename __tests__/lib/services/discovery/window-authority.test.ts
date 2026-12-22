import {
  DISPLAY_WINDOW_MINUTES,
  WINDOW_AUTHORITY_MAX_WINDOWS,
  createRankedWindowDisplay,
  deriveDisplayWindow,
  selectBeachDayWindows,
  withDisplayWindow,
  withImmediateDisplayWindow,
} from '@/lib/services/discovery/window-authority';
import { selectBestWindows } from '@/lib/services/discovery/window-selector';
import { resolveImmediateForecast } from '@/lib/services/discovery/immediate-forecast';
import type { Beach } from '@/types/database';
import type { EnhancedForecastEntity } from '@/types/forecast';
import type { PersonalizedForecastWindow } from '@/types/personalization';

const timezone = 'America/Los_Angeles';
const beach = { id: 'beach-1', name: 'Ocean Beach', timezone } as Beach;

function forecast(id: string, forecastAt: string): EnhancedForecastEntity {
  return { id, beach_id: beach.id, forecast_at: forecastAt } as EnhancedForecastEntity;
}

function window(
  start: string,
  end: string,
  peakTime?: string,
): PersonalizedForecastWindow {
  return {
    start: new Date(start),
    end: new Date(end),
    peakTime: peakTime ? new Date(peakTime) : undefined,
    tide: 'Rising',
    wind: '5 mph W',
    waveHeight: '3 ft',
    wavePeriod: '12s',
    dataSource: 'CDIP',
    confidence: 85,
    timezone,
  };
}

describe('withDisplayWindow', () => {
  it('builds a 150-minute band around an in-window peak and respects daylight and raw bounds', () => {
    const sourceForecast = forecast('source', '2026-09-09T13:00:00.000Z');
    const rawWindow = {
      ...window(
        '2026-09-09T12:00:00.000Z',
        '2026-09-09T17:00:00.000Z',
        '2026-09-09T13:30:00.000Z',
      ),
      sourceForecast,
    };

    const result = withDisplayWindow(rawWindow);

    expect(result).not.toBe(rawWindow);
    expect(result.displayWindowStart.toISOString()).toBe('2026-09-09T13:00:00.000Z');
    expect(result.displayWindowEnd.toISOString()).toBe('2026-09-09T15:30:00.000Z');
    expect((result.displayWindowEnd.getTime() - result.displayWindowStart.getTime()) / 60_000)
      .toBe(DISPLAY_WINDOW_MINUTES);
    expect(result.sourceForecast).toBe(sourceForecast);
  });

  it('uses raw bounds for a window no longer than 150 minutes that contains its peak', () => {
    const rawWindow = window(
      '2026-09-09T15:00:00.000Z',
      '2026-09-09T17:00:00.000Z',
      '2026-09-09T16:00:00.000Z',
    );

    const result = withDisplayWindow(rawWindow);

    expect(result.displayWindowStart).toBe(rawWindow.start);
    expect(result.displayWindowEnd).toBe(rawWindow.end);
  });

  it('replaces an out-of-window peak with the raw window midpoint', () => {
    const rawWindow = window(
      '2026-09-09T15:00:00.000Z',
      '2026-09-09T18:00:00.000Z',
      '2026-09-09T12:00:00.000Z',
    );

    const result = withDisplayWindow(rawWindow);

    expect(result.peakTime.toISOString()).toBe('2026-09-09T16:30:00.000Z');
    expect(result.displayWindowStart.getTime()).toBeGreaterThanOrEqual(rawWindow.start.getTime());
    expect(result.displayWindowEnd.getTime()).toBeLessThanOrEqual(rawWindow.end.getTime());
  });
});

describe('display window last light', () => {
  // Sep 30 in San Diego: sunrise 06:36 PDT, sunset 18:38 PDT, so last light is 18:58 PDT.
  const sunTimes = {
    sunrises: [new Date('2026-09-30T13:36:00.000Z')],
    sunsets: [new Date('2026-10-01T01:38:00.000Z')],
  };
  const LAST_LIGHT = '2026-10-01T01:58:00.000Z';

  it('re-clamps the end to last light after the band is shifted forward to the raw start', () => {
    const rawWindow = window(
      '2026-10-01T00:00:00.000Z', // 17:00 PDT
      '2026-10-01T03:00:00.000Z', // 20:00 PDT
      '2026-10-01T00:00:00.000Z',
    );

    const withoutSun = withDisplayWindow(rawWindow);
    const withSun = withDisplayWindow(rawWindow, sunTimes);

    // Without sun times the 18:00 fallback band shifts to 17:00-19:30.
    expect(withoutSun.displayWindowEnd.toISOString()).toBe('2026-10-01T02:30:00.000Z');
    expect(withSun.displayWindowStart.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(withSun.displayWindowEnd.toISOString()).toBe(LAST_LIGHT);
    expect(withSun.end).toBe(rawWindow.end);
  });

  it('clamps a short raw window that runs past last light', () => {
    const result = deriveDisplayWindow({
      rawStart: new Date('2026-10-01T00:30:00.000Z'), // 17:30 PDT
      rawEnd: new Date('2026-10-01T02:30:00.000Z'), // 19:30 PDT
      peak: new Date('2026-10-01T01:00:00.000Z'), // 18:00 PDT
      timezone,
      sunTimes,
    });

    expect(result.start.toISOString()).toBe('2026-10-01T00:30:00.000Z');
    expect(result.end.toISOString()).toBe(LAST_LIGHT);
  });

  it('keeps a dark peak unclamped so Now is never gated by the clock', () => {
    const rawWindow = window(
      '2026-10-01T03:00:00.000Z', // 20:00 PDT
      '2026-10-01T06:00:00.000Z', // 23:00 PDT
      '2026-10-01T03:00:00.000Z',
    );

    const result = withDisplayWindow(rawWindow, sunTimes);

    expect(result.displayWindowStart.toISOString()).toBe('2026-10-01T03:00:00.000Z');
    expect(result.displayWindowEnd.toISOString()).toBe('2026-10-01T05:30:00.000Z');
  });

  it('does not clamp on the 18:00 fallback when no sunset is known for the peak day', () => {
    const otherDay = {
      sunrises: [new Date('2026-10-01T13:37:00.000Z')],
      sunsets: [new Date('2026-10-02T01:36:00.000Z')],
    };
    const rawWindow = window(
      '2026-10-01T00:00:00.000Z',
      '2026-10-01T03:00:00.000Z',
      '2026-10-01T00:00:00.000Z',
    );

    const result = withDisplayWindow(rawWindow, otherDay);

    expect(result.displayWindowEnd.toISOString()).toBe('2026-10-01T02:30:00.000Z');
  });

  it('leaves a window that already ends before last light untouched', () => {
    const rawWindow = window(
      '2026-10-01T00:00:00.000Z', // 17:00 PDT
      '2026-10-01T01:30:00.000Z', // 18:30 PDT
      '2026-10-01T00:30:00.000Z',
    );

    const result = withDisplayWindow(rawWindow, sunTimes);

    expect(result.displayWindowStart).toBe(rawWindow.start);
    expect(result.displayWindowEnd).toBe(rawWindow.end);
  });
});

describe('withDisplayWindow with a display source', () => {
  // Sep 30 in San Diego: last light is 18:58 PDT (01:58Z).
  const sunTimes = {
    sunrises: [new Date('2026-09-30T13:36:00.000Z')],
    sunsets: [new Date('2026-10-01T01:38:00.000Z')],
  };
  const LAST_LIGHT = '2026-10-01T01:58:00.000Z';
  // A NOW window: the 08:00 bucket that contains the request instant, peaking at it.
  const now = window(
    '2026-09-30T15:00:00.000Z', // 08:00 PDT
    '2026-09-30T21:00:00.000Z', // 14:00 PDT, extended through supported rows
    '2026-09-30T17:27:00.000Z', // 10:27 PDT
  );
  // The 11:00 row the scoped call anchors on.
  const anchor = window(
    '2026-09-30T18:00:00.000Z',
    '2026-09-30T21:00:00.000Z',
    '2026-09-30T18:00:00.000Z',
  );

  it('keeps the band end fixed as the request instant moves inside the bucket', () => {
    const ends = ['17:27', '17:56', '18:40'].map((time) => {
      const moved = { ...now, peakTime: new Date(`2026-09-30T${time}:00.000Z`) };
      return withDisplayWindow(moved, sunTimes, anchor).displayWindowEnd.toISOString();
    });

    expect(new Set(ends)).toEqual(new Set(['2026-09-30T20:30:00.000Z']));
    // The same instants on their own peak slide with the clock.
    expect(withDisplayWindow(now, sunTimes).displayWindowEnd.toISOString())
      .toBe('2026-09-30T18:42:00.000Z');
  });

  it('equals the band the anchor row presents on its own', () => {
    const anchored = withDisplayWindow(now, sunTimes, anchor);
    const scoped = withDisplayWindow(anchor, sunTimes);

    expect(anchored.displayWindowStart).toEqual(scoped.displayWindowStart);
    expect(anchored.displayWindowEnd).toEqual(scoped.displayWindowEnd);
  });

  it('keeps the window raw bounds and peak', () => {
    const result = withDisplayWindow(now, sunTimes, anchor);

    expect(result.start).toBe(now.start);
    expect(result.end).toBe(now.end);
    expect(result.peakTime).toBe(now.peakTime);
  });

  it('ends at last light when the anchored band would run past it', () => {
    const eveningNow = window(
      '2026-09-30T21:00:00.000Z', // 14:00 PDT
      '2026-10-01T03:00:00.000Z', // 20:00 PDT
      '2026-10-01T00:20:00.000Z', // 17:20 PDT
    );
    const eveningAnchor = window(
      '2026-10-01T00:00:00.000Z', // 17:00 PDT
      '2026-10-01T03:00:00.000Z',
      '2026-10-01T00:00:00.000Z',
    );

    const result = withDisplayWindow(eveningNow, sunTimes, eveningAnchor);

    expect(result.displayWindowStart.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(result.displayWindowEnd.toISOString()).toBe(LAST_LIGHT);
  });

  it('falls back to the light-clamped band on the window when the anchor row starts after last light', () => {
    const duskNow = window(
      '2026-10-01T00:00:00.000Z', // 17:00 PDT
      '2026-10-01T03:00:00.000Z', // 20:00 PDT
      '2026-10-01T01:40:00.000Z', // 18:40 PDT, before last light
    );
    const darkAnchor = window(
      '2026-10-01T03:00:00.000Z', // 20:00 PDT
      '2026-10-01T06:00:00.000Z',
      '2026-10-01T03:00:00.000Z',
    );

    const result = withDisplayWindow(duskNow, sunTimes, darkAnchor);

    expect(result.displayWindowEnd.toISOString()).toBe(LAST_LIGHT);
    expect(result.displayWindowEnd.getTime()).toBeGreaterThan(result.displayWindowStart.getTime());
  });

  it('keeps a dark anchor band unclamped when the window is itself dark', () => {
    const nightNow = window(
      '2026-10-01T03:00:00.000Z', // 20:00 PDT
      '2026-10-01T06:00:00.000Z',
      '2026-10-01T03:20:00.000Z', // 20:20 PDT, after last light
    );
    const nightAnchor = window(
      '2026-10-01T03:00:00.000Z',
      '2026-10-01T06:00:00.000Z',
      '2026-10-01T03:00:00.000Z',
    );

    const result = withDisplayWindow(nightNow, sunTimes, nightAnchor);

    expect(result.displayWindowStart.toISOString()).toBe('2026-10-01T03:00:00.000Z');
    expect(result.displayWindowEnd.toISOString()).toBe('2026-10-01T05:30:00.000Z');
  });
});

describe('selectBeachDayWindows', () => {
  const requestedDayRows = [
    forecast('morning', '2026-09-09T15:00:00.000Z'),
    forecast('midday', '2026-09-09T19:00:00.000Z'),
  ];
  const otherDayRow = forecast('tomorrow', '2026-09-10T15:00:00.000Z');

  it('runs one selector for the local day and assigns only the top window per daypart', () => {
    const ranked = [
      window('2026-09-09T14:00:00.000Z', '2026-09-09T17:00:00.000Z', '2026-09-09T15:00:00.000Z'),
      window('2026-09-09T15:00:00.000Z', '2026-09-09T18:00:00.000Z', '2026-09-09T16:00:00.000Z'),
      window('2026-09-09T18:00:00.000Z', '2026-09-09T21:00:00.000Z', '2026-09-09T19:00:00.000Z'),
    ];
    const selectWindows = jest.fn(() => ranked);

    const result = selectBeachDayWindows({
      beach,
      forecasts: [...requestedDayRows, otherDayRow],
      userPrefs: null,
      localDate: '2026-09-09',
      selectWindows: selectWindows as unknown as typeof selectBestWindows,
    });

    expect(selectWindows).toHaveBeenCalledTimes(1);
    expect(selectWindows).toHaveBeenCalledWith(expect.objectContaining({
      beach,
      forecasts: requestedDayRows,
      maxWindows: WINDOW_AUTHORITY_MAX_WINDOWS,
    }));
    expect(result.bestDayWindow).toBe(result.dayparts.morning);
    expect(result.dayparts.morning).toMatchObject({
      ...ranked[0],
      displayWindowStart: new Date('2026-09-09T14:00:00.000Z'),
      displayWindowEnd: new Date('2026-09-09T16:30:00.000Z'),
    });
    expect(result.dayparts.midday).toMatchObject({
      ...ranked[2],
      displayWindowStart: new Date('2026-09-09T18:00:00.000Z'),
      displayWindowEnd: new Date('2026-09-09T20:30:00.000Z'),
    });
    expect(result.dayparts.evening).toBeNull();
  });

  it('does not call the selector when the local day has no rows', () => {
    const selectWindows = jest.fn(() => []);

    const result = selectBeachDayWindows({
      beach,
      forecasts: [otherDayRow],
      userPrefs: null,
      localDate: '2026-09-09',
      selectWindows: selectWindows as unknown as typeof selectBestWindows,
    });

    expect(selectWindows).not.toHaveBeenCalled();
    expect(result).toEqual({
      bestDayWindow: null,
      dayparts: { morning: null, midday: null, evening: null },
    });
  });

  it('reuses one grouping per list across days and regroups a list that grew', () => {
    const selectWindows = jest.fn().mockReturnValue([]);
    const rows = [
      forecast('d8-late', '2026-09-09T06:00:00Z'),
      forecast('d9-early', '2026-09-09T14:00:00Z'),
      forecast('d9-late', '2026-09-10T02:00:00Z'),
      forecast('d10', '2026-09-10T15:00:00Z'),
    ];
    const rowsFor = (localDate: string) => {
      selectWindows.mockClear();
      selectBeachDayWindows({
        beach,
        forecasts: rows,
        userPrefs: null,
        localDate,
        selectWindows: selectWindows as unknown as typeof selectBestWindows,
      });
      return selectWindows.mock.calls[0]?.[0].forecasts.map((row: EnhancedForecastEntity) => row.id);
    };

    expect(rowsFor('2026-09-08')).toEqual(['d8-late']);
    expect(rowsFor('2026-09-09')).toEqual(['d9-early', 'd9-late']);
    rows.push(forecast('d9-added', '2026-09-10T03:00:00Z'));
    expect(rowsFor('2026-09-09')).toEqual(['d9-early', 'd9-late', 'd9-added']);
    expect(rowsFor('2026-09-10')).toEqual(['d10']);
  });
});

describe('withImmediateDisplayWindow (quiver#728)', () => {
  // Sep 30 in San Diego: last light is 18:58 PDT (01:58Z).
  const sunTimes = {
    sunrises: [new Date('2026-09-30T13:36:00.000Z')],
    sunsets: [new Date('2026-10-01T01:38:00.000Z')],
  };
  const LAST_LIGHT = '2026-10-01T01:58:00.000Z';
  const nowAt = '2026-09-30T18:40:00.000Z'; // 11:40 PDT

  it('ends where the same-band rows end, not at the 150-minute band', () => {
    // The 11:00 anchor row's run holds through the 14:00 row and turns at 17:00.
    const anchor = window('2026-09-30T18:00:00.000Z', '2026-10-01T00:00:00.000Z', '2026-09-30T18:00:00.000Z');
    const now = { ...anchor, peakTime: new Date(nowAt) };

    const banded = withDisplayWindow(now, sunTimes, anchor);
    const result = withImmediateDisplayWindow(now, sunTimes, anchor);

    expect(banded.displayWindowEnd.toISOString()).toBe('2026-09-30T20:30:00.000Z');
    expect(result.displayWindowStart).toEqual(banded.displayWindowStart);
    expect(result.displayWindowEnd.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    // NOW keeps the countdown in displayWindowEnd and names it in the additive field too.
    expect(result.currentConditionsEnd).toEqual(result.displayWindowEnd);
    expect(result.start).toBe(now.start);
    expect(result.end).toBe(now.end);
  });

  it('never runs past last light while the window is lit', () => {
    const anchor = window('2026-09-30T18:00:00.000Z', '2026-10-01T06:00:00.000Z', '2026-09-30T18:00:00.000Z');
    const now = { ...anchor, peakTime: new Date(nowAt) };

    expect(withImmediateDisplayWindow(now, sunTimes, anchor).displayWindowEnd.toISOString()).toBe(LAST_LIGHT);
  });

  it('keeps the band when the run is no longer than the band', () => {
    const anchor = window('2026-09-30T18:00:00.000Z', '2026-09-30T20:00:00.000Z', '2026-09-30T18:00:00.000Z');
    const now = { ...anchor, peakTime: new Date(nowAt) };

    const banded = withDisplayWindow(now, sunTimes, anchor);
    expect(withImmediateDisplayWindow(now, sunTimes, anchor))
      .toEqual({ ...banded, currentConditionsEnd: banded.displayWindowEnd });
  });

  it('reads the anchor row run, so NOW and the scoped call name one end', () => {
    const anchor = window('2026-09-30T18:00:00.000Z', '2026-10-01T00:00:00.000Z', '2026-09-30T18:00:00.000Z');
    const now = window('2026-09-30T15:00:00.000Z', '2026-10-01T00:00:00.000Z', nowAt);

    expect(withImmediateDisplayWindow(now, sunTimes, anchor).displayWindowEnd)
      .toEqual(withImmediateDisplayWindow(anchor, sunTimes).displayWindowEnd);
  });

  it("ends at the anchor row run end even when the NOW window's own run ends later", () => {
    // The NOW run started on a fair row and holds to 23:00; the better anchor run turns at 17:00.
    const anchor = window('2026-09-30T18:00:00.000Z', '2026-10-01T00:00:00.000Z', '2026-09-30T18:00:00.000Z');
    const now = window('2026-09-30T15:00:00.000Z', '2026-10-01T06:00:00.000Z', nowAt);

    const result = withImmediateDisplayWindow(now, sunTimes, anchor);

    expect(result.displayWindowEnd.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(result.end).toBe(now.end);
  });
});

describe('withImmediateDisplayWindow end status (quiver#1834)', () => {
  const localAt = (hour: number): string => new Date(Date.UTC(2026, 8, 30, hour + 7)).toISOString();
  const sunTimes = {
    sunrises: [new Date('2026-09-30T13:36:00.000Z')],
    sunsets: [new Date('2026-10-01T01:38:00.000Z')],
  };
  const row = (hour: number, score: number): EnhancedForecastEntity => ({
    id: `row-${hour}`, beach_id: beach.id, forecast_at: localAt(hour),
    wave_height: String(1 + (score - (score >= 52 ? 52 : 7)) / 18),
    wave_period: score >= 52 ? '13s' : '0s',
    wind_speed: score >= 52 ? '0' : '14', wind_direction: 'E',
    confidence_score: 82, data_source: 'NOAA_NWS',
  } as EnhancedForecastEntity);
  const run = (hours: number[], scores: number[], stored?: EnhancedForecastEntity[], rawEnd = 13,
    now = new Date(Date.parse(localAt(10)) + 20 * 60_000)) => {
    const forecasts = hours.map((hour, i) => row(hour, scores[i]));
    const slot = window(localAt(10), localAt(rawEnd), localAt(10));
    return withImmediateDisplayWindow(
      { ...slot, peakTime: now }, sunTimes, slot, { forecasts, storedForecasts: stored, beach, now },
    );
  };

  it('never turns a sparse 3h grid into an exact end', () => {
    const result = run([7, 10, 13, 16], [75, 75, 40, 40]);
    expect(result.currentConditionsEndStatus).toBe('unknown');
    // Legacy band and raw timestamps are untouched.
    expect(result.displayWindowEnd.toISOString()).toBe(localAt(13));
    expect(result.end.toISOString()).toBe(localAt(13));
  });

  it('keeps a genuine hourly quality boundary at 11:00', () => {
    const result = run([8, 9, 10, 11, 12], [75, 75, 75, 40, 40], undefined, 11);
    expect(result.currentConditionsEndStatus).toBeUndefined();
    expect(result.currentConditionsEnd?.toISOString()).toBe(localAt(11));
  });

  it('keeps the shared 11:00 boundary across refresh with both complete grids', () => {
    const storedForecasts = [row(9, 75), row(10, 75), row(11, 40), row(12, 40)];
    const forecasts = [...storedForecasts];
    const slot = window(localAt(10), localAt(11), localAt(10));
    for (const minute of [12, 42]) {
      const now = new Date(Date.parse(localAt(10)) + minute * 60_000);
      const result = withImmediateDisplayWindow(slot, sunTimes, slot, { forecasts, storedForecasts, beach, now });
      expect(result.currentConditionsEndStatus).toBeUndefined();
      expect(result.currentConditionsEnd?.toISOString()).toBe(localAt(11));
    }
  });

  it('keeps a supported hourly run longer than 150 minutes', () => {
    const result = run([8, 9, 10, 11, 12, 13, 14, 15], [75, 75, 75, 75, 75, 75, 75, 40], undefined, 15);
    expect(result.currentConditionsEnd?.toISOString()).toBe(localAt(15));
    expect(result.currentConditionsEndStatus).toBeUndefined();
  });

  it('is unknown when the run reaches the last row with no boundary row (tail)', () => {
    const result = run([9, 10, 11, 12], [75, 75, 75, 75], undefined, 13);
    expect(result.currentConditionsEndStatus).toBe('unknown');
  });

  it('cannot claim 13:00 across a stored gap if an actual 11:00 row has missing wind', () => {
    const stored = [10, 13].map((hour) => row(hour, 75));
    const forecasts = [row(10, 75), { ...row(11, 75), wind_speed: null }, row(12, 75), row(13, 75)];
    const slot = window(localAt(10), localAt(13), localAt(10));
    const now = new Date(Date.parse(localAt(10)) + 12 * 60_000);
    for (const storedForecasts of [stored, forecasts]) {
      const result = withImmediateDisplayWindow(slot, sunTimes, slot, { forecasts, storedForecasts, beach, now });
      expect(result.currentConditionsEndStatus).toBe('unknown');
      }
  });

  it('withholds a 13:00 claim when complete hourly grids disagree on an 11:00 deterioration', () => {
    const storedForecasts = [row(10, 75), row(11, 75), row(12, 75), row(13, 40)];
    const forecasts = [row(10, 75), row(11, 40), row(12, 75), row(13, 40)];
    const slot = window(localAt(10), localAt(13), localAt(10));
    const now = new Date(Date.parse(localAt(10)) + 12 * 60_000);
    const agreed = withImmediateDisplayWindow(slot, sunTimes, slot, { forecasts: [...storedForecasts], storedForecasts, beach, now });
    expect(agreed.currentConditionsEnd?.toISOString()).toBe(localAt(13));
    expect(agreed.currentConditionsEndStatus).toBeUndefined();
    const result = withImmediateDisplayWindow(slot, sunTimes, slot, { forecasts, storedForecasts, beach, now });
    expect(result.currentConditionsEnd?.toISOString()).toBe(localAt(13)); // unchanged legacy value
    expect(result.currentConditionsEndStatus).toBe('unknown'); // hourly scorer sees the earlier drop
  });

  it('does not promise a countdown for a closest hour whose actual row starts in the future', () => {
    const forecasts = [row(10, 75), row(11, 75), row(12, 40)];
    const now = new Date(Date.parse(localAt(10)) + 12 * 60_000);
    forecasts[0].forecast_at = new Date(Date.parse(localAt(10)) + 30 * 60_000).toISOString();
    const slot = window(forecasts[0].forecast_at, localAt(12), forecasts[0].forecast_at);
    const result = withImmediateDisplayWindow(slot, sunTimes, slot, { forecasts, beach, now });
    expect(result.currentConditionsEndStatus).toBe('unknown');
  });

  it('is unknown when stored rows are sparse even if the selection grid is hourly', () => {
    const stored = [7, 10, 13, 16].map((hour) => row(hour, 75));
    const result = run([8, 9, 10, 11, 12, 13], [75, 75, 75, 75, 40, 40], stored);
    expect(result.currentConditionsEndStatus).toBe('unknown');
  });
});

describe('createRankedWindowDisplay current conditions end', () => {
  // Sep 30 in San Diego (PDT, UTC-7): last light is 18:58 PDT (01:58Z).
  const sunTimes = {
    sunrises: [new Date('2026-09-30T13:36:00.000Z')],
    sunsets: [new Date('2026-10-01T01:38:00.000Z')],
  };
  const sunTimesCache = new Map([[beach.id, sunTimes]]);
  const localAt = (hour: number): string => new Date(Date.UTC(2026, 8, 30, hour + 7)).toISOString();

  // The daypart fixture's recipe: real condition scores without tides.
  function scoredRow(hour: number, score: number, forecastAt = localAt(hour)): EnhancedForecastEntity {
    return {
      id: `row-${hour}`, beach_id: beach.id, forecast_at: forecastAt,
      wave_height: String(1 + (score - (score >= 52 ? 52 : 7)) / 18),
      wave_period: score >= 52 ? '13s' : '0s',
      wind_speed: score >= 52 ? '0' : '14', wind_direction: 'E',
      confidence_score: 82, data_source: 'NOAA_NWS',
    } as EnhancedForecastEntity;
  }

  it('keeps the band and names the earlier current conditions end separately', () => {
    // 07:00 and 08:00 rate GOOD, 09:00 drops below RIDEABLE, the GOOD peak is at 10:00.
    // (This recipe rates 55 and 90 GOOD, 52 FAIR, 60 and 75 EPIC, 40 below RIDEABLE.)
    const scores: Record<number, number> = { 6: 60, 7: 55, 8: 55, 9: 40, 10: 90, 11: 75 };
    const forecasts = Array.from({ length: 14 }, (_, i) => scoredRow(i + 5, scores[i + 5] ?? 40));
    const now = new Date('2026-09-30T14:10:00.000Z'); // 07:10 PDT
    const run = resolveImmediateForecast({ forecasts, beach }, timezone, now, 'current-hour');
    expect(run?.end.toISOString()).toBe(localAt(9));
    const slot = window(localAt(6), localAt(12), localAt(10));
    // The peak-centred band is 08:45-11:15; the run ends at 09:00, before the peak.
    const band = withDisplayWindow(slot, sunTimes);
    expect(band.displayWindowStart.toISOString()).toBe('2026-09-30T15:45:00.000Z');
    expect(band.displayWindowEnd.toISOString()).toBe('2026-09-30T18:15:00.000Z');

    const result = createRankedWindowDisplay({ forecasts, beach, now, sunTimesCache })(slot);

    expect(result.displayWindowStart).toEqual(band.displayWindowStart);
    expect(result.displayWindowEnd).toEqual(band.displayWindowEnd);
    expect(result.currentConditionsEnd?.toISOString()).toBe(localAt(9));
    expect(result).toMatchObject({ start: slot.start, end: slot.end, peakTime: slot.peakTime });
  });

  it('keeps the band of a current window whose run lasts past the peak', () => {
    const scores: Record<number, number> = { 6: 60, 7: 75, 8: 75, 9: 75, 10: 75, 11: 75 };
    const forecasts = Array.from({ length: 14 }, (_, i) => scoredRow(i + 5, scores[i + 5] ?? 40));
    const now = new Date('2026-09-30T14:10:00.000Z'); // 07:10 PDT
    const slot = window(localAt(6), localAt(12), localAt(10));
    const band = withDisplayWindow(slot, sunTimes);

    const result = createRankedWindowDisplay({ forecasts, beach, now, sunTimesCache })(slot);

    expect(result.displayWindowStart).toEqual(band.displayWindowStart);
    expect(result.displayWindowEnd).toEqual(band.displayWindowEnd);
    expect(result.currentConditionsEnd?.toISOString()).toBe(localAt(12));
  });

  it('leaves out the current conditions end when the current run is a lower tier than the window it rates', () => {
    // The morning slot peaked GOOD at 07:00; from 09:00 the current rows are FAIR until 14:00.
    const scores: Record<number, number> = { 6: 52, 7: 55, 8: 55, 9: 52, 10: 52, 11: 52, 12: 52, 13: 52 };
    const forecasts = Array.from({ length: 14 }, (_, i) => scoredRow(i + 5, scores[i + 5] ?? 40));
    const now = new Date('2026-09-30T16:10:00.000Z'); // 09:10 PDT
    const slot = { ...window(localAt(6), localAt(10), localAt(7)), sourceForecast: forecasts[2] };
    const run = resolveImmediateForecast({ forecasts, beach }, timezone, now, 'current-hour');
    expect(run?.end.toISOString()).toBe(localAt(14));

    const result = createRankedWindowDisplay({ forecasts, beach, now, sunTimesCache })(slot);

    expect(result).not.toHaveProperty('currentConditionsEnd');
    expect(result).toEqual(withDisplayWindow(slot, sunTimes));
  });

  it('keeps the current conditions end when the current run is the tier of the window it rates', () => {
    const scores: Record<number, number> = { 6: 52, 7: 55, 8: 55, 9: 55, 10: 55, 11: 55, 12: 55, 13: 55 };
    const forecasts = Array.from({ length: 14 }, (_, i) => scoredRow(i + 5, scores[i + 5] ?? 40));
    const now = new Date('2026-09-30T16:10:00.000Z'); // 09:10 PDT
    const slot = { ...window(localAt(6), localAt(10), localAt(7)), sourceForecast: forecasts[2] };

    const result = createRankedWindowDisplay({ forecasts, beach, now, sunTimesCache })(slot);

    expect(result.currentConditionsEnd?.toISOString()).toBe(localAt(14));
    expect(result.displayWindowEnd).toEqual(withDisplayWindow(slot, sunTimes).displayWindowEnd);
  });

  it('caps the current conditions end at the fallback last light when no sun times are known', () => {
    // Without sun times usable light is 06:00-18:00 local, the lastLight bulk reports.
    const forecasts = Array.from({ length: 19 }, (_, i) => scoredRow(i + 5, 55));
    const now = new Date('2026-09-30T23:10:00.000Z'); // 16:10 PDT
    const slot = { ...window(localAt(15), localAt(18), localAt(16)), sourceForecast: forecasts[11] };

    const ranked = createRankedWindowDisplay({ forecasts, beach, now })(slot);
    const immediate = withImmediateDisplayWindow(
      { ...window(localAt(16), localAt(23), localAt(16)), peakTime: now },
      undefined,
      window(localAt(16), localAt(23), localAt(16)),
      { forecasts, beach, now },
    );

    expect(ranked.currentConditionsEnd?.toISOString()).toBe(localAt(18));
    expect(immediate.displayWindowEnd.toISOString()).toBe(localAt(18));
    expect(immediate.currentConditionsEnd?.toISOString()).toBe(localAt(18));
  });

  it('names one current slot on the stored and selection grids when forecast_time disagrees with forecast_at', () => {
    // The selector times these rows from forecast_date and forecast_time: one hour after forecast_at.
    const forecasts = Array.from({ length: 14 }, (_, i) => ({
      ...scoredRow(i + 5, 75),
      forecast_date: '2026-09-30',
      forecast_time: `${String(i + 6).padStart(2, '0')}:00:00`,
    } as EnhancedForecastEntity));
    const now = new Date('2026-09-30T16:10:00.000Z'); // 09:10 PDT; the current row reads 10:00
    const slot = window(localAt(10), localAt(12), localAt(10));
    const options = { forecasts, beach, now, sunTimesCache };

    const sameGrid = createRankedWindowDisplay(options)(slot);
    const storedGrid = createRankedWindowDisplay({ ...options, storedForecasts: [...forecasts] })(slot);

    expect(sameGrid.currentConditionsEnd).toBeInstanceOf(Date);
    expect(storedGrid.currentConditionsEnd).toEqual(sameGrid.currentConditionsEnd);
  });

  it('lets a persisted snapshot keep the band end instead of the current conditions end', () => {
    const forecasts = Array.from({ length: 14 }, (_, i) => scoredRow(i + 5, 75));
    const now = new Date('2026-09-30T16:10:00.000Z'); // 09:10 PDT
    const slot = window(localAt(9), localAt(17), localAt(9));
    const band = withDisplayWindow(slot, sunTimes);
    const select = (extendToCurrentConditions?: boolean) => selectBeachDayWindows({
      beach, forecasts, userPrefs: null, now, sunTimesCache, localDate: '2026-09-30',
      selectWindows: (() => [slot]) as unknown as typeof selectBestWindows,
      ...(extendToCurrentConditions === undefined ? {} : { extendToCurrentConditions }),
    }).bestDayWindow;

    expect(select()?.displayWindowEnd).toEqual(band.displayWindowEnd);
    expect(select()?.currentConditionsEnd?.toISOString()).toBe(localAt(18));
    expect(select(false)?.displayWindowStart).toEqual(band.displayWindowStart);
    expect(select(false)?.displayWindowEnd).toEqual(band.displayWindowEnd);
    expect(select(false)).not.toHaveProperty('currentConditionsEnd');
  });
});
