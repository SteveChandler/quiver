import { getLocalDateString, resolveBeachTimezone } from '@/lib/utils/timezone-utils';
import { currentHourForecastRow } from '@/lib/services/current-conditions/current-row';
import { SCORE_THRESHOLDS } from '@/lib/utils/score-color-utils';
import { resolveRecommendationLabel } from './recommendation-label';
import { isFallbackForecastRow } from '@/lib/utils/forecast-row-source';
import { localDateTimeToUTC, resolveForecastTime } from '@/lib/utils/forecast-time-resolver';
import type { PersonalizedForecastWindow } from '@/types/personalization';
import type { EnhancedForecastEntity } from '@/types/forecast';
import { sunTimesForForecasts, usableLightIntervalForDate, type BeachSunTimes } from './daylight-eligibility';

import { selectBestWindows } from './window-selector';
import { beachTideBand, createConditionLimit, tideIntervals, type ConditionLimitOptions } from './window-selector/condition-limit';
import { withCurrentTide } from './current-tide';
import { getLocalDateStr, getLocalHour } from './window-selector/time-slot-utils';
import { compareRankedWindows } from './window-selector/window-selector-core';
import { conditionScoreTier, scoreWindowConditionScore } from './window-selector/window-scorer';
import { windLimitUnknown } from './window-selector/wind-limit';
import type { TidePassForecast, WindowSelectionRank, WindowSelectorOptions } from './window-selector/types';

export const DISPLAY_WINDOW_MINUTES = 150;
const DISPLAY_WINDOW_HALF_MINUTES = DISPLAY_WINDOW_MINUTES / 2;
const DISPLAY_MARK_MS = 15 * 60 * 1000;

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

function floorToMark(time: Date): Date {
  return new Date(Math.floor(time.getTime() / DISPLAY_MARK_MS) * DISPLAY_MARK_MS);
}

/**
 * The latest end a lit peak may present: the last 15-minute mark before last
 * light, never last light itself. Without a sunset for the day the 18:00
 * fallback is not a real last light, so it does not trim a longer evening
 * window; a band that ends exactly there was cut by it and steps back too.
 * A dark peak has no limit: Now is never gated by the clock.
 */
function latestDisplayEnd(
  bandEnd: Date,
  { peak, timezone, sunTimes }: Pick<DisplayWindowArgs, 'peak' | 'timezone' | 'sunTimes'>,
): Date | null {
  const localDate = getLocalDateString(peak, timezone);
  const light = usableLightIntervalForDate(localDate, timezone, sunTimes);
  if (!containsTime(light.start, light.end, peak)) return null;
  const sunsetKnown = sunTimes?.sunsets.some((sunset) => getLocalDateStr(sunset, timezone) === localDate);
  if (!sunsetKnown && bandEnd.getTime() !== light.end.getTime()) return null;
  return floorToMark(new Date(light.end.getTime() - 1));
}

/** The first mark in usable light, for a band start that the mark before it would put in the dark. */
function firstLitStart(
  bandStart: Date,
  { peak, timezone, sunTimes }: Pick<DisplayWindowArgs, 'peak' | 'timezone' | 'sunTimes'>,
): Date | null {
  const light = usableLightIntervalForDate(getLocalDateString(peak, timezone), timezone, sunTimes);
  if (!containsTime(light.start, light.end, peak) || bandStart < light.start) return null;
  if (floorToMark(bandStart) >= light.start) return null;
  return new Date(floorToMark(light.start).getTime() + DISPLAY_MARK_MS);
}

/**
 * The one band every surface prints: at most 150 minutes, on 15-minute marks,
 * and over before last light. It never runs on to where the rating changes.
 */
export function deriveDisplayWindow(args: DisplayWindowArgs): { start: Date; end: Date } {
  const band = bandDisplayWindow(args);
  const firstLight = firstLitStart(band.start, args);
  const start = firstLight ?? floorToMark(band.start);
  const latest = latestDisplayEnd(band.end, args);
  // The band is at most 150 minutes, a whole number of marks, so flooring both ends keeps that cap.
  const end = new Date(Math.min(floorToMark(band.end).getTime(), latest?.getTime() ?? Infinity));
  if (end > start) return { start, end };
  // Shorter than one mark. At dusk the mark before last light is already the end.
  return latest && latest <= start
    ? { start: new Date(latest.getTime() - DISPLAY_MARK_MS), end: latest }
    : { start, end: new Date(start.getTime() + DISPLAY_MARK_MS) };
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
 * the band ends before last light, even when the anchor row starts after it.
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
  if (displaySource !== window) {
    const latest = latestDisplayEnd(displayWindow.end, { peak: peakTime, timezone: resolvedTimezone, sunTimes });
    if (latest && displayWindow.end > latest) {
      displayWindow = latest > displayWindow.start
        ? { start: displayWindow.start, end: latest }
        : deriveDisplayWindow(bandArgs(window));
    }
  }

  return {
    ...window,
    timezone: resolvedTimezone,
    peakTime,
    displayWindowStart: displayWindow.start,
    displayWindowEnd: displayWindow.end,
  };
}

type ForecastRows = WindowSelectorOptions['forecasts'];

/**
 * NOW has an end only while the request instant is inside the active row's band,
 * and that end is the band's own. The display pair moves with it, so an app
 * that reads the pair prints the same end. Outside the band no end is claimed.
 */
export function withImmediateDisplayWindow(
  window: PersonalizedForecastWindow,
  sunTimes: BeachSunTimes | undefined,
  displaySource: PersonalizedForecastWindow,
  { now, todayWindow }: { now: Date; todayWindow: AuthoritativeWindow | null },
): AuthoritativeWindow {
  const displayed = withDisplayWindow(window, sunTimes, displaySource);
  // A gap or deterioration can end the current reading before the ranked band.
  if (!todayWindow || todayWindow.currentConditionsEndStatus === 'unknown' ||
      now < todayWindow.displayWindowStart || now >= todayWindow.displayWindowEnd
      || todayWindow.displayWindowEnd > window.end) {
    // At dusk the nearest row can start after last light. The display then
    // covers the light that is left, so a hold on that light still applies.
    const latest = latestDisplayEnd(displayed.displayWindowEnd, { peak: now, timezone: displayed.timezone, sunTimes });
    const dusk = latest && displayed.displayWindowStart >= latest
      ? {
        displayWindowStart: new Date(Math.min(floorToMark(now).getTime(), latest.getTime() - DISPLAY_MARK_MS)),
        displayWindowEnd: latest,
      }
      : null;
    return keepOpenAt(now, { ...displayed, ...dusk, currentConditionsEndStatus: 'unknown' });
  }
  return {
    ...displayed,
    displayWindowStart: todayWindow.displayWindowStart,
    displayWindowEnd: todayWindow.displayWindowEnd,
    currentConditionsEnd: todayWindow.displayWindowEnd,
    ...(todayWindow.displayEndReason ? { displayEndReason: todayWindow.displayEndReason } : {}),
  };
}

/**
 * NOW never carries a pair that has closed: a client can drop it, and a hold
 * would not cover the present. The pair then runs to the next mark, which can
 * pass last light. It is not an end to print; the `unknown` status says so.
 */
function keepOpenAt(now: Date, window: AuthoritativeWindow): AuthoritativeWindow {
  if (window.displayWindowEnd > now) return window;
  const displayWindowEnd = new Date(floorToMark(now).getTime() + DISPLAY_MARK_MS);
  const earliestStart = displayWindowEnd.getTime() - DISPLAY_WINDOW_MINUTES * 60 * 1000;
  return {
    ...window,
    displayWindowStart: new Date(Math.max(window.displayWindowStart.getTime(), earliestStart)),
    displayWindowEnd,
  };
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
 * The reported peak can advance to now. The band stays on its source row,
 * even at expiry, so the clock cannot create another band for the same surf.
 */
function withLiveDisplayWindow(
  window: PersonalizedForecastWindow,
  now: Date,
  sunTimes?: BeachSunTimes,
): AuthoritativeWindow {
  if (window.peakTime?.getTime() !== now.getTime()) return withDisplayWindow(window, sunTimes);
  const sourceTime = window.sourceForecast
    ? resolveForecastTime(window.sourceForecast, resolveBeachTimezone(window.timezone))
    : window.start;
  const peakTime = sourceTime >= window.start && sourceTime < window.end ? sourceTime : window.start;
  return withDisplayWindow(window, sunTimes, { ...window, peakTime });
}

/** The display band of each ranked window of one beach. It never carries a current conditions end. */
export function createRankedWindowDisplay(
  { beach, now = new Date(), sunTimesCache }: Pick<WindowSelectorOptions, 'beach' | 'now' | 'sunTimesCache'>,
): (window: PersonalizedForecastWindow) => AuthoritativeWindow {
  const cached = sunTimesCache?.get(beach.id);
  const timezone = resolveBeachTimezone(beach.timezone);
  const lightByDate = new Map<string, BeachSunTimes | undefined>();
  return (window) => {
    if (window.displayWindowStart && window.displayWindowEnd && window.peakTime) {
      return { ...window, displayWindowStart: window.displayWindowStart, displayWindowEnd: window.displayWindowEnd, peakTime: window.peakTime };
    }
    const date = getLocalDateStr(window.start, timezone);
    if (!lightByDate.has(date)) {
      lightByDate.set(date, sunTimesForForecasts(beach, [{ forecast_at: window.start.toISOString() }], cached));
    }
    const times = lightByDate.get(date);
    const band = withLiveDisplayWindow(window, now, times);
    const light = usableLightIntervalForDate(date, timezone, times);
    const lastMark = floorToMark(new Date(light.end.getTime() - 1));
    if (!times || band.displayWindowEnd < lastMark) return band;
    return { ...band, displayWindowEnd: lastMark, displayEndReason: 'light' };
  };
}

// NOW can switch to the next surf row an hour before that row's timestamp.
function supportedWindow(
  options: ConditionLimitOptions, window: PersonalizedForecastWindow, start: Date, end: Date,
): { start: Date; end: Date; unknownEnd?: boolean } | null {
  const sourceScore = window.score ?? 0;
  const required = conditionScoreTier(sourceScore);
  const source = window.sourceForecast;
  if (!required || !source) return { start, end };
  const { forecasts, beach, tideSeries, userSkillLevel, rideabilityBand, boardClasses } = options;
  const needsWorthIt = required >= SCORE_THRESHOLDS.GOOD &&
    resolveRecommendationLabel({ beach, forecast: source, score: sourceScore }).label === 'Worth it';
  const supports = (instant: Date): boolean | null => {
    const row = currentHourForecastRow(forecasts, instant);
    if (!row || isFallbackForecastRow(row)) return null;
    if (row.forecast_at === source.forecast_at) return true;
    if (windLimitUnknown(row, beach)) return null;
    const tide = withCurrentTide([row], beach, tideSeries, instant);
    if (tide.skip) return false;
    const score = scoreWindowConditionScore(tide.forecasts[0], beach, userSkillLevel, rideabilityBand, boardClasses, tide.band);
    if (score < required) return false;
    return !needsWorthIt ||
      resolveRecommendationLabel({ beach, forecast: tide.forecasts[0], score }).label === 'Worth it';
  };
  // Trim a weak lead-in. Once the session opens, never bridge a gap.
  const hour = 3_600_000;
  let first: Date | null = null;
  for (let at = start.getTime(); at < end.getTime(); at = (Math.floor(at / hour) + 1) * hour) {
    const instant = new Date(at);
    const supported = supports(instant);
    if (supported) first ??= instant;
    else if (first) return { start: first, end: instant, unknownEnd: supported === null };
    else if (at >= Date.parse(source.forecast_at)) return null;
  }
  return first ? { start: first, end } : null;
}

function refineRankedDisplay(
  display: ReturnType<typeof createRankedWindowDisplay>,
  now: Date,
  options: ConditionLimitOptions & Pick<WindowSelectorOptions, 'tidePassForecasts'>,
): NonNullable<WindowSelectorOptions['refineDisplay']> {
  const limit = createConditionLimit(options, DISPLAY_WINDOW_MINUTES * 60_000);
  const local = { ...options, forecasts: options.forecasts.filter((row) => row.beach_id === options.beach.id) };
  return (window) => {
    const sourceTime = window.sourceForecast && new Date(window.sourceForecast.forecast_at);
    const anchor = sourceTime && sourceTime >= window.start && sourceTime < window.end ? sourceTime : window.start;
    const band = { ...display({ ...window, peakTime: anchor }), peakTime: window.peakTime ?? anchor };
    const pass = window.sourceForecast && options.tidePassForecasts?.get(window.sourceForecast.forecast_at)?.support;
    // The display budget starts when the tide permits surfing. The next row still limits its support.
    if (pass && pass.start > band.displayWindowStart && pass.start < window.end) {
      const shifted = display({ ...window, start: pass.start, peakTime: pass.start });
      band.displayWindowEnd = shifted.displayWindowEnd < pass.rowEnd ? shifted.displayWindowEnd : pass.rowEnd;
      band.displayEndReason = shifted.displayEndReason;
    }
    const conditions = limit(band.displayWindowStart, band.displayWindowEnd);
    if (!conditions) return null;
    const limitStart = new Date(Math.ceil(conditions.start.getTime() / DISPLAY_MARK_MS) * DISPLAY_MARK_MS);
    const limitEnd = floorToMark(conditions.end);
    const supported = conditions.unknownEnd
      ? { start: limitStart, end: limitEnd, unknownEnd: true }
      : supportedWindow(local, window, limitStart, limitEnd);
    if (!supported) return null;
    const { start, end } = supported;
    if (end <= now || end <= start) return null;
    // Missing wind hides the time without extending support past a weaker surf row.
    const unknownWind = window.sourceForecast && windLimitUnknown(window.sourceForecast, options.beach);
    if (unknownWind || supported.unknownEnd || (pass && !conditions.reason && end.getTime() === pass.rowEnd.getTime())) {
      return { ...band, displayWindowStart: start, displayWindowEnd: end, displayEndReason: undefined, currentConditionsEndStatus: 'unknown' };
    }
    // A short remaining session can help someone already there, but does not merit a trip.
    if (now < start && end.getTime() - start.getTime() < 45 * 60_000) return null;
    const displayEndReason = end < limitEnd ? 'forecast' : conditions.reason ??
      (end.getTime() === band.displayWindowEnd.getTime() ? band.displayEndReason : undefined);
    return { ...band, displayWindowStart: start, displayWindowEnd: end, displayEndReason };
  };
}

/** Rate a short pass at the middle of the part supported by this wave row. */
function tidePassForecasts({ beach, forecasts, tideSeries }: ConditionLimitOptions): WindowSelectorOptions['tidePassForecasts'] {
  const band = beachTideBand(beach);
  if (!band || !tideSeries?.length) return undefined;
  const points = tideSeries.map<[number, number]>(({ ts, heightFt }) => [Date.parse(ts), heightFt])
    .filter(([time, height]) => Number.isFinite(time) && Number.isFinite(height))
    .sort(([a], [b]) => a - b);
  const rows = forecasts.filter((row) => row.beach_id === beach.id)
    .sort((a, b) => Date.parse(a.forecast_at) - Date.parse(b.forecast_at));
  const ratings = new Map<string, TidePassForecast>();
  const rate = (row: EnhancedForecastEntity, at: number, support?: TidePassForecast['support']): void => {
    const prediction = withCurrentTide([row], beach, tideSeries, new Date(at));
    if (prediction.band && !prediction.skip) ratings.set(row.forecast_at, { rating: prediction.forecasts[0], support });
  };
  for (const pass of tideIntervals(points, band)) {
    if (!pass.exits) continue;
    const next = rows.findIndex((row) => Date.parse(row.forecast_at) >= pass.start);
    if (next < 1) continue;
    const source = rows[next - 1];
    const sourceTime = Date.parse(source.forecast_at);
    const nextTime = Date.parse(rows[next].forecast_at);
    if (nextTime - sourceTime > 3 * 3_600_000 ||
        pass.end - pass.start > DISPLAY_WINDOW_MINUTES * 60_000 || ratings.has(source.forecast_at)) continue;
    const start = Math.ceil(pass.start / DISPLAY_MARK_MS) * DISPLAY_MARK_MS;
    const end = Math.floor(Math.min(pass.end, nextTime) / DISPLAY_MARK_MS) * DISPLAY_MARK_MS;
    if (nextTime < pass.end) rate(rows[next], nextTime);
    if (end <= start) continue;
    rate(source, (start + end) / 2, { start: new Date(start), rowEnd: new Date(nextTime) });
  }
  return ratings;
}

/** Ranked calls share the row lifetime and the exclusive end the client sees. */
export function liveWindowSelection(
  display: ReturnType<typeof createRankedWindowDisplay>,
  now: Date,
  options: ConditionLimitOptions & Pick<WindowSelectorOptions, 'peakSearchEnd'>,
): Pick<WindowSelectorOptions, 'rowLiveness' | 'refineDisplay' | 'peakSearchEnd' | 'prioritizeActiveWindow' | 'tidePassForecasts'> {
  const passes = tidePassForecasts(options);
  return {
    rowLiveness: 'until-next-row',
    prioritizeActiveWindow: true,
    tidePassForecasts: passes,
    refineDisplay: refineRankedDisplay(display, now, { ...options, tidePassForecasts: passes }),
    // A later row that cannot fit in this session competes as its own
    // candidate. Tide adjustments must not move this peak into that session.
    peakSearchEnd: (start) => {
      const end = new Date(start.getTime() + DISPLAY_WINDOW_MINUTES * 60_000);
      const limit = options.peakSearchEnd?.(start);
      return limit && limit < end ? limit : end;
    },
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
    selectWindows?: typeof selectBestWindows;
  },
): BeachDayWindowAuthority {
  const {
    localDate,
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
  const display = options.rowLiveness === 'until-next-row' || options.prioritizeActiveWindow
    ? createRankedWindowDisplay(daySelectorOptions)
    : (window: PersonalizedForecastWindow) => withLiveDisplayWindow(window, now, options.sunTimesCache?.get(options.beach.id));
  // The app closes a slot at its display end; never send one it reads as passed.
  const isOpen = (window: AuthoritativeWindow): boolean => !liveNow || window.displayWindowEnd > liveNow;
  if (options.rowLiveness === 'until-next-row') {
    daySelectorOptions.forecastPreparationCache = new Map();
    // Keep the peak and sample in the starting daypart. The current
    // conditions can last into the next daypart without moving that peak.
    daySelectorOptions.peakSearchEnd = (start) => daypartEnd(start, timezone);
    if (options.prioritizeActiveWindow) {
      Object.assign(daySelectorOptions, liveWindowSelection(display, now, { ...daySelectorOptions }));
    } else {
      daySelectorOptions.tidePassForecasts = tidePassForecasts(daySelectorOptions);
      daySelectorOptions.refineDisplay = refineRankedDisplay(display, now, daySelectorOptions);
    }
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
    ...(options.prioritizeActiveWindow ? liveWindowSelection(display, now, daySelectorOptions) : {}),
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
