/** @jest-environment node */
jest.mock('@/lib/middleware/api-wrappers', () => {
  const actual = jest.requireActual('@/lib/middleware/api-wrappers');
  return { ...actual, withAuth: (handler: (request: Request, context: unknown) => unknown) => (request: Request) => handler(request, {
    user: { id: 'test-user' }, params: {}, supabase: require('@/lib/supabase/server').createSupabaseServiceRoleClient(),
  }), withRateLimit: (handler: unknown) => handler };
});
jest.mock('@/lib/services/forecast/v5-display-gate', () => ({ applyV51DisplayOverrideToForecasts: async (rows: unknown[]) => rows }));
jest.mock('@/lib/recommendations/major-event-hold/config', () => ({ MAJOR_EVENT_HOLD_MODE: 'off' }));
/** NOW and scoped current-row calls score independently of usable light. */

import * as windowScorer from '@/lib/services/discovery/window-selector/window-scorer';
import { selectBestWindows, type WindowSelectorOptions } from '@/lib/services/discovery/window-selector';
import pontoSnapshot from '@/__tests__/fixtures/ponto-now-window-20260911.json';
import { at as pipesAt, beach as pipes, noTidePreference, forecasts as pipesRows, tideSeries, laterTideSeries, laterForecasts, shiftedPipes } from './__fixtures__/pipes-window';
import type { Beach } from '@/types/database';
import type { EnhancedForecastEntity } from '@/types/forecast';

const BEACH_TZ = 'America/Los_Angeles';

// San Diego, 2026-04-15 (PDT = UTC-7): sunrise 06:21, sunset 19:31.
const SUN_TIME_ROWS = [
  {
    beach_id: 'beach-1',
    sunrise_utc: '2026-04-14T13:23:00.000Z', // 06:23 PDT Apr 14
    sunset_utc: '2026-04-15T02:30:00.000Z', // 19:30 PDT Apr 14
  },
  {
    beach_id: 'beach-1',
    sunrise_utc: '2026-04-15T13:21:00.000Z', // 06:21 PDT Apr 15
    sunset_utc: '2026-04-16T02:31:00.000Z', // 19:31 PDT Apr 15
  },
];

let mockBeach: Partial<Beach> = {
  id: 'beach-1',
  name: 'Ocean Beach',
  slug: 'ocean-beach',
  lat: 32.7157,
  lon: -117.1611,
  city: 'San Diego',
  state: 'CA',
  is_private: false,
  skill_level: 'intermediate',
};

const mockState = {
  forecasts: [] as Partial<EnhancedForecastEntity>[],
  tides: [] as Array<Record<string, unknown>>,
  matchEnabled: false,
  favorites: [] as Beach[],
  customSpots: [] as Array<Record<string, unknown>>,
  userSkillLevel: 'intermediate' as 'intermediate' | null,
  sunTimeRows: SUN_TIME_ROWS as Array<Record<string, unknown>>,
};

/**
 * Chainable thenable that ignores filters and resolves to the rows configured
 * for its table. Discovery only reads from these tables, so per-table fixtures
 * are enough — the assertions here are about window selection, not queries.
 */
// PostgREST builders expose .abortSignal(); the bulk route calls it on rpc() results.
function abortable<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  return jest.fn((...args: A) => {
    const result = fn(...args);
    return Object.assign(result, { abortSignal: () => result });
  });
}

function makeQuery(rows: unknown[]): unknown {
  let single = false;
  const chain: unknown = new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop === 'symbol') return undefined;
        if (prop === 'single' || prop === 'maybeSingle') return () => { single = true; return chain; };
        if (prop === 'then') {
          return (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
            Promise.resolve(resolve({ data: (single ? rows[0] ?? null : rows) as unknown[], error: null }));
        }
        return () => chain;
      },
    }
  );
  return chain;
}

jest.mock('@/lib/services/discovery/window-selector/window-scorer', () => {
  const actual = jest.requireActual('@/lib/services/discovery/window-selector/window-scorer');
  return { ...actual, scoreWindowConditionScore: jest.fn(actual.scoreWindowConditionScore) };
});

jest.mock('@/lib/services/discovery/window-selector', () => {
  const actual = jest.requireActual('@/lib/services/discovery/window-selector');
  return { ...actual, selectBestWindows: jest.fn(actual.selectBestWindows) };
});

jest.mock('@/lib/supabase/server', () => ({
  createSupabaseServiceRoleClient: jest.fn(() => ({
    from: jest.fn((table: string) => {
      if (table === 'beaches') return makeQuery([mockBeach]);
      if (table === 'profiles') return makeQuery([{ experience_level: 'intermediate' }]);
      if (table === 'user_entitlements') return makeQuery([{ is_pro: true }]);
      if (table === 'enhanced_forecasts') return makeQuery(mockState.forecasts);
      if (table === 'sun_times') return makeQuery(mockState.sunTimeRows);
      if (table === 'tide_forecasts') return makeQuery(mockState.tides);
      if (table === 'county_beach_advisory_runs') {
        return makeQuery([
          {
            id: 'county-run-now-mode',
            fetched_at: new Date().toISOString(),
            status: 'completed',
            source_identifier: 'county-san-diego-dehq-sdbeachinfo',
          },
        ]);
      }
      return makeQuery([]);
    }),
    rpc: abortable(async (name: string, args: { p_slots?: Array<{ beach_id: string; forecast_at: string }> }) => {
      const personalization = { entitlement: { is_pro: true }, matches: (args.p_slots ?? []).map((slot) => ({
        ...slot, result: { state: 'ready', score: 6.4, label: 'FAIR', confidence: 'high', sessions_in_profile: 39, reason_bullets: ['Similar conditions'] },
      })) };
      if (name === 'get_week_scout_personalization') return { data: mockState.matchEnabled ? personalization : { matches: [] }, error: null };
      if (name === 'get_bulk_forecast_decision_context') return { data: { beaches: [mockBeach], profile: { experience_level: 'intermediate' }, boards: [], sun_times: mockState.sunTimeRows, personalization, water_quality: { county_beach_advisory_runs: [{ id: 'run', fetched_at: new Date().toISOString(), status: 'completed', source_identifier: 'county-san-diego-dehq-sdbeachinfo' }] } }, error: null };
      return { data: [], error: null };
    }),
  })),
}));

jest.mock('@/lib/services/discovery/candidate-pool-builder', () => ({
  CANDIDATE_POOL_LIMIT: 60,
  MAX_CANDIDATE_RADIUS_MILES: 100,
  buildCandidatePool: jest.fn(async () => ({
    candidates: [mockBeach],
    preferredWaveSize: null,
    userSkillLevel: mockState.userSkillLevel,
    preferredBreakType: null,
  })),
}));

jest.mock('@/lib/services/discovery/forecast-batch-fetcher', () => ({
  batchFetchForecasts: jest.fn(async (beaches: Beach[]) => ({
    successful: beaches.map((beach) => ({ beach, forecasts: mockState.forecasts.map((row) => ({ ...row, beach_id: beach.id })) })),
    failed: [],
    staleCount: 0,
  })),
}));

jest.mock('@/lib/services/discovery/response-formatter', () => ({
  ...jest.requireActual('@/lib/services/discovery/response-formatter'),
  enrichWithPhotos: jest.fn(async (recs: unknown[]) => recs),
}));

jest.mock('@/lib/services/discovery/personalization-layer', () => ({
  fetchPersonalizationContext: jest.fn(async () => ({
    implicitPrefs: null,
    learnedPrefs: null,
    affinityMap: new Map(),
    preferredBreakType: null,
    implicitWeight: 0,
  })),
  calculatePersonalizationBonus: jest.fn(() => ({
    total: 0,
    affinityBonus: 0,
    personalizationBonus: 0,
    reasons: [],
  })),
}));

jest.mock('@/lib/services/preference-learning-service', () => ({
  getUserSurfPreferences: jest.fn(async () => null),
}));

jest.mock('@/lib/services/beach-query-service', () => ({
  getFavoriteBeachesFromDb: jest.fn(async () => ({ success: true, data: mockState.favorites, customSpots: mockState.customSpots })),
}));

jest.mock('@/lib/utils/timezone-utils.server', () => ({
  getTimezoneFromCoords: jest.fn(() => BEACH_TZ),
}));

jest.mock('@/lib/logger', () => ({
  createContextLogger: jest.fn(() => ({
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  })),
}));

// Import after mocks
import { discoverSurfSpots } from '@/lib/services/discovery/surf-discovery-orchestrator';

const USER_ID = 'test-user-now';
const USER_LOCATION = { lat: 32.7157, lon: -117.1611 };

function forecastAt(id: string, iso: string): Partial<EnhancedForecastEntity> {
  return {
    id,
    beach_id: 'beach-1',
    forecast_at: iso,
    forecast_date: iso.split('T')[0],
    forecast_time: iso.split('T')[1].slice(0, 8),
    wave_height: '3.5',
    wave_period: '12s',
    wind_speed: '8',
    wind_direction: 'W',
    wind_direction_deg: 270,
    tide_status: 'Rising',
    data_source: 'CDIP',
    confidence_score: 85,
  } as Partial<EnhancedForecastEntity>;
}

function forecastAtLocal(
  id: string,
  forecastAtUtc: string,
  forecastDate: string,
  forecastTime: string,
): Partial<EnhancedForecastEntity> {
  return {
    ...forecastAt(id, forecastAtUtc),
    forecast_date: forecastDate,
    forecast_time: `${forecastTime}:00`,
  };
}

async function discoverNow() {
  return discoverSurfSpots(USER_ID, {
    userLocation: USER_LOCATION,
    discoveryMode: 'now',
    maxResults: 5,
  });
}

async function discoverScoped(forecastAt: string) {
  return discoverSurfSpots(USER_ID, {
    userLocation: USER_LOCATION,
    forecastAt,
    maxResults: 5,
  });
}

describe('discoverSurfSpots - now mode attaches light without gating scores', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockState.sunTimeRows = SUN_TIME_ROWS;
    mockState.userSkillLevel = 'intermediate';
  });

  afterEach(() => {
    jest.useRealTimers();
  });
  it('accepts a pre-sunrise bucket when its interval overlaps first light', async () => {
    // 05:55 PDT on 2026-04-15; the bucket runs 05:00–08:00 and first light is 05:51.
    jest.setSystemTime(new Date('2026-04-15T12:55:00.000Z'));
    mockState.forecasts = [
      forecastAtLocal('dawn-bucket', '2026-04-15T12:00:00.000Z', '2026-04-15', '05:00'),
      forecastAtLocal('morning-bucket', '2026-04-15T15:00:00.000Z', '2026-04-15', '08:00'),
    ];

    const result = await discoverNow();

    expect(result.recommendations[0]?.forecast.id).toBe('dawn-bucket');
  });
  it('returns an after-dark reason and next first light for a dark active bucket', async () => {
    jest.setSystemTime(new Date('2026-04-16T05:00:00Z')); // 22:00 PDT
    mockState.forecasts = [
      forecastAtLocal('evening', '2026-04-16T04:00:00Z', '2026-04-15', '21:00'),
      forecastAtLocal('night', '2026-04-16T06:00:00Z', '2026-04-15', '23:00'),
    ];
    const result = await discoverNow();
    expect(result.recommendations).toHaveLength(1);
    expect(result.isDark).toBe(true);
    expect(result.daylightAvailability).toMatchObject({ reasonCode: 'after_dark' });
    expect(result.daylightAvailability?.nextWindowStart).toBe('2026-04-16T13:00:00.000Z');
  });
  it('scores the dark current row when later good rows extend through dawn', async () => {
    jest.setSystemTime(new Date('2026-04-16T09:00:00Z')); // 02:00 PDT
    mockState.forecasts = ['02:00', '03:00', '04:00', '05:00', '06:00'].map((time) =>
      forecastAtLocal(
        time,
        `2026-04-16T${String(Number(time.slice(0, 2)) + 7).padStart(2, '0')}:00:00Z`,
        '2026-04-16',
        time,
      ),
    );

    const result = await discoverNow();

    expect(result.recommendations).toHaveLength(1);
    expect(result.isDark).toBe(true);
    expect(result.daylightAvailability).toMatchObject({ reasonCode: 'after_dark' });
  });
  it('returns after-dark when no forecast bucket covers the dark current time', async () => {
    jest.setSystemTime(new Date('2026-04-16T05:00:00Z')); // 22:00 PDT
    mockState.forecasts = [];

    const result = await discoverNow();

    expect(result.recommendations).toEqual([]);
    expect(result.daylightAvailability).toMatchObject({
      reasonCode: 'after_dark',
      nextWindowStart: '2026-04-16T13:00:00.000Z',
    });
  });
  it('returns after-dark guidance for a scoped call at a dark forecast hour', async () => {
    const forecastAt = '2026-04-16T09:00:00.000Z'; // 02:00 PDT
    jest.setSystemTime(new Date(forecastAt));
    mockState.forecasts = ['02:00', '03:00', '04:00', '05:00', '06:00'].map((time) =>
      forecastAtLocal(
        `scoped-${time}`,
        `2026-04-16T${String(Number(time.slice(0, 2)) + 7).padStart(2, '0')}:00:00Z`,
        '2026-04-16',
        time,
      ),
    );

    const result = await discoverScoped(forecastAt);

    expect(result.recommendations).toHaveLength(1);
    expect(result.isDark).toBe(true);
    expect(result.daylightAvailability).toMatchObject({
      reasonCode: 'after_dark',
      // No April 16 sun_times row. First light is 30 minutes before the 06:18:56 PDT sunrise.
      nextWindowStart: '2026-04-16T12:48:56.695Z',
    });
  });
  it('keeps a sunset-edge active bucket through the last-light allowance', async () => {
    jest.setSystemTime(new Date('2026-04-16T01:45:00Z')); // 18:45 PDT
    mockState.forecasts = [
      forecastAtLocal('evening', '2026-04-16T01:00:00Z', '2026-04-15', '18:00'),
      forecastAtLocal('night', '2026-04-16T04:00:00Z', '2026-04-15', '21:00'),
    ];
    const result = await discoverNow();
    expect(result.recommendations[0]?.forecast.id).toBe('evening');
    expect(result.recommendations[0]?.window.end).toEqual(new Date('2026-04-16T04:00:00Z'));
  });
  it('preserves current forecast context beyond sunset', async () => {
    // 18:30 PDT on 2026-04-15, one hour before the 19:31 sunset.
    jest.setSystemTime(new Date('2026-04-16T01:30:00.000Z'));
    mockState.forecasts = [
      forecastAt('evening-bucket', '2026-04-16T01:00:00.000Z'), // 18:00 PDT
      forecastAt('post-sunset-bucket', '2026-04-16T04:00:00.000Z'), // 21:00 PDT
    ];

    const result = await discoverNow();

    expect(result.recommendations).toHaveLength(1);
    expect(result.recommendations[0].forecast.id).toBe('evening-bucket');
    expect(result.recommendations[0].window.end).toEqual(new Date('2026-04-16T04:00:00.000Z'));
  });
  it('keeps equally suitable forecasts open beyond the next data timestamp', async () => {
    jest.setSystemTime(new Date('2026-04-15T16:57:00Z'));
    mockState.forecasts = [15, 18, 21, 24].map((hour) =>
      forecastAt(`hour-${hour}`, new Date(Date.UTC(2026, 3, 15, hour)).toISOString()));
    const result = await discoverNow();
    const rec = result.recommendations[0];
    expect(rec.forecast.id).toBe('hour-15');
    expect(rec.window.start).toEqual(new Date('2026-04-15T15:00:00Z'));
    expect(rec.window.end).toEqual(new Date('2026-04-16T00:00:00Z'));
    expect(rec.window.peakTime).toEqual(new Date('2026-04-15T16:57:00Z'));
  });
  it.each([
    { wave_height: '0.2' },
    { wind_speed: '35' },
    { wave_height: null },
    { wind_speed: null },
    { wave_period: null },
  ])('stops at deterioration or missing conditions: %j', async (change) => {
    jest.setSystemTime(new Date('2026-04-15T16:57:00Z'));
    mockState.forecasts = [15, 18, 21, 24].map((hour) => ({
      ...forecastAt(`hour-${hour}`, new Date(Date.UTC(2026, 3, 15, hour)).toISOString()),
      ...(hour === 21 ? change : {}),
    }));
    const result = await discoverNow();
    expect(result.recommendations[0].window.end).toEqual(new Date('2026-04-15T21:00:00Z'));
    // The display keeps the 150-minute band from the 15:00Z row.
    expect(result.recommendations[0].window.displayWindowEnd).toEqual(new Date('2026-04-15T17:30:00Z'));
    // The 21:00 change limits the raw run. The active 15:00 band ends much earlier.
    expect(result.recommendations[0].window.currentConditionsEnd).toEqual(new Date('2026-04-15T17:30:00Z'));
    expect(result.recommendations[0].window.currentConditionsEndStatus).toBeUndefined();
    expect(result.recommendations[0].forecast.id).toBe('hour-15');
  });
  it('uses actual irregular timestamps and stops before an uncovered gap', async () => {
    jest.setSystemTime(new Date('2026-04-15T16:57:00Z'));
    mockState.forecasts = ['15:00', '16:30', '18:45', '23:30'].map((time) =>
      forecastAt(time, `2026-04-15T${time}:00Z`));
    const result = await discoverNow();
    expect(result.recommendations[0].window.end).toEqual(new Date('2026-04-15T18:45:00Z'));
    expect(result.recommendations[0].window.displayWindowEnd).toEqual(new Date('2026-04-15T18:45:00Z'));
    expect(result.recommendations[0].window.currentConditionsEndStatus).toBe('unknown');
    expect(result.recommendations[0].window.currentConditionsEnd).toBeUndefined();
  });
  it('does not select a later good session when the current conditions are poor', async () => {
    jest.setSystemTime(new Date('2026-04-15T16:57:00Z'));
    mockState.forecasts = [15, 18, 21].map((hour) => ({
      ...forecastAt(`hour-${hour}`, new Date(Date.UTC(2026, 3, 15, hour)).toISOString()),
      ...(hour === 15 ? { wave_height: '0.2' } : {}),
    }));
    const result = await discoverNow();
    expect(result.recommendations[0].forecast.id).toBe('hour-15');
    expect(result.recommendations[0].window.end).toEqual(new Date('2026-04-15T18:00:00Z'));
  });
  it('preserves an extended run beyond last light', async () => {
    jest.setSystemTime(new Date('2026-04-16T00:30:00Z'));
    mockState.forecasts = [0, 1, 2, 3, 4].map((hour) =>
      forecastAt(`hour-${hour}`, new Date(Date.UTC(2026, 3, 16, hour)).toISOString()));
    const result = await discoverNow();
    expect(result.recommendations[0].window.end).toEqual(new Date('2026-04-16T04:00:00Z'));
  });
  it('does not extend a night reading into the next beach-local day', async () => {
    jest.setSystemTime(new Date('2026-04-16T04:30:00Z'));
    mockState.forecasts = [3, 6, 9, 12].map((hour) =>
      forecastAt(`hour-${hour}`, new Date(Date.UTC(2026, 3, 16, hour)).toISOString()));
    const result = await discoverNow();
    expect(result.recommendations[0].window.end).toEqual(new Date('2026-04-16T06:00:00Z'));
    expect(result.isDark).toBe(true);
  });
  it.each([15, 16])('lets matching consecutive-day forecasts repeat a supported end on April %s', async (day) => {
    jest.setSystemTime(new Date(Date.UTC(2026, 3, day, 16, 57)));
    mockState.forecasts = [15, 18, 21].map((hour) => ({
      ...forecastAt(`day-${day}-hour-${hour}`, new Date(Date.UTC(2026, 3, day, hour)).toISOString()),
      ...(hour === 21 ? { wave_height: '0.2' } : {}),
    }));
    const result = await discoverNow();
    expect(result.recommendations[0].window.end).toEqual(new Date(Date.UTC(2026, 3, day, 21)));
  });

  it.each(pontoSnapshot.cases)('preserves the supported Ponto window at $now', async (expected) => {
    jest.setSystemTime(new Date(expected.now));
    mockState.forecasts = pontoSnapshot.rows.map((row) => ({ ...row, beach_id: 'beach-1' }));
    mockState.sunTimeRows = [];
    const result = await discoverNow();
    const rec = result.recommendations[0];
    expect(rec.score).toBe(expected.score);
    expect(new Date(rec.forecast.forecast_at)).toEqual(new Date(expected.start));
    expect(JSON.parse(JSON.stringify(rec.window))).toMatchObject({
      start: expected.start, end: expected.end, peakTime: expected.now, timezone: BEACH_TZ,
    });
  });

  it('uses the displayed default skill score when deciding the current rating window', async () => {
    jest.setSystemTime(new Date('2026-04-15T16:57:00Z'));
    mockState.userSkillLevel = null;
    mockState.forecasts = [15, 18, 21].map((hour) =>
      forecastAt(`hour-${hour}`, new Date(Date.UTC(2026, 3, 15, hour)).toISOString()));
    const result = await discoverNow();
    expect(result.recommendations[0].window.score).toBe(result.recommendations[0].score);
  });

  it('honors the shared scorer decision ceiling at the next affected forecast', async () => {
    jest.setSystemTime(new Date('2026-04-15T16:57:00Z'));
    mockState.forecasts = [15, 18, 21, 24].map((hour) =>
      forecastAt(`hour-${hour}`, new Date(Date.UTC(2026, 3, 15, hour)).toISOString()));
    const originalScore = jest.requireActual<typeof windowScorer>(
      '@/lib/services/discovery/window-selector/window-scorer',
    ).scoreWindowConditionScore;
    const scorer = jest.mocked(windowScorer.scoreWindowConditionScore).mockImplementation((forecast, ...args) =>
      forecast.id === 'hour-21' ? 0 : originalScore(forecast, ...args));
    try {
      const result = await discoverNow();
      expect(result.recommendations[0].window.end).toEqual(new Date('2026-04-15T21:00:00Z'));
    } finally {
      scorer.mockImplementation(originalScore);
    }
  });

});

describe('September 23 Ponto NOW regression', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockState.sunTimeRows = [{ beach_id: 'beach-1', sunrise_utc: '2026-09-23T13:39:00Z', sunset_utc: '2026-09-24T01:45:00Z' }];
    mockState.forecasts = require('@/__tests__/fixtures/ponto-now-20260923.json');
    jest.mocked(windowScorer.scoreWindowConditionScore).mockReturnValue(94);
  });
  afterEach(() => {
    jest.mocked(windowScorer.scoreWindowConditionScore).mockImplementation(jest.requireActual('@/lib/services/discovery/window-selector/window-scorer').scoreWindowConditionScore);
    jest.useRealTimers();
  });
  it.each([
    ['06:00', '13:00', '12:00', true], ['06:30', '13:30', '12:00', false],
    ['09:00', '16:00', '15:00', false], ['02:00', '09:00', '09:00', true],
  ])('scores NOW at %s PT with context covering the supporting row', async (_local, utc, support, dark) => {
    jest.setSystemTime(new Date(`2026-09-23T${utc}:00Z`));
    const supportAt = `2026-09-23T${support}:00.000Z`;
    for (const response of [await discoverNow(), await discoverScoped(supportAt)]) {
      const rec = response.recommendations[0];
      expect(response.recommendations).toHaveLength(1);
      expect(rec.score).toBe(94);
      expect(rec.verdict).toBe('go');
      expect(rec.conditionLabel).toBe('GOOD');
      expect(rec.window.start.getTime()).toBeLessThanOrEqual(Date.parse(supportAt));
      expect(rec.window.end.getTime()).toBeGreaterThan(Date.now());
      expect(response).toMatchObject({ firstLight: '2026-09-23T13:09:00.000Z', lastLight: '2026-09-24T02:05:00.000Z', isDark: dark });
      expect(response.nextWindowStart).toBe(dark ? '2026-09-23T13:09:00.000Z' : undefined);
    }
  });
});


describe('scoped light describes the scoped hour, not the request time', () => {
  // Wed 2026-09-23 first light 06:09 PDT, last light 19:05 PDT; Thu 06:10 / 19:03.
  const SEPTEMBER_SUN = [
    { beach_id: 'beach-1', sunrise_utc: '2026-09-23T13:39:00Z', sunset_utc: '2026-09-24T01:45:00Z' },
    { beach_id: 'beach-1', sunrise_utc: '2026-09-24T13:40:00Z', sunset_utc: '2026-09-25T01:43:00Z' },
  ];
  beforeEach(() => {
    jest.useFakeTimers();
    mockState.sunTimeRows = SEPTEMBER_SUN;
    mockState.userSkillLevel = 'intermediate';
  });
  afterEach(() => {
    mockState.sunTimeRows = SUN_TIME_ROWS;
    jest.useRealTimers();
  });

  it('reports a future daylight hour as light when asked after dark', async () => {
    jest.setSystemTime(new Date('2026-09-24T03:40:00Z')); // Wed 20:40 PDT
    mockState.forecasts = [
      forecastAtLocal('thu-09', '2026-09-24T16:00:00Z', '2026-09-24', '09:00'),
      forecastAtLocal('thu-12', '2026-09-24T19:00:00Z', '2026-09-24', '12:00'),
      forecastAtLocal('thu-15', '2026-09-24T22:00:00Z', '2026-09-24', '15:00'),
    ];

    const result = await discoverScoped('2026-09-24T19:00:00.000Z'); // Thu 12:00 PDT

    const light = { isDark: false, firstLight: '2026-09-24T13:10:00.000Z', lastLight: '2026-09-25T02:03:00.000Z' };
    expect(result).toMatchObject(light);
    expect(result.recommendations[0]).toMatchObject(light);
    expect(result.nextWindowStart).toBeUndefined();
    expect(result.daylightAvailability).toBeUndefined();
  });

  it('reports a future night hour as dark when asked in daylight', async () => {
    jest.setSystemTime(new Date('2026-09-23T19:00:00Z')); // Wed 12:00 PDT
    mockState.forecasts = [
      forecastAtLocal('wed-17', '2026-09-24T00:00:00Z', '2026-09-23', '17:00'),
      forecastAtLocal('wed-20', '2026-09-24T03:00:00Z', '2026-09-23', '20:00'),
      forecastAtLocal('wed-23', '2026-09-24T06:00:00Z', '2026-09-23', '23:00'),
    ];

    const result = await discoverScoped('2026-09-24T03:00:00.000Z'); // Wed 20:00 PDT

    const light = {
      isDark: true,
      firstLight: '2026-09-23T13:09:00.000Z',
      lastLight: '2026-09-24T02:05:00.000Z',
      nextWindowStart: '2026-09-24T13:10:00.000Z',
    };
    expect(result).toMatchObject(light);
    expect(result.recommendations[0]).toMatchObject(light);
    expect(result.daylightAvailability).toEqual({
      reasonCode: 'after_dark',
      nextWindowStart: '2026-09-24T13:10:00.000Z',
      timezone: BEACH_TZ,
      beachId: 'beach-1',
    });
  });

  it('describes a future dawn row by its interval, not its dark start instant', async () => {
    jest.setSystemTime(new Date('2026-09-24T03:40:00Z')); // Wed 20:40 PDT
    mockState.forecasts = [
      forecastAtLocal('thu-02', '2026-09-24T09:00:00Z', '2026-09-24', '02:00'),
      forecastAtLocal('thu-05', '2026-09-24T12:00:00Z', '2026-09-24', '05:00'),
      forecastAtLocal('thu-08', '2026-09-24T15:00:00Z', '2026-09-24', '08:00'),
    ];

    const result = await discoverScoped('2026-09-24T12:00:00.000Z'); // 05:00–08:00 overlaps 06:10 first light

    expect(result).toMatchObject({ isDark: false, firstLight: '2026-09-24T13:10:00.000Z' });
    expect(result.nextWindowStart).toBeUndefined();
    expect(result.daylightAvailability).toBeUndefined();
  });

  // Home NOW asks with the row its current hour interpolates from, which is the
  // next row in the last hour of a 3-hour step; its light must stay request-time.
  it.each([
    ['dusk, still light at 19:02 with the 20:00 row', '2026-09-24T02:02:00Z', [
      forecastAtLocal('wed-17', '2026-09-24T00:00:00Z', '2026-09-23', '17:00'),
      forecastAtLocal('wed-20', '2026-09-24T03:00:00Z', '2026-09-23', '20:00'),
      forecastAtLocal('wed-23', '2026-09-24T06:00:00Z', '2026-09-23', '23:00'),
    ], '2026-09-24T03:00:00.000Z', false, undefined],
    ['dawn, still dark at 04:30 with the 05:00 row', '2026-09-24T11:30:00Z', [
      forecastAtLocal('thu-02', '2026-09-24T09:00:00Z', '2026-09-24', '02:00'),
      forecastAtLocal('thu-05', '2026-09-24T12:00:00Z', '2026-09-24', '05:00'),
      forecastAtLocal('thu-08', '2026-09-24T15:00:00Z', '2026-09-24', '08:00'),
    ], '2026-09-24T12:00:00.000Z', true, '2026-09-24T13:10:00.000Z'],
  ] as const)('keeps Home NOW on request-time light: %s', async (_label, now, rows, forecastAt, dark, nextWindowStart) => {
    jest.setSystemTime(new Date(now));
    mockState.forecasts = [...rows];

    const result = await discoverScoped(forecastAt);

    expect(result.isDark).toBe(dark);
    expect(result.nextWindowStart).toBe(nextWindowStart);
    expect(result.daylightAvailability?.reasonCode).toBe(dark ? 'after_dark' : undefined);
    expect(result.daylightAvailability?.nextWindowStart).toBe(nextWindowStart);
  });
});


describe('immediate windows never present an end past last light', () => {
  // Wed 2026-09-23 last light 19:05 PDT (02:05Z); the 20:00 row starts in the dark.
  const rows = [
    forecastAtLocal('wed-17', '2026-09-24T00:00:00Z', '2026-09-23', '17:00'),
    forecastAtLocal('wed-20', '2026-09-24T03:00:00Z', '2026-09-23', '20:00'),
    forecastAtLocal('wed-23', '2026-09-24T06:00:00Z', '2026-09-23', '23:00'),
  ];
  const LAST_LIGHT = '2026-09-24T02:05:00.000Z';
  /** The last 15-minute mark before last light. */
  const LAST_MARK = '2026-09-24T02:00:00.000Z';

  beforeEach(() => {
    jest.useFakeTimers();
    mockState.sunTimeRows = [
      { beach_id: 'beach-1', sunrise_utc: '2026-09-23T13:39:00Z', sunset_utc: '2026-09-24T01:45:00Z' },
    ];
    mockState.userSkillLevel = 'intermediate';
    mockState.forecasts = rows;
  });
  afterEach(() => {
    mockState.sunTimeRows = SUN_TIME_ROWS;
    jest.useRealTimers();
  });

  it('ends a scoped 17:00 row before last light in display bounds while the raw end stays open', async () => {
    jest.setSystemTime(new Date('2026-09-24T00:01:00Z')); // 17:01 PDT

    const result = await discoverScoped('2026-09-24T00:00:00.000Z');
    const { window } = result.recommendations[0];

    expect(result.isDark).toBe(false);
    expect(result.lastLight).toBe(LAST_LIGHT);
    expect(window.displayWindowStart?.toISOString()).toBe('2026-09-24T00:00:00.000Z');
    expect(window.displayWindowEnd?.toISOString()).toBe(LAST_MARK);
    // NOW lists and the open-window check read the raw end, which must not be trimmed.
    expect(window.end.getTime()).toBeGreaterThan(Date.parse(LAST_LIGHT));
  });

  it('ends the NOW window before last light in display bounds too', async () => {
    jest.setSystemTime(new Date('2026-09-24T00:01:00Z'));

    const result = await discoverNow();
    const { window } = result.recommendations[0];

    expect(window.displayWindowEnd?.toISOString()).toBe(LAST_MARK);
    expect(window.end.getTime()).toBeGreaterThan(Date.parse(LAST_LIGHT));
  });

  it('keeps the rating and the untrimmed display window for a scoped row that starts in the dark', async () => {
    jest.setSystemTime(new Date('2026-09-24T00:01:00Z')); // 17:01 PDT
    const lightRow = (await discoverScoped('2026-09-24T00:00:00.000Z')).recommendations[0];
    jest.setSystemTime(new Date('2026-09-24T03:01:00Z')); // 20:01 PDT

    const result = await discoverScoped('2026-09-24T03:00:00.000Z');
    const rec = result.recommendations[0];

    expect(result.isDark).toBe(true);
    expect(result.recommendations).toHaveLength(1);
    expect(rec.score).toBe(lightRow.score);
    expect(rec.verdict).toBe(lightRow.verdict);
    expect(rec.window.displayWindowStart?.toISOString()).toBe('2026-09-24T03:00:00.000Z');
    expect(rec.window.displayWindowEnd?.getTime()).toBeGreaterThan(Date.parse(LAST_LIGHT));
  });
});

describe('NOW display band holds still on the row the scoped call anchors on', () => {
  // Wed 2026-09-23, 3-hourly rows; last light 19:05 PDT (02:05Z).
  const rows = [
    forecastAtLocal('wed-05', '2026-09-23T12:00:00Z', '2026-09-23', '05:00'),
    forecastAtLocal('wed-08', '2026-09-23T15:00:00Z', '2026-09-23', '08:00'),
    forecastAtLocal('wed-11', '2026-09-23T18:00:00Z', '2026-09-23', '11:00'),
    forecastAtLocal('wed-14', '2026-09-23T21:00:00Z', '2026-09-23', '14:00'),
    forecastAtLocal('wed-17', '2026-09-24T00:00:00Z', '2026-09-23', '17:00'),
    forecastAtLocal('wed-20', '2026-09-24T03:00:00Z', '2026-09-23', '20:00'),
    forecastAtLocal('wed-23', '2026-09-24T06:00:00Z', '2026-09-23', '23:00'),
  ];
  const LAST_LIGHT = '2026-09-24T02:05:00.000Z';
  /** The last 15-minute mark before last light. */
  const LAST_MARK = '2026-09-24T02:00:00.000Z';

  beforeEach(() => {
    jest.useFakeTimers();
    mockState.sunTimeRows = [
      { beach_id: 'beach-1', sunrise_utc: '2026-09-23T13:39:00Z', sunset_utc: '2026-09-24T01:45:00Z' },
    ];
    mockState.userSkillLevel = 'intermediate';
    mockState.forecasts = rows;
  });
  afterEach(() => {
    mockState.sunTimeRows = SUN_TIME_ROWS;
    jest.useRealTimers();
  });

  // 10:27 and 10:56 sit in the 08:00 bucket, but the 11:00 row is the one the
  // client's current hour maps to, so Home NOW asks the scoped call for it.
  it.each([
    ['10:56', '2026-09-23T17:56:00Z'],
    ['11:30', '2026-09-23T18:30:00Z'],
    ['12:40', '2026-09-23T19:40:00Z'],
  ])('ends the NOW band where the scoped 11:00 row ends at %s PDT', async (_local, instant) => {
    jest.setSystemTime(new Date(instant));

    const now = (await discoverNow()).recommendations[0].window;
    const scoped = (await discoverScoped('2026-09-23T18:00:00.000Z')).recommendations[0].window;

    expect(now.displayWindowStart?.toISOString()).toBe('2026-09-23T18:00:00.000Z');
    // Every row of the day reads the same, and the band still ends at 13:30.
    expect(now.displayWindowEnd?.toISOString()).toBe('2026-09-23T20:30:00.000Z');
    expect(now.displayWindowEnd).toEqual(scoped.displayWindowEnd);
    expect(now.displayWindowEnd!.getTime()).toBeLessThanOrEqual(Date.parse(LAST_LIGHT));
    // Raw bounds and the request-time peak still drive ranking and open-window checks.
    expect(now.peakTime).toEqual(new Date(instant));
    expect(now.start.getTime()).toBeLessThanOrEqual(Date.parse(instant));
    expect(now.end.getTime()).toBeGreaterThan(Date.parse(instant));
  });

  it('never lends the previous countdown to an 11:00 sample outside that band', async () => {
    jest.setSystemTime(new Date('2026-09-23T17:27:00Z'));
    const now = (await discoverNow()).recommendations[0];
    const scoped = (await discoverScoped('2026-09-23T18:00:00.000Z')).recommendations[0];
    for (const entry of [now, scoped]) {
      expect(entry.forecast.id).toBe('wed-11');
      expect(entry.window.displayWindowStart).toEqual(new Date('2026-09-23T18:00:00Z'));
      expect(entry.window.displayWindowEnd).toEqual(new Date('2026-09-23T20:30:00Z'));
      expect(entry.window.currentConditionsEnd).toBeUndefined();
      expect(entry.window.currentConditionsEndStatus).toBe('unknown');
    }
    expect(now.window.peakTime).toEqual(new Date('2026-09-23T17:27:00Z'));
    expect(now.window.start.getTime()).toBeLessThanOrEqual(Date.now());
    expect(now.window.end.getTime()).toBeGreaterThan(Date.now());
  });

  it('moves to the next row only when the current hour does', async () => {
    jest.setSystemTime(new Date('2026-09-23T20:40:00Z')); // 13:40 PDT

    const now = (await discoverNow()).recommendations[0].window;
    const scoped = (await discoverScoped('2026-09-23T21:00:00.000Z')).recommendations[0].window;

    expect(now.displayWindowStart?.toISOString()).toBe('2026-09-23T21:00:00.000Z');
    expect(now.displayWindowEnd).toEqual(scoped.displayWindowEnd);
    expect(now.displayWindowEnd?.toISOString()).toBe('2026-09-23T23:30:00.000Z');
  });

  it('ends the NOW display at the band, not at the row where conditions turn', async () => {
    mockState.forecasts = rows.map((row) => (row.id === 'wed-17' ? { ...row, wave_height: '0.2' } : row));
    jest.setSystemTime(new Date('2026-09-23T17:27:00Z')); // 10:27 PDT

    const now = (await discoverNow()).recommendations[0].window;
    const scoped = (await discoverScoped('2026-09-23T18:00:00.000Z')).recommendations[0].window;

    expect(now.displayWindowStart?.toISOString()).toBe('2026-09-23T18:00:00.000Z');
    expect(now.currentConditionsEndStatus).toBe('unknown');
    expect(now.displayWindowEnd?.toISOString()).toBe('2026-09-23T20:30:00.000Z');
    expect(now.displayWindowEnd).toEqual(scoped.displayWindowEnd);
  });

  it('ends before the first worse row on a three-hour grid', async () => {
    mockState.forecasts = rows.map((row) => (row.id === 'wed-14' ? { ...row, wave_height: '0.2' } : row));
    jest.setSystemTime(new Date('2026-09-23T19:40:00Z')); // 12:40 PDT, in the 11:00 row

    const now = (await discoverNow()).recommendations[0].window;
    const scoped = (await discoverScoped('2026-09-23T18:00:00.000Z')).recommendations[0].window;

    // At 13:00 PDT the nearest row is already the weaker 14:00 sample.
    expect(now.displayWindowEnd?.toISOString()).toBe('2026-09-23T20:00:00.000Z');
    expect(now.displayWindowEnd).toEqual(scoped.displayWindowEnd);
  });

  it('keeps NOW and an independent scoped forecast each on its own band', async () => {
    jest.setSystemTime(new Date('2026-09-23T17:27:00Z'));
    const now = (await discoverNow()).recommendations[0].window;
    const future = (await discoverScoped('2026-09-23T21:00:00.000Z')).recommendations[0].window;
    expect(now.displayWindowEnd?.toISOString()).toBe('2026-09-23T20:30:00.000Z');
    expect(future.displayWindowStart?.toISOString()).toBe('2026-09-23T21:00:00.000Z');
    expect(future.displayWindowEnd?.toISOString()).toBe('2026-09-23T23:30:00.000Z');
  });

  it.each([
    ['17:20', '2026-09-24T00:20:00Z'],
    ['18:10', '2026-09-24T01:10:00Z'],
  ])('ends before last light for an evening NOW at %s PDT', async (_local, instant) => {
    jest.setSystemTime(new Date(instant));

    const now = (await discoverNow()).recommendations[0].window;
    const scoped = (await discoverScoped('2026-09-24T00:00:00.000Z')).recommendations[0].window;

    expect(now.displayWindowEnd?.toISOString()).toBe(LAST_MARK);
    expect(now.displayWindowEnd).toEqual(scoped.displayWindowEnd);
  });

  it('covers the present at dusk, with no claimed end, when the anchor row is the 20:00 row that starts in the dark', async () => {
    jest.setSystemTime(new Date('2026-09-24T02:00:00Z')); // 19:00 PDT, five minutes of light left

    const result = await discoverNow();
    const { window } = result.recommendations[0];

    expect(result.isDark).toBe(false);
    // 19:00 is the last mark before last light, so the pair runs to the next one and no end is claimed.
    expect(window.displayWindowEnd?.toISOString()).toBe('2026-09-24T02:15:00.000Z');
    expect(window.currentConditionsEndStatus).toBe('unknown');
    expect(window.displayWindowEnd!.getTime()).toBeGreaterThan(window.displayWindowStart!.getTime());
    const scoped = (await discoverScoped('2026-09-24T03:00:00.000Z')).recommendations[0].window;
    expect(scoped.start.toISOString()).toBe('2026-09-24T03:00:00.000Z');
    expect(scoped.displayWindowEnd).toEqual(window.displayWindowEnd);
    expect(scoped.displayWindowStart).toEqual(window.displayWindowStart);
  });

  it('keeps the rating and an unclamped band for a NOW in the dark', async () => {
    jest.setSystemTime(new Date('2026-09-24T04:00:00Z')); // 21:00 PDT

    const result = await discoverNow();
    const rec = result.recommendations[0];

    expect(result.isDark).toBe(true);
    expect(result.recommendations).toHaveLength(1);
    expect(rec.window.displayWindowStart?.toISOString()).toBe('2026-09-24T03:00:00.000Z');
    // No last light in the dark: the band from the 20:00 row keeps its 150 minutes.
    expect(rec.window.displayWindowEnd?.toISOString()).toBe('2026-09-24T05:30:00.000Z');
    expect(rec.window.currentConditionsEndStatus).toBe('unknown');
  });
});

describe('My Spots 72-hour daylight selection', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-04-15T16:00:00Z') });
    mockState.sunTimeRows = SUN_TIME_ROWS;
    mockState.favorites = [mockBeach as Beach];
    mockState.customSpots = [];
    mockState.forecasts = [
      { ...forecastAt('today', '2026-04-15T18:00:00Z'), wave_height: '0.5 ft', wave_period: '5s' },
      { ...forecastAt('tomorrow', '2026-04-16T16:00:00Z'), wave_height: '3 ft', wave_period: '15s', wind_speed: '3 mph' },
      { ...forecastAt('too-late', '2026-04-19T16:00:00Z'), wave_height: '3 ft', wave_period: '18s', wind_speed: '0 mph' },
    ];
  });
  afterEach(() => { mockState.favorites = []; mockState.customSpots = []; jest.useRealTimers(); });
  const saved = () => discoverSurfSpots(USER_ID, { userLocation: USER_LOCATION, savedSpotsOnly: true, horizonHours: 72 });
  it('scans the full 72h daylight horizon and finds tomorrow instead of preferring today', async () => {
    const response = await saved();
    expect(response.recommendations).toHaveLength(1);
    expect(response.recommendations[0].forecast.id).toBe('tomorrow');
    // Best next 72h keeps main's today-first selection; only My Spots scans all 72h.
    expect(response.recommendations[0].window.start.getTime()).toBeGreaterThan(Date.now());
    expect(response.recommendations[0].window.end.getTime()).toBeLessThanOrEqual(Date.now() + 72 * 3600000);
  });
  it('returns an explicit empty reason when no saved spots are worth recommending', async () => {
    mockState.forecasts = [{ ...forecastAt('flat', '2026-04-15T18:00:00Z'), wave_height: '0.1 ft', wave_period: '3s', wind_speed: '35 mph' }];
    const response = await saved();
    expect(response.recommendations).toEqual([]);
    expect(response.emptyReason).toBe('no_recommendable_saved_window_72h');
  });
  it('excludes unsaved nearby spots', async () => {
    mockState.favorites = [];
    const response = await saved();
    expect(response.recommendations).toEqual([]);
    expect(response.emptyReason).toBe('no_recommendable_saved_window_72h');
  });
  it('includes saved custom spots beyond the nearby radius', async () => {
    mockState.favorites = [];
    mockState.customSpots = [{ id: 'custom-saved', name: 'Saved custom', user_id: USER_ID, visibility: 'private',
      lat: 34, lon: -118, nearest_beach_id: 'beach-1', nearest_beach_distance_mi: 1, deleted_at: null,
      break_type: 'beach', facing_direction_deg: 270, swell_window_min_deg: 180, swell_window_max_deg: 300,
      offshore_direction_deg: 90, exposure_level: 'open',
    }];
    const response = await saved();
    expect(response.recommendations).toHaveLength(1);
    expect(response.recommendations[0]).toMatchObject({ kind: 'custom_spot', customSpotId: 'custom-saved' });
  });
});


describe('Ponto public response parity', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-09-23T16:00:00Z') });
    mockBeach.id = id;
    mockState.matchEnabled = true;
    mockState.forecasts = require('@/__tests__/fixtures/ponto-now-20260923.json').map((row: EnhancedForecastEntity) => ({ ...row, beach_id: id }));
    mockState.sunTimeRows = [{ beach_id: id, sunrise_utc: '2026-09-23T13:39:00Z', sunset_utc: '2026-09-24T01:45:00Z' }];
    jest.mocked(windowScorer.scoreWindowConditionScore).mockReturnValue(94);
  });
  afterEach(() => {
    mockBeach.id = 'beach-1'; mockState.matchEnabled = false;
    jest.mocked(windowScorer.scoreWindowConditionScore).mockImplementation(jest.requireActual('@/lib/services/discovery/window-selector/window-scorer').scoreWindowConditionScore);
    jest.useRealTimers();
  });
  it('gives the wind as the reason for a windy skip, not what suits the surfer', async () => {
    jest.mocked(windowScorer.scoreWindowConditionScore).mockImplementation(jest.requireActual('@/lib/services/discovery/window-selector/window-scorer').scoreWindowConditionScore);
    mockState.forecasts = mockState.forecasts.map((row) => ({ ...row, wind_speed: '24 mph' }));
    const { GET: call } = require('@/app/api/surf/call/route');
    const response = await call(new Request(`http://localhost/api/surf/call?beachId=${id}&forecastAt=2026-09-23T15:00:00Z`));
    const { report, sessionDecision } = (await response.json()).data;
    expect(sessionDecision.selection.evidence.personalMatch).toMatchObject({ label: 'FAIR' });
    expect(report.verdict).toBe('NO');
    expect(report.whySentence).toMatch(/^Too much .*wind at 24 mph\.$/);
  });
  it('returns go / GOOD / 94 (EPIC off) with the same FAIR match on surf/call, bulk and discover now', async () => {
    const { GET: call } = require('@/app/api/surf/call/route');
    const { GET: discover } = require('@/app/api/surf/discover/route');
    const { GET: bulk } = require('@/app/api/forecasts/bulk/route');
    const { NextRequest } = require('next/server');
    const callResponse = await call(new Request(`http://localhost/api/surf/call?beachId=${id}&forecastAt=2026-09-23T15:00:00Z`));
    const discoverResponse = await discover(new Request('http://localhost/api/surf/discover?lat=32.7&lon=-117.1&mode=now'));
    const bulkResponse = await bulk(new NextRequest(`http://localhost/api/forecasts/bulk?beachIds=${id}&forecastAt=2026-09-23T15:00:00Z`));
    expect([callResponse.status, discoverResponse.status, bulkResponse.status]).toEqual([200, 200, 200]);
    const c = (await callResponse.json()).data;
    const d = (await discoverResponse.json()).data;
    const b = (await bulkResponse.json()).data;
    expect(c.sessionDecision.selection.evidence.personalMatch).toMatchObject({ label: 'FAIR', score: 6.4, sessionCount: 39 });
    expect(d.recommendations[0].similarity).toMatchObject({ label: 'FAIR', score: 6.4, sessionCount: 39 });
    expect([c.sessionDecision.verdict, d.recommendations[0].verdict, b.verdicts[id]]).toEqual(['go', 'go', 'go']);
    expect([c.conditionLabel, d.recommendations[0].conditionLabel, b.conditionLabels[id]]).toEqual(['GOOD', 'GOOD', 'GOOD']);
    expect([c.report.score, d.recommendations[0].score, b.conditionScores[id]]).toEqual([94, 94, 94]);
    expect(Date.parse(c.forecastContext.selectedWindowStart)).toBeLessThanOrEqual(Date.parse('2026-09-23T15:00:00Z'));
  });
});

describe('Pipes surf call and Home NOW on the same forecast', () => {
  const id = '00000000-0000-4000-8000-000000000002';
  const originalBeach = mockBeach;
  const originalState = { ...mockState };
  const originalSwing = process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED;

  beforeEach(() => {
    jest.useFakeTimers();
    mockBeach = { ...originalBeach, ...noTidePreference, id, slug: 'pipes' };
    mockState.forecasts = pipesRows.map((row) => ({ ...row, beach_id: id }));
    mockState.sunTimeRows = [];
    mockState.userSkillLevel = 'intermediate';
    mockState.matchEnabled = false;
  });
  afterEach(() => {
    mockBeach = originalBeach;
    Object.assign(mockState, originalState);
    if (originalSwing == null) delete process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED;
    else process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = originalSwing;
    jest.useRealTimers();
  });

  it.each([null, USER_ID])('ranks unprofiled windows with the skill used to rate them (user %s)', async (userId) => {
    const { computeCanonicalSurfCall } = await import('@/lib/services/surf-call/canonical-surf-call');
    const { createSupabaseServiceRoleClient } = await import('@/lib/supabase/server');
    mockState.userSkillLevel = null;
    mockState.forecasts = mockState.forecasts.map((row) => ({
      ...row, wave_height: row.id === '13:00' ? '2 ft' : '4 ft',
      wind_speed: '4 mph', wind_direction: 'E', tide_height: '2 ft',
    }));
    jest.setSystemTime(pipesAt('09:58'));
    const result = await computeCanonicalSurfCall({
      supabase: createSupabaseServiceRoleClient(), userId, beachId: id, boardClass: null,
    });
    if (result.status !== 'ok') throw Error(result.status);
    expect(result.result.forecastContext?.selectedRowTime).toBe(pipesAt('13:00').toISOString());
    expect(result.result.report.score).toBeGreaterThanOrEqual(40);
  });

  it('rates the same Pipes hour on the anonymous daily and scoped calls as on the guest page', async () => {
    const { computeCanonicalSurfCall } = await import('@/lib/services/surf-call/canonical-surf-call');
    const { createSupabaseServiceRoleClient } = await import('@/lib/supabase/server');
    mockBeach = { ...mockBeach, ...pipes, id };
    mockState.userSkillLevel = null;
    mockState.tides = tideSeries.map(({ ts, heightFt }) => ({
      beach_id: id, ts, tide_ft: heightFt, source: 'noaa', station_id: 'test', created_at: ts,
    }));
    jest.setSystemTime(pipesAt('13:04'));
    const args = { supabase: createSupabaseServiceRoleClient(), userId: null, beachId: id, boardClass: null };
    for (const forecastAt of [undefined, pipesAt('13:00').toISOString()]) {
      const response = await computeCanonicalSurfCall({ ...args, forecastAt });
      if (response.status !== 'ok') throw Error(response.status);
      expect(response.result.report).toMatchObject({ verdict: 'MAYBE', score: 57 });
    }
  });

  it('gives every later hour the rating its hourly bar has, tide limit included', async () => {
    const { computeCanonicalSurfCall } = await import('@/lib/services/surf-call/canonical-surf-call');
    const { createSupabaseServiceRoleClient } = await import('@/lib/supabase/server');
    const { rateForecastHour } = await import('@/lib/services/discovery/window-selector/hour-rating');
    mockBeach = { ...mockBeach, ...pipes, id };
    mockState.userSkillLevel = null;
    mockState.tides = tideSeries.map(({ ts, heightFt }) => ({
      beach_id: id, ts, tide_ft: heightFt, source: 'noaa', station_id: 'test', created_at: ts,
    }));
    jest.setSystemTime(pipesAt('07:30'));
    const call = async (at: Date) => {
      const response = await computeCanonicalSurfCall({
        supabase: createSupabaseServiceRoleClient(), userId: null, beachId: id, boardClass: null, forecastAt: at.toISOString(),
      });
      if (response.status !== 'ok') throw Error(response.status);
      return response.result;
    };
    let skips = 0;
    for (const row of mockState.forecasts as EnhancedForecastEntity[]) {
      const at = new Date(row.forecast_at);
      // At 7:30 the 10:00 row is the current one, which the present tide rates.
      if (at <= pipesAt('10:00') || at > pipesAt('16:00')) continue;
      const bar = rateForecastHour(row, mockBeach as never, 'beginner');
      const { report, conditionLabel, sessionDecision } = await call(at);
      expect([row.id, report.score]).toEqual([row.id, bar]);
      if (sessionDecision.effects?.some((effect) => effect.code === 'current_tide_outside_band')) {
        skips += 1;
        expect(conditionLabel).toBe('MEH');
        expect(report.whySentence).toMatch(/^Tide is too (low|high) for this spot at this hour\.$/);
      }
    }
    expect(skips).toBeGreaterThan(0);
    // A window peak between rows is judged on the tide at that time, not on its row's.
    expect((await call(pipesAt('12:45'))).report.whySentence).not.toMatch(/Tide is too/);
  });

  async function readPipesCalls(time: string, swing: boolean) {
    process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = String(swing);
    mockBeach = { ...mockBeach, ...pipes, id };
    mockState.tides = tideSeries.map(({ ts, heightFt }) => ({
      beach_id: id, ts, tide_ft: heightFt, source: 'noaa', station_id: 'test', created_at: ts,
    }));
    jest.setSystemTime(pipesAt(time));
    const { GET: call } = require('@/app/api/surf/call/route');
    const url = `http://localhost/api/surf/call?beachId=${id}`;
    const daily = await call(new Request(url));
    const scoped = await call(new Request(`${url}&forecastAt=${pipesAt('13:00').toISOString()}&includeNow=1`));
    const { GET: discover } = require('@/app/api/surf/discover/route');
    const discovery = await discover(new Request(`http://localhost/api/surf/discover?lat=${pipes.lat}&lon=${pipes.lon}&mode=now`));
    expect(discovery.status).toBe(200);
    const home = (await discovery.json()).data.recommendations[0];
    expect(home.forecast.forecast_at).toBe(pipesAt('13:00').toISOString());
    expect(home.window).not.toHaveProperty('sourceForecast');
    expect([daily.status, scoped.status]).toEqual([200, 200]);
    const best = (await daily.json()).data;
    const current = (await scoped.json()).data;
    expect(current.forecastContext.selectedRowTime).toBe(pipesAt('13:00').toISOString());
    const windows = [current.forecastContext, current.nowRecommendation.window, home.window];
    return { best, current, home, windows };
  }

  it.each(['12:30', '13:04', '13:29'])('shows the same tide window on daily and current calls at %s', async (time) => {
    const { best, windows } = await readPipesCalls(time, false);
    const end = pipesAt('13:30').toISOString();
    expect(best.forecastContext).toMatchObject({
      displayWindowStart: pipesAt('12:15').toISOString(), displayWindowEnd: end,
      displayEndReason: 'tide', selectedRowTime: pipesAt('13:00').toISOString(),
    });
    for (const reading of windows) {
      expect(reading.displayWindowStart).toBe(pipesAt('12:15').toISOString());
      expect(reading.currentConditionsEnd).toBe(end);
      expect(reading.displayEndReason).toBe('tide');
    }
  });

  async function readAfterDisplayEnd(time: string, swing: boolean) {
    const { best, current, home, windows } = await readPipesCalls(time, swing);
    expect(best.forecastContext).toBeNull();
    for (const reading of windows) {
      expect(reading.currentConditionsEnd).toBeUndefined();
      expect(reading.currentConditionsEndStatus).toBe('unknown');
    }
    return { current, readings: [home, current.nowRecommendation] };
  }

  it.each([false, true])('keeps the rating at 13:30 until the physical crossing (tide swing %s)', async (swing) => {
    const { current, readings } = await readAfterDisplayEnd('13:30', swing);
    expect(current.report).toMatchObject({ verdict: 'MAYBE', tideHeight: '1.0ft', windSpeed: '5 mph' });
    expect(current.conditionLabel).toBe('FAIR');
    expect(current.sessionDecision).toMatchObject({ verdict: 'maybe', conditionLabel: 'FAIR' });
    expect(current.report.score).toBe(41);
    expect(current.report.whySentence).not.toMatch(/tide.*too low/i);
    const exit = Date.parse(current.report.currentConditionsEnd);
    expect(exit).toBeGreaterThan(pipesAt('13:39').getTime());
    expect(exit).toBeLessThan(pipesAt('13:41').getTime());
    for (const reading of readings) {
      expect(reading).toMatchObject({
        verdict: 'maybe', conditionLabel: 'FAIR', recommendationLabel: 'Maybe',
        forecast: { wind_speed: '5 mph', wave_height: '1.2 ft', tide_status: 'Falling' },
      });
      expect(parseFloat(reading.forecast.tide_height)).toBeCloseTo(1.01, 2);
    }
  });

  it.each([false, true])('explains the low tide on all current calls at 14:37 (tide swing %s)', async (swing) => {
    const { current, readings } = await readAfterDisplayEnd('14:37', swing);
    expect(current.report).toMatchObject({ verdict: 'NO', tideHeight: '-0.4ft', windSpeed: '5 mph' });
    expect(current.conditionLabel).toBe('MEH');
    expect(current.sessionDecision).toMatchObject({ verdict: 'no', conditionLabel: 'MEH' });
    expect(current.sessionDecision.effects).toContainEqual(expect.objectContaining({ code: 'current_tide_outside_band' }));
    expect(current.report.whySentence).toMatch(/tide.*low/i);
    expect(current.report.score).toBeLessThan(40);
    for (const reading of readings) {
      expect(reading).toMatchObject({
        verdict: 'no', conditionLabel: 'MEH', recommendationLabel: 'Skip',
        forecast: { wind_speed: '5 mph', wave_height: '1.2 ft', tide_status: 'Falling' },
      });
      expect(parseFloat(reading.forecast.tide_height)).toBeCloseTo(-0.37, 2);
      expect(reading.score).toBeLessThan(40);
      expect(reading.message).toMatch(/tide.*low/i);
    }
  });

  it.each(['false', 'true'])('keeps the signed-in verdict positive every minute of the tide pass (tide swing %s)', async (flag) => {
    process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = flag;
    mockBeach = { ...mockBeach, ...pipes, id };
    mockState.forecasts = mockState.forecasts.map((row) => row.id === '10:00' ? { ...row, wave_height: '1.1 ft' } : row);
    mockState.tides = tideSeries.map(({ ts, heightFt }) => ({
      beach_id: id, ts, tide_ft: heightFt, source: 'noaa', station_id: 'test', created_at: ts,
    }));
    const { GET: call } = require('@/app/api/surf/call/route');
    const url = `http://localhost/api/surf/call?beachId=${id}&forecastAt=${pipesAt('13:00').toISOString()}&includeNow=1`;
    const end = pipesAt('13:30').toISOString();
    for (let minute = 0; minute < 75; minute++) {
      const now = new Date(pipesAt('12:15').getTime() + minute * 60_000);
      jest.setSystemTime(now);
      // The signed-in web page requests the hour floor, not the stored wave row.
      const beforeSource = now < pipesAt('13:00');
      const forecastAt = pipesAt(beforeSource ? '12:00' : '13:00').toISOString();
      const params = new URLSearchParams({ beachId: id, forecastAt });
      const web = await call(new Request(`http://localhost/api/surf/call?${params}`));
      expect(web.status).toBe(200);
      expect((await web.json()).data).toMatchObject({
        forecastAlignment: {
          requestedForecastAt: forecastAt, matchedForecastAt: pipesAt('13:00').toISOString(), matchType: beforeSource ? 'nearest' : 'exact',
        },
        report: { verdict: 'MAYBE', score: 41 },
        conditionLabel: 'FAIR',
        forecastContext: { selectedRowTime: pipesAt('13:00').toISOString(), currentConditionsEnd: end },
      });
      const response = await call(new Request(url));
      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(data).toMatchObject({
        report: { verdict: 'MAYBE', score: 41 },
        conditionLabel: 'FAIR',
        sessionDecision: { verdict: 'maybe' },
        forecastContext: { currentConditionsEnd: end },
        nowRecommendation: { verdict: 'maybe', conditionLabel: 'FAIR', window: { currentConditionsEnd: end } },
      });
    }
  });

  it.each([
    ['13:30', 'false'], ['13:30', 'true'], ['14:37', 'false'], ['14:37', 'true'], ['14:44', 'false'], ['14:44', 'true'],
  ])('returns the shifted tide pass and its current rating at %s (tide swing %s)', async (time, flag) => {
    process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = flag;
    jest.setSystemTime(pipesAt(time));
    mockBeach = { ...mockBeach, ...pipes, id };
    mockState.forecasts = laterForecasts.map((row) => ({ ...row, beach_id: id }));
    mockState.tides = laterTideSeries.map(({ ts, heightFt }) => ({
      beach_id: id, ts, tide_ft: heightFt, source: 'noaa', station_id: 'test', created_at: ts,
    }));
    const { GET: call } = require('@/app/api/surf/call/route');
    const url = `http://localhost/api/surf/call?beachId=${id}`;
    const daily = await call(new Request(url));
    const hour = pipesAt(time < '14:00' ? '13:00' : '14:00').toISOString();
    const scoped = await call(new Request(`${url}&forecastAt=${hour}&includeNow=1`));
    expect([daily.status, scoped.status]).toEqual([200, 200]);
    const best = (await daily.json()).data;
    const current = (await scoped.json()).data;
    const end = pipesAt('14:45').toISOString();
    expect(best).toMatchObject({ report: { verdict: 'MAYBE', score: 41, tideHeight: '2.0ft' }, conditionLabel: 'FAIR' });
    expect(best.forecastContext).toMatchObject({
      selectedRowTime: pipesAt('13:00').toISOString(), displayWindowStart: pipesAt('13:30').toISOString(),
      displayWindowEnd: end, displayEndReason: 'tide',
    });
    expect(current).toMatchObject({
      report: { verdict: 'MAYBE', score: 41 }, conditionLabel: 'FAIR',
      forecastContext: { selectedRowTime: pipesAt('13:00').toISOString(), currentConditionsEnd: end },
      nowRecommendation: {
        conditionLabel: 'FAIR', score: 41, window: { currentConditionsEnd: end },
        forecast: { tide_height: time === '13:30' ? '3.22 ft' : time === '14:37' ? '1.22 ft' : '1.04 ft' },
      },
    });
    expect(Math.abs(Date.parse(current.report.currentConditionsEnd) - pipesAt('14:55').getTime())).toBeLessThan(1000);
  });

  it('uses the ranked tide even if the selected row is a copy with its original tide', async () => {
    expect.assertions(3);
    jest.setSystemTime(pipesAt('13:30'));
    mockBeach = { ...mockBeach, ...pipes, id };
    mockState.forecasts = laterForecasts.map((row) => ({ ...row, beach_id: id }));
    mockState.tides = laterTideSeries.map(({ ts, heightFt }) => ({
      beach_id: id, ts, tide_ft: heightFt, source: 'noaa', station_id: 'test', created_at: ts,
    }));
    const actual = jest.requireActual<typeof import('@/lib/services/discovery/window-selector')>('@/lib/services/discovery/window-selector');
    type Select = (options: WindowSelectorOptions) => ReturnType<typeof selectBestWindows>;
    jest.mocked(selectBestWindows as Select).mockImplementationOnce((options) => {
      const windows = actual.selectBestWindows(options);
      expect(windows[0].sourceForecast?.tide_height).toBe('2.03 ft');
      return [{ ...windows[0], sourceForecast: { ...laterForecasts[1], beach_id: id } }];
    });
    const ranked = await discoverSurfSpots(USER_ID, { userLocation: USER_LOCATION, maxResults: 1 });
    expect(laterForecasts[1].tide_height).toBe('4.15108 ft');
    expect(ranked.recommendations[0]).toMatchObject({
      score: 41, forecast: { forecast_at: pipesAt('13:00').toISOString(), tide_height: '2.03 ft' },
    });
  });

  async function readShiftedPass(shift: number, time: string, matchAfternoonSurf: boolean): Promise<[Response, Response]> {
    jest.setSystemTime(pipesAt(time));
    mockBeach = { ...mockBeach, ...pipes, id };
    const grid = shiftedPipes(shift, matchAfternoonSurf);
    mockState.forecasts = grid.forecasts.map((row) => ({ ...row, beach_id: id }));
    mockState.tides = grid.tideSeries.map(({ ts, heightFt }) => ({
      beach_id: id, ts, tide_ft: heightFt, source: 'noaa', station_id: 'test', created_at: ts,
    }));
    const { GET: call } = require('@/app/api/surf/call/route');
    const url = `http://localhost/api/surf/call?beachId=${id}`;
    const daily = await call(new Request(url));
    const hour = pipesAt(`${time.slice(0, 2)}:00`).toISOString();
    const scoped = await call(new Request(`${url}&forecastAt=${hour}&includeNow=1`));
    expect([daily.status, scoped.status]).toEqual([200, 200]);
    return [daily, scoped];
  }

  const latePasses = [
    [90, '14:59', '15:00'],
    [150, '15:59', '16:00'], [165, '16:00', '16:15'], [180, '16:29', '16:30'],
  ] as const;
  const lateCases = ['false', 'true'].flatMap((flag) => latePasses.map(([shift, time, end]) => ({ shift, time, end, flag })));
  it.each(lateCases)('keeps the supported late pass at +$shift minutes (tide swing $flag)', async ({ shift, time, end, flag }) => {
    process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = flag;
    const [daily, scoped] = await readShiftedPass(shift, time, shift >= 150);
    const until = pipesAt(end).toISOString();
    expect((await daily.json()).data).toMatchObject({
      report: { verdict: 'MAYBE', score: 41 },
      forecastContext: { displayWindowEnd: until, displayEndReason: 'tide' },
    });
    expect((await scoped.json()).data).toMatchObject({
      report: { verdict: 'MAYBE', score: 41 },
      forecastContext: { currentConditionsEnd: until },
      nowRecommendation: { score: 41, window: { currentConditionsEnd: until } },
    });
  });

  it.each(['false', 'true'])('ends a tide pass at the NOW downgrade (tide swing %s)', async (flag) => {
    process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = flag;
    const end = pipesAt('15:00').toISOString();
    for (const skill of ['intermediate', null] as const) {
      mockState.userSkillLevel = skill;
      for (const shift of [105, 120, 135]) {
        const [best, current] = await readShiftedPass(shift, '14:59', false);
        const daily = (await best.json()).data;
        const scoped = (await current.json()).data;
        const score = skill ? 41 : 57;
        expect(daily.report.score).toBe(score);
        expect(daily.forecastContext.displayWindowEnd).toBe(end);
        expect(daily.forecastContext.displayEndReason).toBe('forecast');
        expect(scoped.forecastContext.displayEndReason).toBe('forecast');
        expect(scoped.nowRecommendation.window.displayEndReason).toBe('forecast');
        expect(scoped.report.score).toBe(score);
        expect(scoped.forecastContext.currentConditionsEnd).toBe(end);
        expect(scoped.nowRecommendation.window.currentConditionsEnd).toBe(end);
        for (let minute = 0; minute < shift - 90; minute++) {
          const time = `15:${String(minute).padStart(2, '0')}`;
          const [lateDaily, lateScoped] = await readShiftedPass(shift, time, false);
          const call = (await lateScoped.json()).data;
          expect((await lateDaily.json()).data.report.score).toBeNull();
          expect(call.report).toMatchObject(skill ? { verdict: 'NO', score: 26 } : { verdict: 'MAYBE', score: 40 });
          expect(call.nowRecommendation.score).toBe(call.report.score);
          expect(call.forecastContext.currentConditionsEnd).toBeUndefined();
          const crossing = pipesAt('13:00').getTime() + shift * 60_000 +
            Math.ceil(3_600_000 * (1.7979 - 0.75) / (1.7979 - 0.226378));
          expect(call.report.currentConditionsEnd).toBe(skill ? undefined : new Date(crossing).toISOString());
        }
      }
    }
  }, 30_000);

  it.each(['false', 'true'])('keeps a +150 pass only while its 15 minutes are open (tide swing %s)', async (flag) => {
    process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = flag;
    for (const [time, tide] of [
      ['14:30', '3.69 ft'], ['14:43', '3.28 ft'], ['14:44', '3.25 ft'], ['14:45', '3.22 ft'],
      ['14:59', '2.77 ft'], ['15:00', '2.74 ft'], ['15:59', '1.04 ft'],
    ]) {
      const [daily, scoped] = await readShiftedPass(150, time, false);
      const best = (await daily.json()).data;
      const current = (await scoped.json()).data;
      const active = time >= '14:45' && time < '15:00';
      const end = active ? pipesAt('15:00').toISOString() : undefined;
      expect(best.report.score).toBe(active ? 41 : null);
      expect(best.forecastContext?.displayWindowEnd).toBe(end);
      expect(best.forecastContext?.displayEndReason).toBe(active ? 'forecast' : undefined);
      // The tide crosses 3.25 ft at 14:43:54. At 15:00 NOW switches to the weaker 16:00 surf.
      const score = time < '14:44' ? 39 : time < '15:00' ? 41 : 26;
      expect(current.report).toMatchObject({ verdict: score === 41 ? 'MAYBE' : 'NO', score });
      expect(current.nowRecommendation.score).toBe(score);
      expect(/tide.*high/i.test(current.report.whySentence)).toBe(time < '14:44');
      expect(current.nowRecommendation.forecast.tide_height).toBe(tide);
      for (const window of [current.forecastContext, current.nowRecommendation.window]) {
        expect(window.currentConditionsEnd).toBe(end);
        expect(window.displayEndReason).toBe(active ? 'forecast' : undefined);
      }
    }
  });

  it.each(['true', 'false'])('does not score missing tide data above the in-range prediction (tide swing %s)', async (flag) => {
    process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = flag;
    jest.setSystemTime(pipesAt('13:29'));
    mockBeach = { ...mockBeach, ...pipes, id };
    mockState.tides = tideSeries.map(({ ts, heightFt }) => ({
      beach_id: id, ts, tide_ft: heightFt, source: 'noaa', station_id: 'test', created_at: ts,
    }));
    const inBand = (await discoverNow()).recommendations[0];
    mockState.tides = [];
    const missing = (await discoverNow()).recommendations[0];
    expect(inBand.score).toBe(41);
    expect(missing.forecast.tide_height).toBeNull();
    expect(missing.score).toBeLessThanOrEqual(inBand.score);
    expect(missing.window.currentConditionsEndStatus).toBe('unknown');
  });

  async function readTideEdge(height: number): Promise<Response> {
    jest.setSystemTime(pipesAt('14:30'));
    mockBeach = { ...mockBeach, ...pipes, id };
    // A stronger swell would earn a positive call on either side of the boundary.
    mockState.forecasts = mockState.forecasts.map((row) => row.id === '13:00'
      ? { ...row, wave_height: '3 ft', swell_1_period: '14s', wind_direction: 'E', wind_speed: '3 mph' } : row);
    mockState.tides = ['14:00', '15:00'].map((hour) => ({
      beach_id: id, ts: pipesAt(hour).toISOString(), tide_ft: height, source: 'noaa', station_id: 'test',
    }));
    const { GET: call } = require('@/app/api/surf/call/route');
    const url = `http://localhost/api/surf/call?beachId=${id}&forecastAt=${pipesAt('13:00').toISOString()}&includeNow=1`;
    const response = await call(new Request(url));
    expect(response.status).toBe(200);
    return response;
  }

  it.each([
    { height: 0.749, skip: 'low' },
    { height: 3.251, skip: 'high' },
  ])('skips the unrounded tide just outside the tolerance at $height ft', async ({ height, skip }) => {
    const response = await readTideEdge(height);
    const { report, nowRecommendation, sessionDecision } = (await response.json()).data;
    expect(report).toMatchObject({ verdict: 'NO', score: 39, whySentence: `Tide is too ${skip} for this spot right now.` });
    expect(report.character).toEqual({ category: 'skip', label: report.whySentence });
    expect(sessionDecision).toMatchObject({ verdict: 'no', conditionLabel: 'MEH' });
    expect(nowRecommendation).toMatchObject({
      score: 39, recommendationLabel: 'Skip', window: { score: 39 }, character: report.character,
    });
    expect(nowRecommendation.conditionBadges).not.toContainEqual(expect.objectContaining({ label: 'Good Tide' }));
  });

  it.each([0.75, 3.25])('keeps the unrounded tide at the tolerance edge of %s ft', async (height) => {
    const response = await readTideEdge(height);
    const { report, nowRecommendation } = (await response.json()).data;
    expect(['YES', 'MAYBE']).toContain(report.verdict);
    expect(nowRecommendation.score).toBeGreaterThanOrEqual(40);
  });

  it('uses an isolated prediction exactly on the hour and leaves missing wind unknown', async () => {
    jest.setSystemTime(pipesAt('14:00'));
    mockBeach = { ...mockBeach, ...pipes, id };
    mockState.forecasts = mockState.forecasts.map((row) => ({ ...row, wind_speed: null }));
    mockState.tides = [{
      beach_id: id, ts: pipesAt('14:00').toISOString(), tide_ft: 0.1, source: 'noaa', station_id: 'test',
    }];
    const current = (await discoverNow()).recommendations[0];
    expect(current.forecast).toMatchObject({
      tide_height: '0.10 ft', tide_status: 'Unknown', tide_rate_ft_per_hour: null,
      wind_speed: null, wave_height: '1.2 ft',
    });
    expect(current.window.wind).toBe('');
    expect(current.message).toMatch(/tide.*low/i);
  });

  it('never interpolates across a missing hour or overwrites a different scoped row', async () => {
    jest.setSystemTime(pipesAt('14:37'));
    mockBeach = { ...mockBeach, ...pipes, id };
    mockState.tides = ['13:00', '15:00'].map((hour) => ({
      beach_id: id, ts: pipesAt(hour).toISOString(), tide_ft: -1, source: 'noaa', station_id: 'test',
    }));
    const current = (await discoverNow()).recommendations[0];
    expect(current.forecast.tide_height).toBeNull();
    expect(current.window.currentConditionsEndStatus).toBe('unknown');
    mockState.tides.push({ ...mockState.tides[0], ts: pipesAt('14:00').toISOString(), tide_ft: 2 });
    const later = (await discoverScoped(pipesAt('16:00').toISOString())).recommendations[0];
    expect(later.forecast).toMatchObject({ tide_height: '-1 ft', tide_status: 'Rising' });
  });

  it('retains the current end when a different row wins the daily call', async () => {
    jest.setSystemTime(pipesAt('14:37'));
    mockState.forecasts = mockState.forecasts.map((row) => row.id === '16:00'
      ? { ...row, wave_height: '4.5 ft', wind_direction: 'E', wind_speed: '4 mph', tide_height: '2.1 ft' } : row);
    const { GET: call } = require('@/app/api/surf/call/route');
    const url = `http://localhost/api/surf/call?beachId=${id}`;
    const best = (await (await call(new Request(url))).json()).data;
    const current = (await (await call(new Request(`${url}&forecastAt=${pipesAt('13:00').toISOString()}&includeNow=1`))).json()).data;
    expect(best.forecastContext.selectedRowTime).toBe(pipesAt('16:00').toISOString());
    expect(current.forecastContext.currentConditionsEnd).toBe(pipesAt('15:30').toISOString());
  });

  const noTideCases = [
    ['11:57', '10:00', '13:00', '15:00'],
    ['13:04', '13:00', '13:00', '15:00'],
    ['14:37', '13:00', '13:00', '15:00'],
    ['14:59', '13:00', '13:00', '15:00'],
    ['15:00', '16:00', '16:00', '17:00'],
    ['15:29', '16:00', '16:00', '17:00'],
    ['15:30', '16:00', '16:00', '17:00'],
    ['16:00', '16:00', '16:00', '17:00'],
  ];
  const noTideFlags = ['true', 'false'].flatMap((flag) => noTideCases.map(([time, hour, start, end]) => ({ time, hour, start, end, flag })));
  it.each(noTideFlags)('agrees without a tide limit at $time PST (tide swing $flag)', async ({ time, hour, start, end, flag }) => {
    process.env.NEXT_PUBLIC_TIDE_SWING_ENABLED = flag;
    jest.setSystemTime(pipesAt(time));
    const { GET: call } = require('@/app/api/surf/call/route');
    const { GET: discover } = require('@/app/api/surf/discover/route');
    const url = `http://localhost/api/surf/call?beachId=${id}`;
    const forecastAt = pipesAt(hour).toISOString();
    const best = await call(new Request(url));
    const scoped = await call(new Request(`${url}&forecastAt=${forecastAt}&includeNow=1`));
    const home = await discover(new Request(`http://localhost/api/surf/discover?lat=${pipes.lat}&lon=${pipes.lon}&mode=now`));
    expect([best.status, scoped.status, home.status]).toEqual([200, 200, 200]);
    const bestCall = (await best.json()).data;
    const hourCall = (await scoped.json()).data;
    const now = (await home.json()).data.recommendations[0];
    const band = { displayWindowStart: pipesAt(start).toISOString(), displayWindowEnd: pipesAt(end).toISOString() };

    expect(bestCall.forecastContext).toMatchObject({ ...band, selectedRowTime: band.displayWindowStart });
    const bestRating = start === '13:00' ? { verdict: 'MAYBE', score: 41 } : { verdict: 'NO', score: 20 };
    // At 11:57 the current reading is still on the weaker morning row.
    const currentRating = hour === '10:00' ? { verdict: 'NO', score: 36 } : bestRating;
    expect(bestCall.report).toMatchObject(bestRating);
    expect(hourCall.report).toMatchObject(currentRating);
    expect(now.score).toBe(currentRating.score);
    expect(hourCall.forecastContext.selectedRowTime).toBe(forecastAt);
    expect(now.forecast.forecast_at).toBe(forecastAt);
    expect(hourCall.nowRecommendation.forecast.forecast_at).toBe(forecastAt);
    expect(hourCall.forecastContext.displayWindowEnd).toBe(now.window.displayWindowEnd);
    expect(hourCall.nowRecommendation.window.displayWindowEnd).toBe(now.window.displayWindowEnd);
    const displayEnd = hour === '10:00' ? pipesAt('12:30').toISOString() : band.displayWindowEnd;
    const rowIsAhead = time < hour;
    for (const current of [hourCall.forecastContext, hourCall.nowRecommendation.window, now.window]) {
      expect(current.displayWindowStart).toBe(forecastAt);
      expect(current.displayWindowEnd).toBe(displayEnd);
      expect(current.currentConditionsEnd).toBe(rowIsAhead ? undefined : displayEnd);
      expect(current.currentConditionsEndStatus).toBe(rowIsAhead ? 'unknown' : undefined);
    }
  });
});
