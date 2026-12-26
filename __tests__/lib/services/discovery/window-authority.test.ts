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

    expect(result.displayWindowStart).toEqual(rawWindow.start);
    expect(result.displayWindowEnd).toEqual(rawWindow.end);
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
  /** The last 15-minute mark before last light (18:58). */
  const LAST_MARK = '2026-10-01T01:45:00.000Z';

  it('re-clamps the end before last light after the band is shifted forward to the raw start', () => {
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
    expect(withSun.displayWindowEnd.toISOString()).toBe(LAST_MARK);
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
    expect(result.end.toISOString()).toBe(LAST_MARK);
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

  it('leaves a window on 15-minute marks that already ends before last light untouched', () => {
    const rawWindow = window(
      '2026-10-01T00:00:00.000Z', // 17:00 PDT
      '2026-10-01T01:30:00.000Z', // 18:30 PDT
      '2026-10-01T00:30:00.000Z',
    );

    const result = withDisplayWindow(rawWindow, sunTimes);

    expect(result.displayWindowStart).toEqual(rawWindow.start);
    expect(result.displayWindowEnd).toEqual(rawWindow.end);
  });
});

describe('withDisplayWindow with a display source', () => {
  // Sep 30 in San Diego: last light is 18:58 PDT (01:58Z).
  const sunTimes = {
    sunrises: [new Date('2026-09-30T13:36:00.000Z')],
    sunsets: [new Date('2026-10-01T01:38:00.000Z')],
  };
  /** The last 15-minute mark before last light. */
  const LAST_MARK = '2026-10-01T01:45:00.000Z';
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
      .toBe('2026-09-30T18:30:00.000Z');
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

  it('ends before last light when the anchored band would run past it', () => {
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
    expect(result.displayWindowEnd.toISOString()).toBe(LAST_MARK);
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

    expect(result.displayWindowEnd.toISOString()).toBe(LAST_MARK);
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

describe('the 15-minute marks of the band', () => {
  const minutes = (window: { displayWindowStart: Date; displayWindowEnd: Date }): number => (
    (window.displayWindowEnd.getTime() - window.displayWindowStart.getTime()) / 60_000
  );

  it('floors the start and keeps the 150-minute cap', () => {
    // Peak 12:37 PDT: the raw band is 11:22-13:52.
    const result = withDisplayWindow(
      window('2026-09-30T16:00:00.000Z', '2026-09-30T23:00:00.000Z', '2026-09-30T19:37:00.000Z'),
    );

    expect(result.displayWindowStart.toISOString()).toBe('2026-09-30T18:15:00.000Z');
    expect(result.displayWindowEnd.toISOString()).toBe('2026-09-30T20:45:00.000Z');
    expect(minutes(result)).toBe(DISPLAY_WINDOW_MINUTES);
  });

  it('keeps the cap for a raw window that starts and ends between marks', () => {
    // Exactly 150 minutes, 10:14-12:44: flooring only one side would print 165 minutes.
    const result = withDisplayWindow(
      window('2026-09-30T17:14:00.000Z', '2026-09-30T19:44:00.000Z', '2026-09-30T18:00:00.000Z'),
    );

    expect(result.displayWindowStart.toISOString()).toBe('2026-09-30T17:00:00.000Z');
    expect(minutes(result)).toBeLessThanOrEqual(150);
  });

  it('never collapses a window shorter than one mark', () => {
    const result = withDisplayWindow(
      window('2026-09-30T17:02:00.000Z', '2026-09-30T17:10:00.000Z', '2026-09-30T17:05:00.000Z'),
    );

    expect(result.displayWindowStart.toISOString()).toBe('2026-09-30T17:00:00.000Z');
    expect(result.displayWindowEnd.toISOString()).toBe('2026-09-30T17:15:00.000Z');
  });

  it.each([
    ['on a mark', '2026-10-01T01:40:00.000Z', '2026-10-01T01:45:00.000Z'], // last light 19:00
    ['between marks', '2026-10-01T01:38:00.000Z', '2026-10-01T01:45:00.000Z'], // last light 18:58
  ])('ends before a last light %s', (_label, sunset, end) => {
    const sunTimes = { sunrises: [new Date('2026-09-30T13:36:00.000Z')], sunsets: [new Date(sunset)] };
    const lastLight = new Date(Date.parse(sunset) + 20 * 60_000);
    const result = withDisplayWindow(
      window('2026-10-01T00:00:00.000Z', lastLight.toISOString(), '2026-10-01T00:30:00.000Z'), sunTimes,
    );

    expect(result.displayWindowEnd.toISOString()).toBe(end);
  });

  it('steps back from the fallback 18:00 last light a window was cut to', () => {
    const result = withDisplayWindow(
      window('2026-09-30T23:00:00.000Z', '2026-10-01T01:00:00.000Z', '2026-10-01T00:00:00.000Z'),
    );

    expect(result.displayWindowEnd.toISOString()).toBe('2026-10-01T00:45:00.000Z');
  });
});

describe('withImmediateDisplayWindow', () => {
  // Sep 30 in San Diego: last light is 18:58 PDT (01:58Z).
  const sunTimes = {
    sunrises: [new Date('2026-09-30T13:36:00.000Z')],
    sunsets: [new Date('2026-10-01T01:38:00.000Z')],
  };
  // The 11:00 row's run holds to last light; NOW is somewhere in it.
  const anchor = window('2026-09-30T18:00:00.000Z', '2026-10-01T01:58:00.000Z', '2026-09-30T18:00:00.000Z');
  // Today's best band is 12:15-14:45 PDT.
  const todayWindow = withDisplayWindow(
    window('2026-09-30T18:00:00.000Z', '2026-10-01T01:58:00.000Z', '2026-09-30T20:30:00.000Z'), sunTimes,
  );
  const at = (instant: string, best: typeof todayWindow | null = todayWindow) => {
    const now = new Date(instant);
    return withImmediateDisplayWindow({ ...anchor, peakTime: now }, sunTimes, anchor, { now, todayWindow: best });
  };

  it.each([
    ['at the band start', '2026-09-30T19:15:00.000Z'],
    ['in the middle', '2026-09-30T20:30:00.000Z'],
    ['in the last minute', '2026-09-30T21:44:00.000Z'],
  ])('ends NOW with today\'s band %s', (_label, instant) => {
    const result = at(instant);

    expect(result.currentConditionsEnd?.toISOString()).toBe('2026-09-30T21:45:00.000Z');
    expect(result).not.toHaveProperty('currentConditionsEndStatus');
    // An app that reads the display pair instead prints the same window.
    expect(result.displayWindowStart).toEqual(todayWindow.displayWindowStart);
    expect(result.displayWindowEnd).toEqual(todayWindow.displayWindowEnd);
    // The reading itself is untouched.
    expect(result).toMatchObject({ start: anchor.start, end: anchor.end, peakTime: new Date(instant) });
  });

  it.each([
    ['before the band', '2026-09-30T19:14:00.000Z', '2026-09-30T18:00:00.000Z', '2026-09-30T20:30:00.000Z'],
    // The row's own band has closed by then, so the pair moves on to cover the present.
    ['at the band end', '2026-09-30T21:45:00.000Z', '2026-09-30T19:30:00.000Z', '2026-09-30T22:00:00.000Z'],
    ['after the band', '2026-09-30T23:00:00.000Z', '2026-09-30T20:45:00.000Z', '2026-09-30T23:15:00.000Z'],
  ])('claims no end %s', (_label, instant, displayStart, displayEnd) => {
    const result = at(instant);

    expect(result.currentConditionsEndStatus).toBe('unknown');
    expect(result).not.toHaveProperty('currentConditionsEnd');
    // The display stays on the row's own band while that is open, never on the end of the run.
    expect(result.displayWindowStart.toISOString()).toBe(displayStart);
    expect(result.displayWindowEnd.toISOString()).toBe(displayEnd);
  });

  it('claims no end when today has no best window', () => {
    expect(at('2026-09-30T20:30:00.000Z', null)).toMatchObject({ currentConditionsEndStatus: 'unknown' });
  });

  it('is still open in the last minutes of light, and claims no end there', () => {
    // 18:50 PDT: last light is 18:58, and the last mark before it, 18:45, has passed.
    const now = new Date('2026-10-01T01:50:00.000Z');
    const row = window('2026-10-01T00:00:00.000Z', '2026-10-01T03:00:00.000Z', '2026-10-01T00:00:00.000Z');
    const result = withImmediateDisplayWindow(row, sunTimes, row, { now, todayWindow: null });

    expect(result.displayWindowStart <= now).toBe(true);
    expect(result.displayWindowEnd.toISOString()).toBe('2026-10-01T02:00:00.000Z');
    expect(result.currentConditionsEndStatus).toBe('unknown');
    expect(result).not.toHaveProperty('currentConditionsEnd');
  });

  it('covers the light that is left at dusk when the nearest row starts in the dark', () => {
    const dark = window('2026-10-01T03:00:00.000Z', '2026-10-01T06:00:00.000Z', '2026-10-01T03:00:00.000Z');
    const now = new Date('2026-10-01T01:32:00.000Z'); // 18:32 PDT
    const result = withImmediateDisplayWindow(dark, sunTimes, dark, { now, todayWindow: null });

    expect(result.displayWindowStart.toISOString()).toBe('2026-10-01T01:30:00.000Z');
    expect(result.displayWindowEnd.toISOString()).toBe('2026-10-01T01:45:00.000Z');
    expect(result.currentConditionsEndStatus).toBe('unknown');
  });
});

it('starts a band clamped to first light on the mark after it, not in the dark before it', () => {
  // Sunrise 06:36 PDT, so first light is 06:06.
  const sunTimes = { sunrises: [new Date('2026-09-30T13:36:00.000Z')], sunsets: [new Date('2026-10-01T01:38:00.000Z')] };
  const early = window('2026-09-30T13:06:00.000Z', '2026-09-30T19:00:00.000Z', '2026-09-30T13:30:00.000Z');

  expect(withDisplayWindow(early, sunTimes).displayWindowStart.toISOString()).toBe('2026-09-30T13:15:00.000Z');
});

describe('createRankedWindowDisplay', () => {
  const sunTimes = {
    sunrises: [new Date('2026-09-30T13:36:00.000Z')],
    sunsets: [new Date('2026-10-01T01:38:00.000Z')],
  };
  const sunTimesCache = new Map([[beach.id, sunTimes]]);

  it('keeps the band around the peak and carries no current conditions end while the window is on', () => {
    const slot = window('2026-09-30T13:06:00.000Z', '2026-10-01T01:58:00.000Z', '2026-09-30T17:00:00.000Z');
    const now = new Date('2026-09-30T16:10:00.000Z');

    const result = createRankedWindowDisplay({ beach, now, sunTimesCache })(slot);

    expect(result).toEqual(withDisplayWindow(slot, sunTimes));
    expect(result).not.toHaveProperty('currentConditionsEnd');
    expect(result).not.toHaveProperty('currentConditionsEndStatus');
  });

  it('does not slide with the clock when the peak is clamped to the request instant', () => {
    const ends = ['18:10', '18:40', '19:20'].map((time) => {
      const now = new Date(`2026-09-30T${time}:00.000Z`);
      const slot = { ...window('2026-09-30T18:00:00.000Z', '2026-10-01T00:00:00.000Z'), peakTime: now };
      return createRankedWindowDisplay({ beach, now, sunTimesCache })(slot).displayWindowEnd.toISOString();
    });

    expect(new Set(ends)).toEqual(new Set(['2026-09-30T20:30:00.000Z']));
  });
});

describe('bands over realistic days', () => {
  const HOUR_MS = 3_600_000;
  // Sunset (local clock, UTC offset) on short, middle and long days, on and off a 15-minute mark.
  const days = [
    { date: '2026-12-23', zone: 'America/Los_Angeles', offset: 8, sunrise: '06:48', sunset: '16:48' },
    { date: '2026-03-20', zone: 'America/Los_Angeles', offset: 7, sunrise: '06:51', sunset: '18:55' },
    { date: '2026-06-21', zone: 'America/Los_Angeles', offset: 7, sunrise: '05:42', sunset: '19:59' },
    { date: '2026-10-16', zone: 'Pacific/Honolulu', offset: 10, sunrise: '06:26', sunset: '18:05' },
    { date: '2026-12-23', zone: 'America/New_York', offset: 5, sunrise: '07:16', sunset: '16:32' },
  ];
  // Wave heights by third of the day: flat, building, dropping, one good hour, all poor.
  const shapes: Record<string, (hour: number) => string> = {
    flat: () => '3 ft',
    building: (hour) => (hour < 9 ? '1 ft' : hour < 13 ? '2 ft' : '4 ft'),
    dropping: (hour) => (hour < 9 ? '4 ft' : hour < 13 ? '2 ft' : '0.5 ft'),
    midday: (hour) => (hour >= 11 && hour < 14 ? '4 ft' : '1 ft'),
    poor: () => '0.3 ft',
  };
  const cases = days.flatMap((day) => Object.keys(shapes).flatMap((shape) => [1, 3].map((step) => ({ ...day, shape, step }))));

  it.each(cases)('$date $zone $shape every $step h: bounded, on marks, over before last light', ({
    date, zone, offset, sunrise, sunset, shape, step,
  }) => {
    const local = (clock: string): Date => new Date(Date.parse(`${date}T${clock}:00.000Z`) + offset * HOUR_MS);
    const dayBeach = { ...beach, timezone: zone } as Beach;
    const sunTimes = { sunrises: [local(sunrise)], sunsets: [local(sunset)] };
    const sunTimesCache = new Map([[dayBeach.id, sunTimes]]);
    const lastLight = sunTimes.sunsets[0].getTime() + 20 * 60_000;
    const forecasts = Array.from({ length: Math.ceil(19 / step) }, (_, index) => {
      const hour = 4 + index * step;
      return {
        ...forecast(`row-${hour}`, new Date(local('00:00').getTime() + hour * HOUR_MS).toISOString()),
        wave_height: shapes[shape](hour), wave_period: '13s', wind_speed: '4 mph', wind_direction: 'E',
        confidence_score: 82, data_source: 'NOAA_NWS',
      } as EnhancedForecastEntity;
    });

    const bands: Array<{ start: Date; end: Date }> = [];
    let insideCount = 0;
    for (let minute = 5 * 60 + 7; minute < 21 * 60; minute += 23) {
      const now = new Date(local('00:00').getTime() + minute * 60_000);
      const common = { beach: dayBeach, forecasts, userPrefs: null, now, sunTimesCache, localDate: date };
      const live = selectBeachDayWindows({ ...common, rowLiveness: 'until-next-row' });
      const day = selectBeachDayWindows(common);
      const best = day.bestDayWindow;
      const present = window(now.toISOString(), new Date(now.getTime() + 4 * HOUR_MS).toISOString(), now.toISOString());
      const immediate = withImmediateDisplayWindow(
        { ...present, timezone: zone }, sunTimes, { ...present, timezone: zone }, { now, todayWindow: best },
      );
      const inside = best !== null && best.displayWindowStart <= now && now < best.displayWindowEnd;
      insideCount += Number(inside);

      const ranked = [best, live.bestDayWindow, ...Object.values(day.dayparts), ...Object.values(live.dayparts)]
        .filter((entry) => entry !== null);
      expect(ranked.filter((entry) => 'currentConditionsEnd' in entry)).toEqual([]);
      expect(immediate.currentConditionsEnd).toEqual(inside ? best.displayWindowEnd : undefined);
      expect(immediate.currentConditionsEndStatus).toBe(inside ? undefined : 'unknown');
      const firstLight = sunTimes.sunrises[0].getTime() - 30 * 60_000;
      expect(ranked.filter((entry) => entry.displayWindowStart.getTime() < firstLight)).toEqual([]);
      bands.push(...ranked.map((entry) => ({ start: entry.displayWindowStart, end: entry.displayWindowEnd })));
      expect(immediate.displayWindowEnd > now).toBe(true);
      // Past the last mark the open pair can pass last light; the unknown status keeps it off the screen.
      const lastMark = Math.floor((lastLight - 1) / 900_000) * 900_000;
      if (now.getTime() < lastMark && now >= new Date(sunTimes.sunrises[0].getTime() - 30 * 60_000)) {
        bands.push({ start: immediate.displayWindowStart, end: immediate.displayWindowEnd });
      }
    }

    expect(bands.length).toBeGreaterThan(20);
    // On a 3-hour grid the peak moves to the next row as each one starts, so NOW can miss every band.
    expect(step === 3 || insideCount > 0).toBe(true);
    const minutes = bands.map(({ start, end }) => (end.getTime() - start.getTime()) / 60_000);
    expect(Math.min(...minutes)).toBeGreaterThan(0);
    expect(Math.max(...minutes)).toBeLessThanOrEqual(150);
    expect(bands.filter(({ end }) => end.getTime() >= lastLight)).toEqual([]);
    expect(bands.filter(({ start, end }) => start.getTime() % 900_000 !== 0 || end.getTime() % 900_000 !== 0)).toEqual([]);
  });
});
