/**
 * Generated condition combinations: every mix of wave size, period, tide phase, tide range,
 * wind-turn hour and onshore strength runs through the real scorer and window selector.
 * The checks are rules any surfer would hold a window to, not expected values.
 */
import {
  scoreWindowConditionScore,
  selectBestWindows,
} from '@/lib/services/discovery/window-selector';
import { findTideRangeExit } from '@/lib/services/discovery/window-selector/tide-boundary-calculator';
import { isWindRuined } from '@/lib/services/discovery/window-selector/window-scorer';
import type { Beach } from '@/types/database';
import type { EnhancedForecastEntity } from '@/types/forecast';

const HOUR_MS = 3_600_000;
const DATE = '2026-10-14';
const TIMEZONE = 'America/Los_Angeles';
const MIDNIGHT = Date.parse(`${DATE}T07:00:00Z`); // 00:00 PDT
const OFFSHORE_DEG = 90;
const SKILL = 'intermediate';

type TideRange = [min: number, max: number, direction: string | null] | null;

const TIDE_RANGES: TideRange[] = [
  null,
  [1, 4.5, 'rising'],
  [1, 4, 'falling'],
  [0.5, 1.5, null],
  [-1, 6, 'rising'],
  [2, 5, 'either'],
];

function beachWith(range: TideRange): Beach {
  return {
    id: 'generated-beach', name: 'Generated Beach', slug: 'generated-beach', timezone: TIMEZONE,
    lat: 33, lon: -117.3, break_type: 'beach', skill_level: null,
    aspect_deg: 270, wind_offshore_deg: OFFSHORE_DEG, wind_offshore_tol_deg: 45,
    swell_window_min_deg: 200, swell_window_max_deg: 320, swell_window_center_deg: 260, swell_window_halfwidth_deg: 60,
    preferred_tide_ft_min: range?.[0] ?? null,
    preferred_tide_ft_max: range?.[1] ?? null,
    preferred_tide_direction: range?.[2] ?? null,
  } as unknown as Beach;
}

interface Day {
  waveFt: number;
  periodS: number;
  turnHour: number;
  onshoreMph: number;
  highTideHour: number;
}

function forecastRow(
  hour: number,
  day: Pick<Day, 'waveFt' | 'periodS' | 'highTideHour'>,
  wind: { mph: number; deg: number },
): EnhancedForecastEntity {
  const at = MIDNIGHT + hour * HOUR_MS;
  const tideAt = (h: number): number => 2.25 + 2.75 * Math.cos((Math.PI * (h - day.highTideHour)) / 6.2);
  return {
    id: `row-${hour}`, beach_id: 'generated-beach',
    forecast_at: new Date(at).toISOString(), forecast_date: DATE, forecast_time: `${String(hour).padStart(2, '0')}:00:00`,
    wave_height: `${day.waveFt} ft`, wave_period: `${day.periodS}s`, wave_direction: 'W',
    swell_1_height: `${day.waveFt * 0.8} ft`, swell_1_period: `${day.periodS}s`, swell_1_direction: '260',
    wind_speed: `${wind.mph} mph`, wind_direction_deg: wind.deg, wind_direction: null,
    tide_height: `${tideAt(hour).toFixed(2)} ft`, tide_status: tideAt(hour + 0.1) > tideAt(hour) ? 'Rising' : 'Falling',
    data_source: 'NOAA_GFS', confidence_score: 80,
    raw_forecast: {
      data_sources: [],
      tide_schedule: Array.from({ length: 8 }, (_, index) => index - 2).map((turn) => ({
        time: (MIDNIGHT + (day.highTideHour + turn * 6.2) * HOUR_MS) / 1000,
        height: turn % 2 === 0 ? 5 : -0.5,
        type: turn % 2 === 0 ? 'high' : 'low',
      })),
    },
  } as unknown as EnhancedForecastEntity;
}

const DAYS: Day[] = [3, 5].flatMap((waveFt) => [9, 14].flatMap((periodS) => [10, 12].flatMap((turnHour) =>
  [8, 12, 16, 24].flatMap((onshoreMph) => [1, 4, 7, 10].map((highTideHour) => (
    { waveFt, periodS, turnHour, onshoreMph, highTideHour }
  ))))));

describe('generated conditions', () => {
  const flags = {
    NEXT_PUBLIC_TIDE_SWING_ENABLED: 'true',
    NEXT_PUBLIC_WAVE_FIT_PLATEAU_ENABLED: 'true',
  };
  const saved = Object.fromEntries(
    [...Object.keys(flags), 'DIRECTION_SCORING_ENABLED'].map((name) => [name, process.env[name]]),
  );

  beforeAll(() => {
    Object.assign(process.env, flags);
    delete process.env.DIRECTION_SCORING_ENABLED;
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterAll(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    jest.restoreAllMocks();
  });

  describe.each(TIDE_RANGES.map((range) => [range ? `${range[0]}-${range[1]} ft ${range[2] ?? 'any'}` : 'none', range] as const))(
    'tide range %s',
    (_name, range) => {
      const beach = beachWith(range);

      it.each([5, 8])('ends or avoids a window when the wind turns onshore, asked at %i:00', (nowHour) => {
        const failures: string[] = [];
        for (const day of DAYS) {
          const rows = Array.from({ length: 16 }, (_, index) => index + 5).map((hour) => forecastRow(
            hour, day,
            hour < day.turnHour ? { mph: 4, deg: OFFSHORE_DEG } : { mph: day.onshoreMph, deg: OFFSHORE_DEG + 180 },
          ));
          const [window] = selectBestWindows({
            forecasts: rows, beach, userPrefs: null, userSkillLevel: SKILL,
            now: new Date(MIDNIGHT + nowHour * HOUR_MS), maxWindows: 1,
          });
          const label = JSON.stringify(day);
          if (!window) {
            failures.push(`no window: ${label}`);
            continue;
          }
          const turn = MIDNIGHT + day.turnHour * HOUR_MS;
          const start = window.start.getTime();
          const ruined = isWindRuined(rows[day.turnHour - 5], beach);
          if (ruined && start < turn && window.end.getTime() > turn) {
            failures.push(`runs ${((window.end.getTime() - turn) / 60_000).toFixed(0)} min past the turn: ${label}`);
          }
          // Lit rows with at least a session left before the turn.
          const cleanBest = Math.max(...rows
            .filter((_, index) => index + 5 >= Math.max(nowHour, 7) && index + 5 < day.turnHour - 1)
            .map((row) => scoreWindowConditionScore(row, beach, SKILL)));
          if (start >= turn && cleanBest - (window.score ?? 0) >= 10) {
            failures.push(`rated ${window.score} after the turn over a clean ${cleanBest}: ${label}`);
          }
        }
        expect(failures).toEqual([]);
      });

      it('rates onshore below offshore past a light breeze, and never above lighter onshore', () => {
        const failures: string[] = [];
        for (const day of DAYS.filter(({ turnHour, onshoreMph }) => turnHour === 10 && onshoreMph === 8)) {
          let lighter = Infinity;
          for (const mph of [4, 7, 10, 12, 15, 18, 22, 26]) {
            const score = (deg: number): number =>
              scoreWindowConditionScore(forecastRow(9, day, { mph, deg }), beach, SKILL);
            const onshore = score(OFFSHORE_DEG + 180);
            const offshore = score(OFFSHORE_DEG);
            // Past a light breeze onshore has to cost something. A tide cap can hold both at the same score,
            // and from 22 mph both are a skip.
            const ignored = !range && mph >= 7 && mph < 22 && onshore === offshore && offshore > 0;
            if (onshore > offshore || ignored || onshore > lighter) failures.push(`${mph} mph: ${JSON.stringify(day)}`);
            lighter = onshore;
          }
        }
        expect(failures).toEqual([]);
      });
    },
  );

  it('treats the tide as out of range once it has crossed the top of the range', () => {
    const at = (hour: number): Date => new Date(MIDNIGHT + hour * HOUR_MS);
    const row = forecastRow(5, { waveFt: 3, periodS: 9, highTideHour: 6 }, { mph: 4, deg: OFFSHORE_DEG });
    row.raw_forecast = {
      tide_schedule: [[0, 0], [6, 6], [12, 0]].map(([hour, height]) => ({
        time: at(hour).getTime() / 1000, height, type: height ? 'high' : 'low',
      })),
    } as unknown as EnhancedForecastEntity['raw_forecast'];
    const beach = beachWith([1, 5, 'rising']);
    // The tide passes 5 ft at about 4:24; a straight line between the turns says 5:00.
    expect(findTideRangeExit([row], beach, at(4.9))).toBeNull();
    expect(findTideRangeExit([row], beach, at(4))?.getTime()).toBeCloseTo(at(4.392).getTime(), -5);
  });

  it('moves to a later clean start when wind leaves the best low-rated one too short', () => {
    const calm = { mph: 3, deg: OFFSHORE_DEG };
    const windy = { mph: 24, deg: OFFSHORE_DEG + 180 };
    const rows = Array.from({ length: 11 }, (_, index) => index + 6).map((hour) => forecastRow(
      hour,
      { waveFt: 0.5, periodS: hour === 6 ? 14 : 6, highTideHour: 9 },
      hour === 7 || hour === 8 ? windy : calm,
    ));
    const [window] = selectBestWindows({
      forecasts: rows, beach: beachWith(null), userPrefs: null, userSkillLevel: SKILL,
      now: new Date(MIDNIGHT + 5 * HOUR_MS), maxWindows: 1,
      sunTimesCache: new Map([['generated-beach', { sunrises: [new Date(MIDNIGHT + 6.95 * HOUR_MS)], sunsets: [new Date(MIDNIGHT + 18.4 * HOUR_MS)] }]]),
    });
    expect(window?.start.getTime()).toBeGreaterThanOrEqual(MIDNIGHT + 9 * HOUR_MS);
  });
});
