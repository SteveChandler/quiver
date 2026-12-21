import { getLocalDateString, resolveBeachTimezone } from '@/lib/utils/timezone-utils';
import { localDateTimeToUTC, resolveForecastTime } from '@/lib/utils/forecast-time-resolver';
import { isFallbackForecastRow } from '@/lib/utils/forecast-row-source';
import { currentHourForecastRow } from '@/lib/services/current-conditions/current-row';
import type { PersonalizedForecastWindow } from '@/types/personalization';
import { usableLightIntervalForDate, type BeachSunTimes } from './daylight-eligibility';
import {
  conditionScoreTier,
  currentConditionsEnd,
  immediateConditionScorer,
  resolveImmediateForecast,
} from './immediate-forecast';

import { selectBestWindows } from './window-selector';
import { getLocalDateStr, getLocalHour } from './window-selector/time-slot-utils';
import { compareRankedWindows } from './window-selector/window-selector-core';
import type { WindowSelectionRank, WindowSelectorOptions } from './window-selector/types';

export const DISPLAY_WINDOW_MINUTES = 150;
const DISPLAY_WINDOW_HALF_MINUTES = DISPLAY_WINDOW_MINUTES / 2;

export type AuthoritativeWindow = PersonalizedForecastWindow & {
  peakTime: Date;
  displayWindowStart: Date;
  displayWindowEnd: Date;
};

type WindowDaypart = 'morning' | 'midday' | 'evening';

interface BeachDayWindowAuthority {
  bestDayWindow: AuthoritativeWindow | null;
  dayparts: Record<WindowDaypart, AuthoritativeWindow | null>;
}

export const WINDOW_AUTHORITY_MAX_WINDOWS = 6;

export function containsTime(start: Date, end: Date, time: Date): boolean {
  return start.getTime() <= time.getTime() && time.getTime() <= end.getTime();
}

function displayWindowAroundPeak(
  peak: Date,
  timezone: string,
  sunTimes?: BeachSunTimes,
): { start: Date; end: Date } {
  let start = new Date(peak.getTime() - DISPLAY_WINDOW_HALF_MINUTES * 60 * 1000);
  let end = new Date(peak.getTime() + DISPLAY_WINDOW_HALF_MINUTES * 60 * 1000);

  const localDate = getLocalDateString(peak, timezone);
  const light = usableLightIntervalForDate(localDate, timezone, sunTimes);

  if (containsTime(light.start, light.end, peak)) {
    if (start < light.start) {
      start = light.start;
      end = new Date(start.getTime() + DISPLAY_WINDOW_MINUTES * 60 * 1000);
    }
    if (end > light.end) {
      end = light.end;
      start = new Date(end.getTime() - DISPLAY_WINDOW_MINUTES * 60 * 1000);
    }
  }

  if (!containsTime(start, end, peak)) {
    return {
      start: new Date(peak.getTime() - DISPLAY_WINDOW_HALF_MINUTES * 60 * 1000),
      end: new Date(peak.getTime() + DISPLAY_WINDOW_HALF_MINUTES * 60 * 1000),
    };
  }

  return { start, end };
}

interface DisplayWindowArgs {
  rawStart: Date;
  rawEnd: Date;
  peak: Date;
  timezone: string;
  sunTimes?: BeachSunTimes;
}

/**
 * Last light for the peak's day, only while the peak is inside usable light
 * and a sunset is known for that day, so the 18:00 fallback never trims a real
 * evening window. A dark peak has none: Now is never gated by the clock.
 */
function lastLightWhileLit(
  peak: Date,
  timezone: string,
  sunTimes?: BeachSunTimes,
): Date | null {
  if (!sunTimes) return null;
  const localDate = getLocalDateString(peak, timezone);
  if (!sunTimes.sunsets.some((sunset) => getLocalDateStr(sunset, timezone) === localDate)) {
    return null;
  }
  const light = usableLightIntervalForDate(localDate, timezone, sunTimes);
  return containsTime(light.start, light.end, peak) ? light.end : null;
}

/**
 * Shifting the band forward to the raw start (or an immediate bucket that
 * outlives the light) can push the end past last light again. A peak inside
 * usable light never presents an end after it; a dark peak keeps its window.
 */
function clampEndToLastLight(
  display: { start: Date; end: Date },
  { peak, timezone, sunTimes }: Pick<DisplayWindowArgs, 'peak' | 'timezone' | 'sunTimes'>,
): { start: Date; end: Date } {
  const lastLight = lastLightWhileLit(peak, timezone, sunTimes);
  if (!lastLight || display.end <= lastLight || lastLight <= display.start) return display;
  return { start: display.start, end: lastLight };
}

export function deriveDisplayWindow(args: DisplayWindowArgs): { start: Date; end: Date } {
  return clampEndToLastLight(bandDisplayWindow(args), args);
}

function bandDisplayWindow({
  rawStart,
  rawEnd,
  peak,
  timezone,
  sunTimes,
}: DisplayWindowArgs): { start: Date; end: Date } {
  const rawDurationMinutes = (rawEnd.getTime() - rawStart.getTime()) / (60 * 1000);
  const rawContainsPeak = rawDurationMinutes > 0 && containsTime(rawStart, rawEnd, peak);

  if (rawContainsPeak && rawDurationMinutes <= DISPLAY_WINDOW_MINUTES) {
    return { start: rawStart, end: rawEnd };
  }

  let display = displayWindowAroundPeak(peak, timezone, sunTimes);

  if (rawContainsPeak) {
    if (display.start < rawStart) {
      const shiftMs = rawStart.getTime() - display.start.getTime();
      display = {
        start: rawStart,
        end: new Date(display.end.getTime() + shiftMs),
      };
    }

    if (display.end > rawEnd) {
      const shiftMs = display.end.getTime() - rawEnd.getTime();
      display = {
        start: new Date(display.start.getTime() - shiftMs),
        end: rawEnd,
      };
    }
  }

  if (!containsTime(display.start, display.end, peak)) {
    return displayWindowAroundPeak(peak, timezone, sunTimes);
  }

  return display;
}

function windowPeak(window: PersonalizedForecastWindow): Date {
  return window.peakTime && containsTime(window.start, window.end, window.peakTime)
    ? window.peakTime
    : new Date((window.start.getTime() + window.end.getTime()) / 2);
}

/**
 * `displaySource` lends its raw bounds and peak to the display band while
 * `window` keeps its own raw bounds and peak. A NOW window peaks at the
 * request instant, so a band centred on it slides with the clock; the caller
 * passes the window of the row the scoped call anchors on, whose band holds.
 * The window's own light still bounds it: while its peak is in usable light
 * the band never ends after last light, even when the anchor row starts after it.
 */
export function withDisplayWindow(
  window: PersonalizedForecastWindow,
  sunTimes?: BeachSunTimes,
  displaySource: PersonalizedForecastWindow = window,
): AuthoritativeWindow {
  const resolvedTimezone = resolveBeachTimezone(window.timezone);
  const peakTime = windowPeak(window);
  const bandArgs = (source: PersonalizedForecastWindow): DisplayWindowArgs => ({
    rawStart: source.start,
    rawEnd: source.end,
    peak: windowPeak(source),
    timezone: resolvedTimezone,
    sunTimes,
  });
  let displayWindow = deriveDisplayWindow(bandArgs(displaySource));
  const ownLastLight = displaySource === window
    ? null
    : lastLightWhileLit(peakTime, resolvedTimezone, sunTimes);
  if (ownLastLight && displayWindow.end > ownLastLight) {
    displayWindow = ownLastLight > displayWindow.start
      ? { start: displayWindow.start, end: ownLastLight }
      : deriveDisplayWindow(bandArgs(window));
  }

  return {
    ...window,
    timezone: resolvedTimezone,
    peakTime,
    displayWindowStart: displayWindow.start,
    displayWindowEnd: displayWindow.end,
  };
}

function cappedConditionsEnd(
  displayed: AuthoritativeWindow,
  conditionsEnd: Date,
  now: Date,
  sunTimes?: BeachSunTimes,
): Date | null {
  // Unlike the band clamp, use the fallback light too: it is the light that
  // gates a ranked window and the lastLight bulk reports for the same beach.
  const light = usableLightIntervalForDate(getLocalDateStr(now, displayed.timezone), displayed.timezone, sunTimes);
  const lastLight = containsTime(light.start, light.end, now) ? light.end : null;
  const end = lastLight && lastLight < conditionsEnd ? lastLight : conditionsEnd;
  return end > now ? end : null;
}

function withConditionsEnd(
  displayed: AuthoritativeWindow,
  conditionsEnd: Date,
  now: Date,
  sunTimes?: BeachSunTimes,
): AuthoritativeWindow {
  const end = cappedConditionsEnd(displayed, conditionsEnd, now, sunTimes);
  if (!end) return displayed;
  // At dusk the nearest row may start after last light. Only the display
  // moves back to the request instant, never the selected row or its peak.
  const start = displayed.displayWindowStart < end ? displayed.displayWindowStart : now;
  return { ...displayed, displayWindowStart: start, displayWindowEnd: end, currentConditionsEnd: end };
}

type ForecastRows = WindowSelectorOptions['forecasts'];
type CurrentDisplayOptions = Pick<WindowSelectorOptions,
  'forecasts' | 'beach' | 'userSkillLevel' | 'boardClasses'
> & { storedForecasts?: ForecastRows };

/** Interpolation varies by surface. Only the stored rows are common to every countdown. */
function currentDisplayRun(
  options: CurrentDisplayOptions,
  timezone: string,
  now: Date,
  selected?: PersonalizedForecastWindow,
): { start: Date; end: Date; tier: number | null } | null {
  const { forecasts, storedForecasts = forecasts } = options;
  const resolved = selected && storedForecasts === forecasts
    ? null
    : resolveImmediateForecast({ ...options, forecasts: storedForecasts }, timezone, now, 'current-hour');
  const run = resolved ?? (selected && storedForecasts === forecasts ? selected : null);
  if (!run) return null;
  // Test overlap on the grid that selected the window. A later stored row
  // must not make an independent future slot current on the hourly grid.
  const currentRow = storedForecasts === forecasts ? null : currentHourForecastRow(forecasts, now);
  return {
    start: currentRow ? resolveForecastTime(currentRow, timezone) : run.start,
    end: currentConditionsEnd(run, now, storedForecasts, timezone),
    tier: resolved ? conditionScoreTier(resolved.score) : null,
  };
}

const HOUR_MS = 3_600_000;

/**
 * The current run's end is a claim only when complete hourly rows cover it:
 * every step from the current row to the end is at most an hour, and a row
 * sits at the end (the observed quality boundary), unless last light caps it.
 * A sparse step, a missing tail row or a fallback row inside the run leaves it unknown.
 */
function endIsSupported(
  rows: ForecastRows,
  timezone: string,
  now: Date,
  end: Date,
  cappedByLight: boolean,
): boolean {
  const times = rows
    .map((row) => ({
      at: resolveForecastTime(row, timezone).getTime(),
      complete: !isFallbackForecastRow(row) && [
        row.wave_height,
        row.wind_speed,
        row.swell_1_period ?? row.wave_period,
      ].every((value) => value != null && Number.isFinite(parseFloat(String(value)))),
    }))
    .filter(({ at }) => Number.isFinite(at))
    .sort((a, b) => a.at - b.at);
  const currentIndex = times.reduce((found, { at }, index) => (at <= now.getTime() ? index : found), -1);
  if (currentIndex < 0) return false;
  for (let i = currentIndex; i < times.length && times[i].at < end.getTime(); i++) {
    if (!times[i].complete) return false;
    const nextAt = times[i + 1]?.at;
    if (nextAt === undefined || nextAt - times[i].at > HOUR_MS) {
      return cappedByLight && end.getTime() - times[i].at <= HOUR_MS;
    }
  }
  if (cappedByLight) return true;
  return times.some(({ at, complete }) => at === end.getTime() && complete);
}

export function withImmediateDisplayWindow(
  window: PersonalizedForecastWindow,
  sunTimes?: BeachSunTimes,
  displaySource: PersonalizedForecastWindow = window,
  context?: CurrentDisplayOptions & { now: Date },
): AuthoritativeWindow {
  const displayed = withDisplayWindow(window, sunTimes, displaySource);
  const now = context?.now ?? windowPeak(window);
  if (!context) return withConditionsEnd(displayed, displaySource.end, now, sunTimes);
  const run = currentDisplayRun(context, displayed.timezone, now, displaySource);
  if (!run) return { ...displayed, currentConditionsEndStatus: 'unknown' };
  const legacy = withConditionsEnd(displayed, run.end, now, sunTimes);
  const end = cappedConditionsEnd(displayed, run.end, now, sunTimes);
  const rows = context.storedForecasts ?? context.forecasts;
  let supported = end !== null
    && run.start <= now
    && displaySource.start <= now
    && endIsSupported(rows, displayed.timezone, now, end, end.getTime() < run.end.getTime());
  if (supported && end && rows !== context.forecasts) {
    const hourlyRun = resolveImmediateForecast(context, displayed.timezone, now, 'current-hour');
    const hourlyEnd = hourlyRun && currentConditionsEnd(hourlyRun, now, context.forecasts, displayed.timezone);
    const hourlyDisplayEnd = hourlyEnd && cappedConditionsEnd(displayed, hourlyEnd, now, sunTimes);
    supported = hourlyRun !== null && hourlyEnd !== null && hourlyRun.start <= now
      && run.tier === conditionScoreTier(hourlyRun.score)
      && hourlyDisplayEnd?.getTime() === end.getTime()
      && endIsSupported(context.forecasts, displayed.timezone, now, end, end.getTime() < hourlyEnd.getTime());
  }
  if (supported) return legacy;
  // Preserve the pre-existing display pair for safety overlap and older clients.
  // Only the new explicit status answers whether a countdown is supported.
  return { ...legacy, currentConditionsEndStatus: 'unknown' };
}

function daypartForLocalHour(hour: number): WindowDaypart {
  if (hour < 10) return 'morning';
  if (hour < 14) return 'midday';
  return 'evening';
}

export function daypartForTime(time: Date, timezone: string): WindowDaypart | null {
  const hour = getLocalHour(time, timezone);
  return hour === null ? null : daypartForLocalHour(hour);
}

/** Local end of the daypart `start` falls in; evening runs to the end of the day. */
function daypartEnd(start: Date, timezone: string): Date | null {
  const daypart = daypartForTime(start, timezone);
  if (daypart !== 'morning' && daypart !== 'midday') return null;
  return localDateTimeToUTC(
    getLocalDateStr(start, timezone),
    daypart === 'morning' ? '10:00:00' : '14:00:00',
    timezone,
  );
}

/**
 * A peak clamped to the request instant slides a peak-centred band with the
 * clock. While the band from the window's own start still covers now, show
 * that one: it holds still, as the call endpoint's row-anchored band does.
 */
function withLiveDisplayWindow(
  window: PersonalizedForecastWindow,
  now: Date,
  sunTimes?: BeachSunTimes,
): AuthoritativeWindow {
  const displayed = withDisplayWindow(window, sunTimes);
  if (window.peakTime?.getTime() !== now.getTime()) return displayed;
  const anchored = withDisplayWindow(window, sunTimes, { ...window, peakTime: window.start });
  return anchored.displayWindowStart <= now && now < anchored.displayWindowEnd ? anchored : displayed;
}

type RankedDisplayOptions = CurrentDisplayOptions & Pick<WindowSelectorOptions, 'now' | 'sunTimesCache' | 'rowLiveness'> & {
  /** False keeps the band end, for a snapshot stored past its request instant. */
  extendToCurrentConditions?: boolean;
};

/** Resolve the current run at most once per beach, before Week Scout checks which slots are open. */
export function createRankedWindowDisplay(
  options: RankedDisplayOptions,
  timezone: string = resolveBeachTimezone(options.beach.timezone),
): (window: PersonalizedForecastWindow) => AuthoritativeWindow {
  const { now = new Date() } = options;
  const sunTimes = options.sunTimesCache?.get(options.beach.id);
  const hourEnd = (Math.floor(now.getTime() / 3_600_000) + 1) * 3_600_000;
  let current: { start: Date; end: Date; tier: number | null } | null | undefined;
  const scoreRow = immediateConditionScorer(options);
  return (window) => {
    const displayed = options.rowLiveness === 'until-next-row'
      ? withLiveDisplayWindow(window, now, sunTimes)
      : withDisplayWindow(window, sunTimes);
    if (options.extendToCurrentConditions === false || window.end <= now) return displayed;
    const date = getLocalDateStr(window.start, timezone);
    if (date !== getLocalDateStr(now, timezone)) return displayed;
    const light = usableLightIntervalForDate(date, timezone, sunTimes);
    if (now < light.start || now >= light.end) return displayed;
    if (current === undefined) current = currentDisplayRun(options, timezone, now);
    if (!current || current.start >= window.end || current.end <= now || displayed.displayWindowStart >= current.end) {
      return displayed;
    }
    // A later slot is independent even when the current run lasts into it.
    // On a sparse grid the current hour can itself map to a later row.
    if (window.start.getTime() >= hourEnd && window.start.getTime() !== current.start.getTime()) return displayed;
    // The run lasts while its own tier holds. It counts as this window's
    // session only when the row the window is rated on has that tier too.
    const labelRow = window.sourceForecast ?? currentHourForecastRow(options.forecasts, window.peakTime ?? window.start);
    if (!labelRow || current.tier === null || conditionScoreTier(scoreRow(labelRow)) !== current.tier) return displayed;
    // Installed apps read the display pair of a ranked window as its band.
    // The current conditions end goes in its own additive field.
    const end = cappedConditionsEnd(displayed, current.end, now, sunTimes);
    return end ? { ...displayed, currentConditionsEnd: end } : displayed;
  };
}

/**
 * Rows by local date, built once per forecast list and zone: Week Scout asks for
 * each of its days against the same list, and re-filtering formatted every row's
 * date seven times. Rows keep their order; callers get their own array. The
 * length guard regroups a list that grew after it was grouped.
 */
const rowsByLocalDate = new WeakMap<ForecastRows, Map<string, { length: number; byDate: Map<string, ForecastRows> }>>();

function forecastsForLocalDate(forecasts: ForecastRows, timezone: string, localDate: string): ForecastRows {
  let byZone = rowsByLocalDate.get(forecasts);
  if (!byZone) {
    byZone = new Map();
    rowsByLocalDate.set(forecasts, byZone);
  }
  let grouped = byZone.get(timezone);
  if (!grouped || grouped.length !== forecasts.length) {
    const byDate = new Map<string, ForecastRows>();
    for (const forecast of forecasts) {
      const date = getLocalDateStr(new Date(forecast.forecast_at), timezone);
      const rows = byDate.get(date);
      if (rows) rows.push(forecast);
      else byDate.set(date, [forecast]);
    }
    grouped = { length: forecasts.length, byDate };
    byZone.set(timezone, grouped);
  }
  return [...(grouped.byDate.get(localDate) ?? [])];
}

export function selectBeachDayWindows(
  options: Omit<WindowSelectorOptions, 'maxWindows'> & {
    localDate: string;
    storedForecasts?: ForecastRows;
    extendToCurrentConditions?: boolean;
    selectWindows?: typeof selectBestWindows;
  },
): BeachDayWindowAuthority {
  const {
    localDate,
    storedForecasts,
    extendToCurrentConditions,
    selectWindows = selectBestWindows,
    ...selectorOptions
  } = options;
  const timezone = resolveBeachTimezone(options.beach.timezone);
  const dayparts: BeachDayWindowAuthority['dayparts'] = {
    morning: null,
    midday: null,
    evening: null,
  };
  const dayRows = forecastsForLocalDate(options.forecasts, timezone, localDate);

  if (dayRows.length === 0) {
    return {
      bestDayWindow: null,
      dayparts,
    };
  }

  const now = options.now ?? new Date();
  const daySelectorOptions: WindowSelectorOptions = { ...selectorOptions, forecasts: dayRows, now };
  const liveNow = options.rowLiveness === 'until-next-row' ? now : null;
  const display = createRankedWindowDisplay(
    { ...daySelectorOptions, storedForecasts, extendToCurrentConditions },
    timezone,
  );
  // The app closes a slot at its display end; never send one it reads as passed.
  const isOpen = (window: AuthoritativeWindow): boolean => !liveNow || window.displayWindowEnd > liveNow;
  if (options.rowLiveness === 'until-next-row') {
    daySelectorOptions.forecastPreparationCache = new Map();
    // Keep the peak and sample in the starting daypart. The current
    // conditions can last into the next daypart without moving that peak.
    daySelectorOptions.peakSearchEnd = (start) => daypartEnd(start, timezone);
    const ranks = new Map<PersonalizedForecastWindow, WindowSelectionRank>();
    const windows: PersonalizedForecastWindow[] = [];
    for (const daypart of Object.keys(dayparts) as WindowDaypart[]) {
      const window = selectWindows({
        ...daySelectorOptions,
        maxWindows: 1,
        disableBelowFloorFallback: true,
        // Keep the full grid for cadence, peak and boundary interpolation.
        acceptWindowStart: (start) => daypartForTime(start, timezone) === daypart,
        onWindowRanked: (candidate, rank) => {
          ranks.set(candidate, rank);
          selectorOptions.onWindowRanked?.(candidate, rank);
        },
      }).find((candidate) => daypartForTime(candidate.start, timezone) === daypart);
      if (!window) continue;
      const displayed = display(window);
      if (!isOpen(displayed)) continue;
      dayparts[daypart] = displayed;
      windows.push(window);
    }
    if (windows.length > 0) {
      windows.sort((a, b) => {
        const aRank = ranks.get(a);
        const bRank = ranks.get(b);
        return aRank && bRank ? compareRankedWindows(aRank, bRank) : 0;
      });
      const bestDaypart = daypartForTime(windows[0].start, timezone);
      return { bestDayWindow: bestDaypart ? dayparts[bestDaypart] : null, dayparts };
    }
    // Match full-day selection: fallback is available only if no daypart qualifies.
    daySelectorOptions.disableBelowFloorFallback = false;
  }

  const rankedWindows = selectWindows({
    ...daySelectorOptions,
    maxWindows: WINDOW_AUTHORITY_MAX_WINDOWS,
  }).map(display).filter(isOpen);

  for (const window of rankedWindows) {
    const daypart = daypartForTime(
      options.rowLiveness === 'until-next-row' ? window.start : window.peakTime, timezone,
    );
    if (daypart && !dayparts[daypart]) dayparts[daypart] = window;
  }

  return {
    bestDayWindow: rankedWindows[0] ?? null,
    dayparts,
  };
}
