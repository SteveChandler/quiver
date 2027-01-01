/**
 * @jest-environment node
 */

const mockEvaluateMajorEventHoldCandidates = jest.fn();
jest.mock('@/lib/recommendations/major-event-hold/service', () => ({
  evaluateMajorEventHoldCandidates: (...args: unknown[]) =>
    mockEvaluateMajorEventHoldCandidates(...args),
}));
jest.mock('@/lib/supabase/server', () => ({
  createSupabaseServiceRoleClient: jest.fn(() => ({
    from: jest.fn(() => ({
      select: jest.fn(() => ({
        in: jest.fn(async () => ({ data: [], error: null })),
      })),
    })),
  })),
}));
jest.mock('@/lib/services/discovery/week-scout-swells', () => {
  const actual = jest.requireActual('@/lib/services/discovery/week-scout-swells');
  return { ...actual, buildWeekScoutSwells: jest.fn(actual.buildWeekScoutSwells) };
});
jest.mock('@/lib/recommendations/canonical-decision/discovery-adapter', () => {
  const actual = jest.requireActual('@/lib/recommendations/canonical-decision/discovery-adapter');
  return { ...actual, getCanonicalPersonalCall: jest.fn(actual.getCanonicalPersonalCall) };
});

import {
  generateWeekScoutForecast,
  generateWeekScoutForecastForDays,
  generateWeekScoutRankingForDays,
  alignDayBestWithSessionPick,
  type CanonicalWeekScoutResponse,
  type WeekScoutRequest,
  weekScoutAnswerExpiry,
  weekScoutDependenciesAt,
  type WeekScoutServiceDependencies,
} from '@/lib/services/discovery/week-scout';
import {
  buildCanonicalDecisionFromSurfDiscovery,
  getCanonicalPersonalCall,
} from '@/lib/recommendations/canonical-decision/discovery-adapter';
import { buildWeekScoutSwells } from '@/lib/services/discovery/week-scout-swells';
import { verdictScoreLabel } from '@/lib/recommendations/canonical-decision/engine';
import { resolveRecommendationLabel } from '@/lib/services/discovery/recommendation-label';
import { getQualityLabel } from '@/lib/utils/score-color-utils';
import { verdictFromRecommendationLabel } from '@/lib/utils/surf-call-logic';
import type { SkillLevel } from '@/lib/domains/user-preferences';
import type { SurfDiscoveryRecommendation } from '@/types/personalization';
import type { Beach } from '@/types/database';
import { formatReasonSentence } from '@/lib/domains/scoring/reason-sentences';
import type { EnhancedForecastEntity } from '@/types/forecast';
import { weekScoutPersonalCallViolations } from '@/__tests__/fixtures/week-scout-contract';
import { scoreLabel } from '@/lib/utils/score-color-utils';
import {
  calculateDistancePenalty,
  WORTH_THE_DRIVE_REASON,
} from '@/lib/services/discovery/distance-friction';
import { calculateDistanceInMiles } from '@/lib/utils/distance-utils';
import { deriveDisplayWindow } from '@/lib/services/discovery/window-authority';
import { runWithStageTimings } from '@/lib/observability/request-timing';
import type { WindowSelectorOptions } from '@/lib/services/discovery/window-selector/types';
import { localDateTimeToUTC } from '@/lib/utils/forecast-time-resolver';
import { scoreWindowForSelection } from '@/lib/services/discovery/window-selector/window-scorer';
import { expectConsoleWarnings } from '@/__tests__/setup/test-utils';

const BEACH_A = '11111111-1111-4111-8111-111111111111';
const BEACH_B = '22222222-2222-4222-8222-222222222222';
const K40_LOCATION = { lat: 32.2, lon: -116.91 };

function beach(id: string, name: string): Beach {
  return {
    id,
    name,
    lat: 21.3,
    lon: -157.8,
    is_private: false,
    skill_level: 'intermediate',
    timezone: 'Pacific/Honolulu',
    // Explicit: scoring no longer assumes an east offshore for beaches without orientation.
    wind_offshore_deg: 90,
  } as Beach;
}

function forecast(beachId: string, forecastAt: string): EnhancedForecastEntity {
  return {
    id: `${beachId}:${forecastAt}`,
    beach_id: beachId,
    forecast_at: forecastAt,
    wave_height: '3.5',
    wave_period: '12s',
    wave_direction: 'NW',
    wind_speed: '5',
    wind_direction: 'E',
    tide_height: '1.4',
    tide_status: 'Rising',
    water_temp: '78°F',
    confidence_score: 82,
    data_source: 'NOAA_NWS',
    created_at: '2026-07-31T12:00:00.000Z',
    updated_at: '2026-07-31T13:30:00.000Z',
  } as EnhancedForecastEntity;
}

function dependencies(): WeekScoutServiceDependencies {
  const beaches = [beach(BEACH_A, 'Ala Moana'), beach(BEACH_B, 'Diamond Head')];
  const rows = new Map<string, EnhancedForecastEntity[]>(beaches.map((candidate) => [
    candidate.id,
    [
      forecast(candidate.id, '2026-07-31T16:00:00.000Z'),
      forecast(candidate.id, '2026-07-31T20:00:00.000Z'),
      forecast(candidate.id, '2026-08-01T00:00:00.000Z'),
    ],
  ]));

  const selectBestWindows = jest.fn((options: WindowSelectorOptions) => (
    options.forecasts.map((sourceForecast) => {
      const start = new Date(sourceForecast.forecast_at);
      return {
        start,
        end: new Date(start.getTime() + 2 * 60 * 60 * 1000),
        peakTime: new Date(start.getTime() + 60 * 60 * 1000),
        tide: sourceForecast.tide_status ?? 'Unknown',
        wind: `${sourceForecast.wind_speed} ${sourceForecast.wind_direction}`,
        waveHeight: sourceForecast.wave_height ?? 'Unknown',
        wavePeriod: sourceForecast.wave_period ?? 'Unknown',
        dataSource: sourceForecast.data_source ?? 'unknown',
        confidence: sourceForecast.confidence_score ?? 0,
        timezone: 'Pacific/Honolulu',
        sourceForecast,
      };
    })
  ));

  return {
    now: new Date('2026-07-31T14:00:00.000Z'),
    fetchBeaches: jest.fn(async () => beaches),
    fetchForecasts: jest.fn(async () => rows),
    fetchSunTimes: jest.fn(async () => new Map()),
    fetchRankingContext: jest.fn(async () => ({
      implicitPrefs: null, learnedPrefs: null, affinityMap: new Map(), implicitWeight: 0,
    })),
    fetchSkill: jest.fn(async () => 'intermediate'),
    fetchMatchEvidence: jest.fn(async () => new Map()),
    calculatePersonalizationBonus: jest.fn(() => ({
      affinityBonus: 0,
      personalizationBonus: 0,
      reasons: [],
    })),
    selectBestWindows: selectBestWindows as unknown as WeekScoutServiceDependencies['selectBestWindows'],
    scoreWindowCondition: jest.fn((_forecast, candidateBeach) => (
      candidateBeach.id === BEACH_B ? 84 : 78
    )),
    scoreBeach: jest.fn((_beach, _forecast, options) => ({
      total: 80 + (options?.affinityBonus ?? 0),
      matchQuality: 'excellent',
      subscores: {
        waveHeightFit: 22,
        periodEnergyScore: 18,
        windAlignment: 19,
        tideFit: 14,
        affinityBonus: options?.affinityBonus ?? 0,
        personalizationBonus: 0,
        distancePenalty: 0,
      },
      reasons: ['Clean wind and solid period'],
      warnings: [],
    })),
    beachToSpotProfile: jest.fn(() => ({ kind: 'beach' } as never)),
    rankWindows: jest.fn((recommendations) => ({
      reranked: recommendations,
      diagnostics: recommendations.map((recommendation, index) => ({
        beachSlug: recommendation.beach.id,
        representativeSlotScore: recommendation.score,
        setupSuitability: 80,
        windAlignment: recommendation.subscores.windAlignment,
        tideFit: recommendation.subscores.tideFit,
        waveHeightFit: recommendation.subscores.waveHeightFit,
        periodEnergyScore: recommendation.subscores.periodEnergyScore,
        affinityBonus: recommendation.subscores.affinityBonus,
        windowDurationHours: 2,
        windowPersistence: 100,
        heroWindowScore: recommendation.beach.id === BEACH_B ? 88 : 82,
        finalRank: index,
        isHero: index === 0,
        sharedSetupSignal: { directionDeg: 315, periodS: 12, source: 'cluster-majority' },
      })),
    })),
  };
}

function k40Dependencies(rawScores: Record<string, number>): WeekScoutServiceDependencies {
  const deps = dependencies();
  const beaches = [
    { ...beach(BEACH_A, 'K-40'), ...K40_LOCATION },
    { ...beach(BEACH_B, 'Ocean Beach Pier'), lat: 32.749, lon: -117.252 },
  ];
  deps.fetchBeaches = jest.fn(async () => beaches);
  deps.rankWindows = jest.fn((recommendations) => ({
    reranked: recommendations,
    diagnostics: recommendations.map((recommendation, index) => ({
      beachSlug: recommendation.beach.id,
      representativeSlotScore: recommendation.score,
      setupSuitability: 80,
      windAlignment: recommendation.subscores.windAlignment,
      tideFit: recommendation.subscores.tideFit,
      waveHeightFit: recommendation.subscores.waveHeightFit,
      periodEnergyScore: recommendation.subscores.periodEnergyScore,
      affinityBonus: recommendation.subscores.affinityBonus,
      windowDurationHours: 2,
      windowPersistence: 100,
      heroWindowScore: rawScores[recommendation.beach.id],
      finalRank: index,
      isHero: index === 0,
      sharedSetupSignal: { directionDeg: 315, periodS: 12, source: 'cluster-majority' },
    })),
  }));
  return deps;
}

import { getLocalHour } from '@/lib/utils/timezone-utils.shared';

describe('generateWeekScoutForecast', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockEvaluateMajorEventHoldCandidates.mockImplementation(
      async ({ candidates }: { candidates: Array<{ candidateId: string }> }) =>
        candidates.map(({ candidateId }) => ({
          candidateId,
          evaluation: {
            outcome: 'allow',
            holdIds: [],
            holdEpoch: 'week-scout-test-epoch',
          },
          recommendationAvailability: {
            state: 'available',
            holdEpoch: 'week-scout-test-epoch',
          },
        })),
    );
  });

  it('times each parallel read inside ws-reads', async () => {
    const deps = dependencies();
    deps.fetchBeaches = jest.fn(async () => [beach(BEACH_A, 'Avalanche')]);
    deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, [forecast(BEACH_A, '2026-09-23T18:00:00.000Z')]]]));
    const { stages, result } = runWithStageTimings(() => generateWeekScoutRankingForDays('user-timing', {
      candidateBeachIds: [BEACH_A], localTimezone: 'America/Los_Angeles',
      startLocalDate: '2026-09-23', dayCount: 1,
    }, deps));
    await result;
    expect(stages.map((stage) => stage.name)).toEqual(expect.arrayContaining([
      'ws-read-forecasts', 'ws-read-sun', 'ws-read-context', 'ws-read-skill', 'ws-read-boards', 'ws-read-tide', 'ws-reads',
    ]));
  });

  it('keeps Avalanche at 64 MAYBE/FAIR despite an advanced longboard personalization boost', async () => {
    const deps = dependencies();
    const avalanche = { ...beach(BEACH_A, 'Avalanche'), skill_level: 'advanced', timezone: 'America/Los_Angeles' };
    deps.now = new Date('2026-09-22T19:30:00.000Z');
    const row = { ...forecast(BEACH_A, '2026-09-23T18:00:00.000Z'), wave_height: '2.4 ft' };
    deps.fetchBeaches = jest.fn(async () => [avalanche]);
    deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, [row]]]));
    deps.fetchSkill = jest.fn(async () => 'advanced');
    // Southpoint longboard 2+1 is a board name; scoring consumes its longboard class.
    deps.fetchBoardClasses = jest.fn(async () => ['longboard' as const]);
    deps.fetchRankingContext = jest.fn(async () => ({} as never));
    deps.calculatePersonalizationBonus = jest.fn(() => ({
      affinityBonus: 8, personalizationBonus: 6, reasons: ['Wind matches your usual sessions'],
    }));
    deps.scoreWindowCondition = jest.fn(() => 64);
    const response = await generateWeekScoutRankingForDays('user-avalanche', {
      candidateBeachIds: [BEACH_A], localTimezone: 'America/Los_Angeles',
      startLocalDate: '2026-09-23', dayCount: 1,
    }, deps);
    const windows = response.days[0].windows;
    expect(windows).toHaveLength(1);
    expect(windows[0]).toMatchObject({ conditionScore: 64, verdict: 'maybe', rankingScore: 82 });
    expect(windows[0].rankedSpots).toEqual([
      expect.objectContaining({ conditionScore: 64, verdict: 'maybe', rankingScore: 82 }),
    ]);
    const recommendation = (deps.rankWindows as jest.Mock).mock.calls
      .flatMap(([recs]: [SurfDiscoveryRecommendation[]]) => recs)[0];
    const call = buildCanonicalDecisionFromSurfDiscovery({
      anchorTime: deps.now.toISOString(),
      scope: {
        kind: 'plan_next_session', windowStart: deps.now.toISOString(),
        windowEnd: '2026-09-24T00:00:00.000Z', timezone: 'America/Los_Angeles',
      },
      profileExperience: 'Advanced',
      recommendationAvailability: { state: 'available', holdEpoch: 'regression' },
      recommendations: [{ ...recommendation, score: 64 }],
    });
    expect(call.verdict).toBe('maybe');
    expect(call.selection!.evidence).toMatchObject({ conditionScore: 64, recommendationLabel: 'Maybe' });
    expect(verdictFromRecommendationLabel(call.selection!.evidence.recommendationLabel!)).toBe('MAYBE');
    expect(getQualityLabel(windows[0].conditionScore!)).toBe('FAIR');
    expect(getQualityLabel(call.selection!.evidence.conditionScore)).toBe('FAIR');
    expect(deps.scoreWindowCondition).toHaveBeenCalledWith(row, avalanche, 'advanced', ['longboard']);
    expect(deps.rankWindows).toHaveBeenCalledWith([
      expect.objectContaining({ score: 78 }),
    ]);
  });

  it.each(
    ([null, 'beginner', 'intermediate', 'advanced', 'expert'] as const).flatMap((skill) =>
      [0, 39, 40, 54, 55, 64, 69, 70, 79, 80, 100].flatMap((score) =>
        ([null, 'GOOD', 'FAIR', 'MEH'] as const).map((matchLabel) => ({ skill, score, matchLabel })),
      ),
    ),
  )('matches surf-call for score=$score skill=$skill learned=$matchLabel', async ({ skill, score, matchLabel }) => {
    const deps = dependencies();
    const candidateBeach = { ...beach(BEACH_A, 'Safe beach'), skill_level: 'beginner' };
    const row = { ...forecast(BEACH_A, '2026-07-31T20:00:00.000Z'), wave_height: '2.4 ft' };
    const similarity: SurfDiscoveryRecommendation['similarity'] = matchLabel === null ? null : {
      state: 'ready', score: 7, label: matchLabel, confidence: 'high',
      bonusApplied: 0, reason: 'History', reasons: ['History'], sessionCount: 20,
    };
    deps.fetchBeaches = jest.fn(async () => [candidateBeach]);
    deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, [row]]]));
    deps.fetchSkill = jest.fn(async (): Promise<SkillLevel | null> => skill);
    deps.fetchBoardClasses = jest.fn(async () => ['longboard' as const]);
    deps.scoreWindowCondition = jest.fn(() => score);
    deps.fetchMatchEvidence = jest.fn(async () => new Map([[`${row.beach_id}:${row.forecast_at}`, similarity]]));
    const ranked = await generateWeekScoutRankingForDays('user-parity', {
      candidateBeachIds: [BEACH_A], localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31', dayCount: 1,
    }, deps);
    const window = ranked.days[0].windows[0];
    expect(window).toMatchObject({ beachId: BEACH_A, conditionScore: score });
    const call = buildCanonicalDecisionFromSurfDiscovery({
      anchorTime: deps.now.toISOString(),
      scope: {
        kind: 'plan_next_session', windowStart: deps.now.toISOString(),
        windowEnd: '2026-08-01T14:00:00.000Z', timezone: 'Pacific/Honolulu',
      },
      profileExperience: skill,
      recommendationAvailability: { state: 'available', holdEpoch: 'parity' },
      recommendations: [{
        recommendationId: window.id, beach: candidateBeach, forecast: row,
        window: { start: new Date(window.start), end: new Date(window.end), timezone: 'Pacific/Honolulu' },
        score, similarity,
        recommendationLabel: resolveRecommendationLabel({ beach: candidateBeach, forecast: row, score }).label,
      } as SurfDiscoveryRecommendation],
    });
    expect(call.selection).not.toBeNull();
    const verdicts = { worth_it: 'go', maybe: 'maybe', skip: 'no' } as const;
    expect(verdicts[window.verdict!]).toBe(call.verdict);
    const labels = { worth_it: 'Worth it', maybe: 'Maybe', skip: 'Skip' } as const;
    expect(labels[window.verdict!]).toBe(call.selection!.evidence.recommendationLabel);
    // The personal call is the decision Detail makes, and its label is the one
    // Detail prints; only a maybe below FAIR keeps RIDEABLE where conditionLabel says FAIR.
    expect(window.personalVerdict).toBe(call.verdict);
    expect(window.personalLabel).toBe(
      call.verdict === 'maybe' && call.selection!.evidence.conditionScore < 55
        ? 'RIDEABLE'
        : call.conditionLabel,
    );
    expect(window.personalLabel).toBe(verdictScoreLabel(call.verdict, call.selection!.evidence.conditionScore));
    expect(window.conditionScore).toBe(score);
    expect(window.rankingScore).toBe(82);
    expect(deps.fetchMatchEvidence).toHaveBeenCalledTimes(1);
  });

  it('opts into row liveness so the 08:00 morning bucket remains open at 09:16', async () => {
    const deps = dependencies();
    deps.now = new Date('2026-07-31T19:16:00.000Z'); // 09:16 Honolulu
    const rows = ['15:00', '18:00'].map((time) => (
      forecast(BEACH_A, `2026-07-31T${time}:00.000Z`)
    ));
    deps.fetchBeaches = jest.fn(async () => [beach(BEACH_A, 'Ala Moana')]);
    deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, rows]]));
    const actual = jest.requireActual('@/lib/services/discovery/window-selector/window-selector-core');
    const selector = jest.fn((options: WindowSelectorOptions) => actual.selectBestWindows(options));
    deps.selectBestWindows = selector as unknown as WeekScoutServiceDependencies['selectBestWindows'];

    const response = await generateWeekScoutForecastForDays('user-week-scout', {
      candidateBeachIds: [BEACH_A], localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31', dayCount: 1,
    }, deps);

    const morning = response.days[0].windows.find(({ bucket }) => bucket === 'morning');
    expect(morning).toMatchObject({ bucket: 'morning', start: rows[1].forecast_at });
    expect(new Date(morning!.end).getTime()).toBeGreaterThan(deps.now.getTime());
    expect(new Date(morning!.displayWindowEnd).getTime()).toBeGreaterThan(deps.now.getTime());
    expect(selector).toHaveBeenCalledWith(expect.objectContaining({
      rowLiveness: 'until-next-row', now: deps.now,
    }));
  });

  it.each(['Pacific/Honolulu', 'America/Los_Angeles'].flatMap((timezone) => (
    [[70, 70, 70, 70], [0, 70, 70, 70], [0, 90, 70, 70]].map((scores) => ({ timezone, scores }))
  )))(
    'returns populated, live morning and midday slots at 09:16 in $timezone with scores $scores',
    async ({ timezone, scores }) => {
      const localDate = '2026-10-16';
      const time = (value: string): Date => localDateTimeToUTC(localDate, `${value}:00`, timezone);
      const deps = dependencies();
      deps.now = time('09:16');
      const candidateBeach = { ...beach(BEACH_A, 'Morning Beach'), timezone };
      const rows = ['05:00', '08:00', '11:00', '14:00'].map((value, index) => ({
        ...forecast(BEACH_A, time(value).toISOString()),
        wave_height: scores[index] === 0 ? '0' : String(1 + (scores[index] - 52) / 18),
        wave_period: '13s', wind_speed: '0', tide_height: null, tide_status: null,
        wind_direction_deg: 120, // Edge of the offshore cone: direction adds and takes nothing.
      }));
      expect(rows.map((row) => scoreWindowForSelection(row, candidateBeach))).toEqual(scores);
      deps.fetchBeaches = jest.fn(async () => [candidateBeach]);
      deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, rows]]));
      deps.fetchSunTimes = jest.fn(async () => new Map([[BEACH_A, {
        sunrises: [time('06:30')], sunsets: [time('18:30')],
      }]]));
      deps.selectBestWindows = jest.requireActual('@/lib/services/discovery/window-selector/window-selector-core').selectBestWindows;
      deps.scoreWindowCondition = (row, candidate, skill, boards) => (
        scoreWindowForSelection(row, candidate, null, skill, boards)
      );

      const response = await generateWeekScoutForecastForDays('user-week-scout', {
        candidateBeachIds: [BEACH_A], localTimezone: timezone,
        startLocalDate: localDate, dayCount: 1,
      }, deps);
      const morning = response.days[0].windows.filter(({ bucket }) => bucket === 'morning');
      expect(morning).toHaveLength(1);
      expect(morning[0]).toMatchObject({
        start: time('08:00').toISOString(), end: time('12:00').toISOString(),
        peakTime: time('09:16').toISOString(), rankingScore: 82,
        displayWindowStart: time('08:00').toISOString(), displayWindowEnd: time(scores[1] === 90 ? '10:00' : '10:30').toISOString(),
      });
      expect(morning[0]).not.toHaveProperty('currentConditionsEnd');
      expect(Date.parse(morning[0].start)).toBeLessThan(deps.now.getTime());
      expect(Date.parse(morning[0].end)).toBeGreaterThan(deps.now.getTime());
      expect(Date.parse(morning[0].displayWindowEnd)).toBeGreaterThan(deps.now.getTime());
      expect(response.recommendationAvailability).toMatchObject({ state: 'available' });
      expect(response.coverage?.days[0].buckets.find(({ bucket }) => bucket === 'morning'))
        .toMatchObject({ evaluated: 1, noWindow: 0, missing: 0 });
      expect(response.days[0].windows.filter(({ bucket }) => bucket === 'midday'))
        .toEqual([expect.objectContaining({ start: time('11:00').toISOString() })]);
    },
  );

  describe.each(['Pacific/Honolulu', 'America/Los_Angeles'])('slot time and conditions in %s', (timezone) => {
    const localDate = '2026-10-16';
    const time = (value: string): Date => localDateTimeToUTC(localDate, `${value}:00`, timezone);
    const hourly = Array.from({ length: 13 }, (_, i) => `${String(i + 5).padStart(2, '0')}:00`);
    const profiles = [
      { name: '3-hourly morning peak', hours: ['05:00', '08:00', '11:00', '14:00'], scores: [0, 90, 70, 70] },
      { name: 'hourly, display crosses midday', hours: hourly, scores: [30, 30, 30, 30, 80, 70, 75, 85, 40, 40, 40, 40, 40] },
      { name: 'live midday row beats the next one', hours: ['07:00', '09:00', '10:00', '12:00'], scores: [80, 80, 70, 30] },
      { name: 'next midday row beats the live one', hours: ['07:00', '09:00', '10:00', '12:00'], scores: [80, 80, 30, 70] },
    ];
    // Native `windowHasClosed` (canonical-week-scout.ts): a slot closes at its display end.
    const appReadsClosed = (window: { displayWindowEnd: string; end: string }, now: Date): boolean => (
      Date.parse(window.displayWindowEnd ?? window.end) <= now.getTime()
    );

    async function generate(profile: typeof profiles[number], now: string) {
      const deps = dependencies();
      deps.now = time(now);
      const candidateBeach = { ...beach(BEACH_A, 'Slot Beach'), timezone };
      const rows = profile.hours.map((value, index) => {
        const score = profile.scores[index];
        return {
          ...forecast(BEACH_A, time(value).toISOString()),
          wave_height: score === 0 ? '0' : String(1 + (score - (score >= 52 ? 52 : 7)) / 18),
          wave_period: score >= 52 ? '13s' : '0s', wind_speed: score >= 52 ? '0' : '14',
          wind_direction_deg: 120, // Edge of the offshore cone: direction adds and takes nothing.
          tide_height: null, tide_status: null,
        };
      });
      expect(rows.map((row) => scoreWindowForSelection(row, candidateBeach))).toEqual(profile.scores);
      deps.fetchBeaches = jest.fn(async () => [candidateBeach]);
      deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, rows]]));
      deps.fetchSunTimes = jest.fn(async () => new Map([[BEACH_A, {
        sunrises: [time('06:30')], sunsets: [time('18:30')],
      }]]));
      deps.selectBestWindows = jest.requireActual('@/lib/services/discovery/window-selector/window-selector-core').selectBestWindows;
      deps.scoreWindowCondition = (row, candidate, skill, boards) => (
        scoreWindowForSelection(row, candidate, null, skill, boards)
      );
      const response = await generateWeekScoutForecastForDays('user-week-scout', {
        candidateBeachIds: [BEACH_A], localTimezone: timezone, startLocalDate: localDate, dayCount: 1,
      }, deps);
      return { response, deps };
    }

    it.each(profiles.flatMap((profile) => (
      ['07:55', '08:20', '09:16', '09:59', '10:15', '10:45', '12:30'].map((now) => ({ profile, now }))
    )))('shows each slot with its own daypart hours and conditions: $profile.name at $now', async ({ profile, now }) => {
      const { response, deps } = await generate(profile, now);
      for (const window of response.days[0].windows) {
        const daypart = (iso: string): string => {
          const hour = getLocalHour(new Date(iso), timezone)!;
          return hour < 10 ? 'morning' : hour < 14 ? 'midday' : 'evening';
        };
        expect({ bucket: window.bucket, start: daypart(window.start) })
          .toEqual({ bucket: window.bucket, start: window.bucket });
        // The time a slot names starts inside the slot, and its conditions come from inside it.
        expect({ bucket: window.bucket, displayStart: daypart(window.displayWindowStart) })
          .toEqual({ bucket: window.bucket, displayStart: window.bucket });
        expect({ bucket: window.bucket, peak: daypart(window.peakTime) })
          .toEqual({ bucket: window.bucket, peak: window.bucket });
        expect(Date.parse(window.peakTime)).toBeGreaterThanOrEqual(Date.parse(window.displayWindowStart));
        expect(Date.parse(window.peakTime)).toBeLessThanOrEqual(Date.parse(window.displayWindowEnd));
        // The server never sends a window the app already reads as passed.
        expect(appReadsClosed(window, deps.now)).toBe(false);
      }
    });

    it('grades the open 08:00 morning window from the 08:00 row at 09:16, not the 11:00 midday row', async () => {
      const { response } = await generate(profiles[0], '09:16');
      const morning = response.days[0].windows.find(({ bucket }) => bucket === 'morning');
      const midday = response.days[0].windows.find(({ bucket }) => bucket === 'midday');
      expect(morning).toMatchObject({ start: time('08:00').toISOString(), conditionScore: 90 });
      expect(Date.parse(morning!.displayWindowStart)).toBeLessThanOrEqual(time('09:16').getTime());
      expect(Date.parse(morning!.displayWindowEnd)).toBeGreaterThan(time('09:16').getTime());
      expect(midday).toMatchObject({ start: time('11:00').toISOString(), conditionScore: 70 });
    });

    it('keeps the hourly 09:00 morning session on morning hours instead of 10:15–12:45', async () => {
      const { response } = await generate(profiles[1], '08:20');
      const morning = response.days[0].windows.find(({ bucket }) => bucket === 'morning');
      const midday = response.days[0].windows.find(({ bucket }) => bucket === 'midday');
      expect(morning).toMatchObject({ start: time('09:00').toISOString(), conditionScore: 80 });
      expect(Date.parse(morning!.displayWindowStart)).toBeLessThan(time('10:00').getTime());
      expect(Date.parse(morning!.displayWindowEnd)).toBeLessThanOrEqual(Date.parse(midday!.displayWindowStart));
    });

    it('keeps the 10:00 row until NOW switches to the weaker noon row at 11:00', async () => {
      const bands = [];
      for (const clock of ['10:20', '10:59']) {
        const now = time(clock);
        const { response } = await generate(profiles[2], clock);
        const midday = response.days[0].windows.find(({ bucket }) => bucket === 'midday');
        expect({ clock, ...midday }).toMatchObject({ clock, start: time('10:00').toISOString(), conditionScore: 70 });
        expect(Date.parse(midday!.peakTime)).toBeGreaterThanOrEqual(now.getTime());
        // Underway: the card reads "Now until …", not "Starts 10:45".
        expect(Date.parse(midday!.displayWindowStart)).toBeLessThanOrEqual(now.getTime());
        expect(Date.parse(midday!.displayWindowEnd)).toBeGreaterThan(now.getTime());
        bands.push([midday!.displayWindowStart, midday!.displayWindowEnd]);
      }
      // The band holds still while the same row stays live.
      expect(bands[1]).toEqual(bands[0]);
      expect(bands[0][1]).toBe(time('11:00').toISOString());
      const { response } = await generate(profiles[2], '11:30');
      expect(response.days[0].windows.find(({ bucket }) => bucket === 'midday'))
        .toMatchObject({ start: time('12:00').toISOString(), conditionScore: 30 });
    });

    it('still grades midday from the 12:00 row at 10:20 when it beats the live 10:00 row', async () => {
      const { response } = await generate(profiles[3], '10:20');
      const midday = response.days[0].windows.find(({ bucket }) => bucket === 'midday');
      expect(midday).toMatchObject({ conditionScore: 70, peakTime: time('12:00').toISOString() });
    });
  });

  it.each(['Pacific/Honolulu', 'America/Los_Angeles'].flatMap((timezone) => (
    [[70, 70, 47, 47, 47], [65, 65, 45, 45, 45]].map((scores) => ({ timezone, scores }))
  )))('keeps the real future-day morning winner recommendable for $scores in $timezone', async ({ timezone, scores }) => {
    const date = '2026-10-18';
    const time = (value: string, day = date): Date => localDateTimeToUTC(day, `${value}:00`, timezone);
    const deps = dependencies();
    deps.now = time('09:16', '2026-10-16');
    const candidateBeach = { ...beach(BEACH_A, 'Future Beach'), timezone };
    const rows = ['05:00', '08:00', '11:00', '14:00', '17:00'].map((value, index) => {
      const score = scores[index];
      return {
        ...forecast(BEACH_A, time(value).toISOString()),
        wave_height: String(1 + (score - (score >= 52 ? 52 : 7)) / 18),
        wave_period: score >= 52 ? '13s' : '0s', wind_speed: score >= 52 ? '0' : '14',
          wind_direction_deg: 120, // Edge of the offshore cone: direction adds and takes nothing.
        tide_height: null, tide_status: null,
      };
    });
    expect(rows.map((row) => scoreWindowForSelection(row, candidateBeach))).toEqual(scores);
    deps.fetchBeaches = jest.fn(async () => [candidateBeach]);
    deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, rows]]));
    deps.fetchSunTimes = jest.fn(async () => new Map([[BEACH_A, {
      sunrises: [time('06:40')], sunsets: [time('18:20')],
    }]]));
    deps.selectBestWindows = jest.requireActual('@/lib/services/discovery/window-selector/window-selector-core').selectBestWindows;
    deps.scoreWindowCondition = (row, candidate, skill, boards) => (
      scoreWindowForSelection(row, candidate, null, skill, boards)
    );
    const response = await generateWeekScoutForecastForDays('user-week-scout', {
      candidateBeachIds: [BEACH_A], localTimezone: timezone, startLocalDate: date, dayCount: 1,
    }, deps);
    const day = response.days[0];
    expect(day.windows).toEqual([expect.objectContaining({
      bucket: 'morning', start: time('06:10').toISOString(), isBeachDayBest: true,
    })]);
    expect(day.bestWindowId).toBe(day.windows[0].id);
    expect(day.windows[0].verdict).not.toBe('skip');
    expect(day.exclusionReasons).toEqual([]);
  });

  it('reuses canonical scoring for a two-day weekend request', async () => {
    const response = await generateWeekScoutForecastForDays(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A, BEACH_B],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 2,
      },
      dependencies(),
    );

    expect(response.days.map((day) => day.localDate)).toEqual([
      '2026-07-31',
      '2026-08-01',
    ]);
    expect(response.scorerVersion).toBe('week-scout-v2:day-window-authority-v1');
  });

  it('returns every scored-row partition and identifies the existing scorer focus only when material', async () => {
    const deps = dependencies();
    const rows = new Map<string, EnhancedForecastEntity[]>([
      [BEACH_A, [{
        ...forecast(BEACH_A, '2026-07-31T16:00:00.000Z'),
        swell_1_height: '2 ft', swell_1_period: '13s', swell_1_direction: 'SSW',
        swell_2_height: '3 ft', swell_2_period: '6s', swell_2_direction: 'W',
        wind_wave_height: '0 ft', wind_wave_period: null, wind_wave_direction: null,
      }]],
      [BEACH_B, [forecast(BEACH_B, '2026-07-31T16:00:00.000Z')]],
    ]);
    deps.fetchForecasts = jest.fn(async () => rows);

    const response = await generateWeekScoutForecastForDays('user-week-scout', {
      candidateBeachIds: [BEACH_A, BEACH_B],
      localTimezone: 'Pacific/Honolulu', startLocalDate: '2026-07-31', dayCount: 1,
    }, deps);
    const window = response.days[0].windows.find((item) => item.beachId === BEACH_A);

    expect(window?.forecast.components).toEqual([
      expect.objectContaining({ kind: 'swell_1', height: '2 ft', period: '13s', direction: 'SSW', source: null }),
      expect.objectContaining({ kind: 'swell_2', height: '3 ft', period: '6s', direction: 'W', source: null }),
      expect.objectContaining({ kind: 'wind_sea', height: '0 ft', period: null, direction: null, source: null }),
    ]);
    expect(window?.forecast.scoringComponent).toBe('swell_2');
  });

  it('serialises the display swell period and direction, not the raw peak columns', async () => {
    const deps = dependencies();
    const rows = new Map<string, EnhancedForecastEntity[]>([
      [BEACH_A, [{
        ...forecast(BEACH_A, '2026-07-31T16:00:00.000Z'),
        wave_period: '17s', wave_direction: 'NW',
        swell_1_height: '3 ft', swell_1_period: '10s', swell_1_direction: 'SW',
      }]],
      [BEACH_B, [forecast(BEACH_B, '2026-07-31T16:00:00.000Z')]],
    ]);
    deps.fetchForecasts = jest.fn(async () => rows);

    const response = await generateWeekScoutForecastForDays('user-week-scout', {
      candidateBeachIds: [BEACH_A, BEACH_B],
      localTimezone: 'Pacific/Honolulu', startLocalDate: '2026-07-31', dayCount: 1,
    }, deps);
    const beachA = response.days[0].windows.find((item) => item.beachId === BEACH_A);
    const beachB = response.days[0].windows.find((item) => item.beachId === BEACH_B);

    expect(beachA?.forecast).toMatchObject({ period: '10s', swellDirection: 'SW' });
    // A row without partitions still reads its raw columns.
    expect(beachB?.forecast).toMatchObject({ period: '12s', swellDirection: 'NW' });
  });

  it('serialises the offshore swell when the beach swell window excludes the named swell', async () => {
    const deps = dependencies();
    const exposedBeach = {
      ...beach(BEACH_A, 'Ala Moana'),
      swell_window_center_deg: 200,
      swell_window_halfwidth_deg: 65,
    } as Beach;
    deps.fetchBeaches = jest.fn(async () => [exposedBeach]);
    deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, [{
      ...forecast(BEACH_A, '2026-07-31T16:00:00.000Z'),
      wave_period: '11s', wave_direction: 'N',
      swell_1_period: '11s', swell_1_direction: 'N',
      swell_period_om: 12, swell_direction_om: 188,
    } as EnhancedForecastEntity]]]));

    const response = await generateWeekScoutForecastForDays('user-week-scout', {
      candidateBeachIds: [BEACH_A],
      localTimezone: 'Pacific/Honolulu', startLocalDate: '2026-07-31', dayCount: 1,
    }, deps);

    expect(response.days[0].windows[0].forecast).toMatchObject({ period: '12s', swellDirection: 'S' });
  });

  it('falls back to the raw pair when the row has no period to resolve', async () => {
    const deps = dependencies();
    deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, [{
      ...forecast(BEACH_A, '2026-07-31T16:00:00.000Z'),
      wave_period: null, wave_direction: 'W', swell_1_period: null,
    } as unknown as EnhancedForecastEntity]]]));
    deps.fetchBeaches = jest.fn(async () => [beach(BEACH_A, 'Ala Moana')]);

    const response = await generateWeekScoutForecastForDays('user-week-scout', {
      candidateBeachIds: [BEACH_A],
      localTimezone: 'Pacific/Honolulu', startLocalDate: '2026-07-31', dayCount: 1,
    }, deps);

    expect(response.days[0].windows[0].forecast).toMatchObject({ period: null, swellDirection: 'W' });
  });

  it('preserves every allowed two-day window for Weekend Scout ranking', async () => {
    const response = await generateWeekScoutRankingForDays(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A, BEACH_B],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 2,
      },
      dependencies(),
    );

    expect(response.days).toHaveLength(2);
    expect(response.days[0].windows).toHaveLength(6);
    expect(response.days[0].windows.every((window) => (
      window.rankingScore !== null
      && window.conditionScore !== null
      && window.safe !== null
      && window.rideable !== null
    ))).toBe(true);
  });

  it.each([0, 11, 1.5])('rejects unsupported internal dayCount %s', async (dayCount) => {
    await expect(
      generateWeekScoutForecastForDays(
        'user-week-scout',
        {
          candidateBeachIds: [BEACH_A],
          localTimezone: 'Pacific/Honolulu',
          startLocalDate: '2026-08-01',
          dayCount,
        },
        dependencies(),
      ),
    ).rejects.toThrow(/dayCount/i);
  });

  it('keeps the session pick inside the preferred session time and reports it', async () => {
    const request = {
      candidateBeachIds: [BEACH_A, BEACH_B],
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 7 as const,
    };
    const unset = await generateWeekScoutForecast('user-week-scout', request, dependencies());
    const unsetSelection = unset.sessionDecision.selection!;
    // Without a preference this fixture's best session is a morning one.
    expect(getLocalHour(new Date(unsetSelection.windowStart), unsetSelection.timezone)).toBeLessThan(10);
    expect(unset.sessionTimePreference).toBeNull();

    const afternoon = await generateWeekScoutForecast('user-week-scout', { ...request, sessionTime: 'afternoon' }, dependencies());
    const selection = afternoon.sessionDecision.selection;
    expect(selection).not.toBeNull();
    // The pick overlaps 1–5 PM instead of the higher-ranked 6 AM window.
    expect(getLocalHour(new Date(selection!.windowStart), selection!.timezone)).toBeLessThan(17);
    expect(getLocalHour(new Date(selection!.windowEnd), selection!.timezone)).toBeGreaterThan(13);
    expect(selection!.candidateId).not.toBe(unsetSelection.candidateId);
    expect(afternoon.sessionTimePreference).toBe('afternoon');
    // The day cards follow the preference too, so they agree with the pick.
    const unsetDayBest = unset.days.map((day) => day.bestWindowId);
    const emptyDayBest = afternoon.days
      .filter((_day, index) => unsetDayBest[index] === null)
      .map((day) => day.bestWindowId);
    expect(emptyDayBest).toEqual(unsetDayBest.filter((id) => id === null));
    afternoon.days.filter((_day, index) => unsetDayBest[index] !== null).forEach((day) => {
      const dayBest = day.bestDayWindow!;
      expect(getLocalHour(new Date(dayBest.displayWindowStart), 'Pacific/Honolulu')).toBeLessThan(17);
      expect(getLocalHour(new Date(dayBest.displayWindowEnd), 'Pacific/Honolulu')).toBeGreaterThanOrEqual(13);
    });
    expect(afternoon.days.some((day) => day.bestWindowId === selection!.candidateId)).toBe(true);

    // No window overlaps the evening in this fixture, so it falls back to every window.
    const evening = await generateWeekScoutForecast('user-week-scout', { ...request, sessionTime: 'evening' }, dependencies());
    expect(evening.sessionTimePreference).toBeNull();
    expect(evening.sessionDecision.selection?.candidateId).toBe(unsetSelection.candidateId);
    expect(evening.days.map((day) => day.bestWindowId)).toEqual(unsetDayBest);

    const anyTime = await generateWeekScoutForecast('user-week-scout', { ...request, sessionTime: 'any' }, dependencies());
    expect(anyTime.sessionTimePreference).toBeNull();
    expect(anyTime.sessionDecision.selection?.candidateId).toBe(unsetSelection.candidateId);
  });

  it('keeps a morning selection out of the afternoon preference and off the current conditions end', async () => {
    const deps = dependencies();
    deps.now = new Date('2026-07-31T16:15:00.000Z');
    const result = await generateWeekScoutForecast('user-week-scout', {
      candidateBeachIds: [BEACH_A, BEACH_B],
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 7,
      sessionTime: 'afternoon',
    }, deps);
    const morning = result.days[0].windows.find((window) => window.start === '2026-07-31T16:00:00.000Z');
    expect(morning).toMatchObject({
      end: '2026-07-31T18:00:00.000Z',
      displayWindowEnd: '2026-07-31T18:00:00.000Z',
    });
    expect(morning).not.toHaveProperty('currentConditionsEnd');
    expect(result.days[0].bestDayWindow?.start).toBe('2026-08-01T00:00:00.000Z');
    expect(result.sessionDecision.selection?.windowStart).toBe('2026-08-01T00:00:00.000Z');
  });

  it('names the session pick as the best window of its day and leaves other days alone', () => {
    const window = (id: string) => ({ id, safe: true, rideable: true, verdict: 'maybe', isBeachDayBest: true });
    const response = {
      days: [
        { localDate: '2026-09-26', windows: [window('scripps'), window('la-jolla-shores')], bestWindowId: 'scripps', exclusionReasons: [] },
        { localDate: '2026-09-27', windows: [window('scripps-sun'), window('ljs-sun')], bestWindowId: 'ljs-sun', exclusionReasons: [] },
        { localDate: '2026-09-28', windows: [window('held')], bestWindowId: null, exclusionReasons: ['no_safe_windows'] },
      ],
    } as never;
    const pick = { verdict: 'go', selection: { candidateId: 'la-jolla-shores' } } as never;

    const aligned = alignDayBestWithSessionPick(response, pick) as unknown as { days: { bestWindowId: string | null }[] };
    expect(aligned.days.map((day) => day.bestWindowId)).toEqual(['la-jolla-shores', 'ljs-sun', null]);

    // A vetoed decision leaves the day cards alone.
    const vetoed = alignDayBestWithSessionPick(
      response,
      { verdict: 'no', selection: { candidateId: 'la-jolla-shores' } } as never,
    ) as unknown as { days: { bestWindowId: string | null }[] };
    expect(vetoed.days[0].bestWindowId).toBe('scripps');
  });

  it('keeps the day holding the session pick in agreement with it end to end', async () => {
    const request = {
      candidateBeachIds: [BEACH_A, BEACH_B],
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 7 as const,
    };
    for (const sessionTime of [undefined, 'afternoon'] as const) {
      const response = await generateWeekScoutForecast('user-week-scout', { ...request, sessionTime }, dependencies());
      const selectedId = response.sessionDecision.selection?.candidateId;
      const day = response.days.find((candidate) => candidate.windows.some((window) => window.id === selectedId));
      expect(day?.bestWindowId).toBe(selectedId);
    }
  });

  it('picks a worth_it window over a maybe window with a higher ranking score, and names it the day best', async () => {
    // Ala Moana scores GOOD conditions but ranks lower; Diamond Head ranks higher on a FAIR score.
    const deps = dependencies();
    deps.scoreWindowCondition = jest.fn((_forecast, candidateBeach) => (candidateBeach.id === BEACH_A ? 78 : 55));
    deps.rankWindows = k40Dependencies({ [BEACH_A]: 70, [BEACH_B]: 95 }).rankWindows;
    const request = {
      candidateBeachIds: [BEACH_A, BEACH_B],
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 1 as const,
    };

    const ranking = await generateWeekScoutRankingForDays('user-week-scout', request, deps);
    const rankedBest = ranking.days[0].windows.find(({ id }) => id === ranking.days[0].bestWindowId);
    expect(rankedBest).toMatchObject({ beachId: BEACH_B, verdict: 'maybe' });

    const response = await generateWeekScoutForecastForDays('user-week-scout', request, deps);
    const goWindow = response.days[0].windows.find(
      ({ beachId, isBeachDayBest, verdict }) => beachId === BEACH_A && isBeachDayBest && verdict === 'worth_it',
    );
    expect(goWindow).toMatchObject({ beachId: BEACH_A, verdict: 'worth_it' });
    expect(goWindow!.rankingScore ?? Infinity).toBeLessThan(rankedBest!.rankingScore ?? -Infinity);
    expect(response.sessionDecision.verdict).toBe('go');
    expect(response.sessionDecision.selection?.candidateId).toBe(goWindow!.id);
    expect(response.days[0].bestWindowId).toBe(goWindow!.id);
    expect(alignDayBestWithSessionPick(ranking, response.sessionDecision).days[0].bestWindowId).toBe(goWindow!.id);
  });

  it('records the day best that the session pick replaced, so a replay can tell the two rules apart', async () => {
    const deps = dependencies();
    deps.scoreWindowCondition = jest.fn((_forecast, candidateBeach) => (candidateBeach.id === BEACH_A ? 78 : 55));
    deps.rankWindows = k40Dependencies({ [BEACH_A]: 70, [BEACH_B]: 95 }).rankWindows;
    const request = {
      candidateBeachIds: [BEACH_A, BEACH_B],
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 1 as const,
    };

    const ranking = await generateWeekScoutRankingForDays('user-week-scout', request, deps);
    const response = await generateWeekScoutForecastForDays('user-week-scout', request, deps);
    const [day] = response.days;
    expect(day.bestWindowId).toBe(response.sessionDecision.selection?.candidateId);
    expect(day.preSessionBestWindowId).toBe(ranking.days[0].bestWindowId);
    expect(day.preSessionBestWindowId).not.toBe(day.bestWindowId);
  });

  it('records the day best unchanged on days the session pick did not replace', async () => {
    const response = await generateWeekScoutForecast('user-week-scout', {
      candidateBeachIds: [BEACH_A, BEACH_B],
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 7 as const,
    }, dependencies());
    const selectedId = response.sessionDecision.selection?.candidateId;
    const otherDays = response.days.filter((day) => !day.windows.some((window) => window.id === selectedId));
    expect(otherDays.length).toBeGreaterThan(0);
    for (const day of otherDays) expect(day.preSessionBestWindowId).toBe(day.bestWindowId);
  });

  it('checks the preferred session time against the displayed window, not the raw window', async () => {
    const base = dependencies();
    // One long window per beach: raw 9 AM–4 PM HST, peak 3 PM. The raw span
    // touches the morning, but the window people see is mid-afternoon.
    const selectBestWindows = jest.fn((options: WindowSelectorOptions) => (
      options.forecasts
        .filter((sourceForecast) => sourceForecast.forecast_at === '2026-08-01T00:00:00.000Z')
        .map((sourceForecast) => {
          const at = new Date(sourceForecast.forecast_at).getTime();
          return {
            start: new Date(at - 5 * 60 * 60 * 1000),
            end: new Date(at + 2 * 60 * 60 * 1000),
            peakTime: new Date(at + 60 * 60 * 1000),
            tide: sourceForecast.tide_status ?? 'Unknown',
            wind: `${sourceForecast.wind_speed} ${sourceForecast.wind_direction}`,
            waveHeight: sourceForecast.wave_height ?? 'Unknown',
            wavePeriod: sourceForecast.wave_period ?? 'Unknown',
            dataSource: sourceForecast.data_source ?? 'unknown',
            confidence: sourceForecast.confidence_score ?? 0,
            timezone: 'Pacific/Honolulu',
            sourceForecast,
          };
        })
    ));
    const deps = {
      ...base,
      selectBestWindows: selectBestWindows as unknown as WeekScoutServiceDependencies['selectBestWindows'],
    };
    const request = {
      candidateBeachIds: [BEACH_A, BEACH_B],
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 7 as const,
    };

    const morning = await generateWeekScoutForecast('user-week-scout', { ...request, sessionTime: 'morning' }, deps);
    const selectedId = morning.sessionDecision.selection?.candidateId;
    const selected = morning.days.flatMap((day) => day.windows).find((window) => window.id === selectedId);
    expect(selected).toMatchObject({ id: selectedId });
    expect(getLocalHour(new Date(selected!.start), 'Pacific/Honolulu')).toBeLessThan(10);
    expect(getLocalHour(new Date(selected!.displayWindowStart), 'Pacific/Honolulu')).toBeGreaterThanOrEqual(13);
    // Falls back to the unfiltered pick and does not call it a morning pick.
    expect(morning.sessionTimePreference).toBeNull();

    const afternoon = await generateWeekScoutForecast('user-week-scout', { ...request, sessionTime: 'afternoon' }, deps);
    expect(afternoon.sessionTimePreference).toBe('afternoon');
  });

  it.each(['old', 'new'] as const)('keeps one-day and seven-day light windows identical with %s sun labels', async (labels) => {
    const deps = dependencies();
    const timezone = 'America/Los_Angeles';
    const localDates = ['2026-10-11', '2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17'];
    const paddedDates = ['2026-10-10', ...localDates, '2026-10-18'];
    const pbPoint = { ...beach(BEACH_A, 'PB Point'), timezone, lat: 32.8, lon: -117.25 };
    deps.now = new Date('2026-10-11T12:00:00Z');
    deps.fetchBeaches = jest.fn(async () => [pbPoint]);
    deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, localDates.map((date) => (
      forecast(BEACH_A, localDateTimeToUTC(date, '17:00:00', timezone).toISOString())
    ))]]));
    const sunRows = paddedDates.map((date, index) => ({
      label: labels === 'old' ? `2026-10-${11 + index}` : date,
      sunrise: localDateTimeToUTC(date, '06:51:00', timezone),
      sunset: localDateTimeToUTC(date, '18:22:00', timezone),
    }));
    deps.fetchSunTimes = jest.fn(async (_beachIds, dates) => {
      const rows = sunRows.filter((row) => dates.includes(row.label));
      return new Map([[BEACH_A, { sunrises: rows.map((row) => row.sunrise), sunsets: rows.map((row) => row.sunset) }]]);
    });
    const request = { candidateBeachIds: [BEACH_A], localTimezone: timezone, startLocalDate: localDates[0] };
    const week = await generateWeekScoutForecastForDays('user-week-scout', { ...request, dayCount: 7 }, deps);

    for (const index of [0, 6]) {
      const date = localDates[index];
      const day = await generateWeekScoutForecastForDays('user-week-scout', { ...request, startLocalDate: date, dayCount: 1 }, deps);
      const evening = day.days[0].windows.find((window) => window.bucket === 'evening');
      const weeklyEvening = week.days[index].windows.find((window) => window.bucket === 'evening');
      expect(evening).toMatchObject({ beachId: BEACH_A, bucket: 'evening' });
      expect(weeklyEvening).toMatchObject({ beachId: BEACH_A, bucket: 'evening' });
      expect(evening).toMatchObject({
        displayWindowStart: weeklyEvening!.displayWindowStart,
        displayWindowEnd: weeklyEvening!.displayWindowEnd,
      });
      // Last light is 18:42; the band ends on the mark before it.
      expect(evening!.displayWindowEnd).toBe(localDateTimeToUTC(date, '18:30:00', timezone).toISOString());
      expect(deps.fetchSunTimes).toHaveBeenLastCalledWith([BEACH_A], paddedDates.slice(index, index + 3));
    }
    expect(deps.fetchSunTimes).toHaveBeenNthCalledWith(1, [BEACH_A], paddedDates);
  });

  it('retains every daily ranking while adding one supplemental canonical weekly session', async () => {
    const deps = dependencies();
    const response = await generateWeekScoutForecast(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A, BEACH_B],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 7,
      },
      deps,
    );

    expect(response.days).toHaveLength(7);
    expect(response.days.map((day) => day.localDate)).toEqual([
      '2026-07-31',
      '2026-08-01',
      '2026-08-02',
      '2026-08-03',
      '2026-08-04',
      '2026-08-05',
      '2026-08-06',
    ]);

    const firstDay = response.days[0];
    expect(firstDay.windows).toHaveLength(6);
    expect(new Set(firstDay.windows.map((window) => window.bucket))).toEqual(
      new Set(['morning', 'midday', 'evening']),
    );
    expect(firstDay.windows.filter((window) => window.bucket === 'morning')).toHaveLength(2);
    expect(response.sessionDecision).toMatchObject({
      verdict: 'go',
      selection: {
        beachId: BEACH_B,
      },
      skillEligibility: {
        skill: 'intermediate',
        state: 'eligible',
      },
    });
    const selectedId = response.sessionDecision.selection?.candidateId;
    const visibleDecisions = response.days.flatMap((day) => day.windows);
    expect(visibleDecisions).toHaveLength(6);
    expect(visibleDecisions.every((window) => (
      window.verdict !== null
      && window.conditionScore !== null
      && window.rankingScore !== null
      && window.rideable !== null
      && window.safe !== null
      && window.takeaway !== null
      && window.rankedSpots.length > 0
    ))).toBe(true);
    expect(
      response.days.flatMap((day) => day.windows).every((window) => (
        window.forecast.waveHeight === '3.5'
        && window.forecast.period === '12s'
        && window.forecast.waterTemp === '78°F'
        && window.forecast.tideHeightFt === 1.4
      )),
    ).toBe(true);
    for (const window of firstDay.windows) {
      const display = deriveDisplayWindow({
        rawStart: new Date(window.start),
        rawEnd: new Date(window.end),
        peak: new Date(window.peakTime),
        timezone: 'Pacific/Honolulu',
      });
      expect(window.displayWindowStart).toBe(display.start.toISOString());
      expect(window.displayWindowEnd).toBe(display.end.toISOString());
    }

    const winner = response.days
      .flatMap((day) => day.windows)
      .find((window) => window.id === selectedId);
    expect(winner).toMatchObject({
      beachId: BEACH_B,
      bucket: 'morning',
      verdict: 'worth_it',
      conditionScore: 84,
      rankingScore: 88,
      rideable: true,
      safe: true,
      forecast: {
        waterTemp: '78°F',
        tideHeightFt: 1.4,
        tidePhase: 'Rising',
        freshnessAt: '2026-07-31T13:30:00.000Z',
      },
      takeaway: 'Clean wind and solid period',
      rankedSpots: expect.arrayContaining([
        expect.objectContaining({ beachId: BEACH_A }),
        expect.objectContaining({ beachId: BEACH_B }),
      ]),
    });
    expect(firstDay.bestWindowId).toBe(selectedId);
    expect(firstDay.bestDayWindow).toBe(winner);
    expect(response.days.slice(1).every((day) => day.bestWindowId === null)).toBe(true);
    expect(response.days.slice(1).every((day) => day.bestDayWindow === null)).toBe(true);
    expect(firstDay.exclusionReasons).toEqual([]);
    expect(response.days.slice(1).every((day) => (
      day.exclusionReasons.length === 1
      && day.exclusionReasons[0] === 'no_forecasts'
    ))).toBe(true);

    expect(deps.selectBestWindows).toHaveBeenCalledTimes(6);
    expect((deps.selectBestWindows as jest.Mock).mock.calls.every(
      ([options]: [WindowSelectorOptions]) => options.forecasts.length === 3,
    )).toBe(true);
    expect(deps.rankWindows).toHaveBeenCalledTimes(3);
  });

  describe('10-day horizon', () => {
    const START = '2026-07-31';
    const EARLY_LOOK_DATE = '2026-08-08';

    function tenDayDependencies(): WeekScoutServiceDependencies {
      const deps = dependencies();
      const rows = new Map([BEACH_A, BEACH_B].map((beachId) => [beachId, Array.from({ length: 10 }, (_, day) => (
        [16, 20, 24].map((hour) => forecast(beachId, new Date(Date.UTC(2026, 6, 31 + day, hour)).toISOString()))
      )).flat()]));
      deps.fetchForecasts = jest.fn(async () => rows);
      // An early-look day that out-scores the whole first week: the headline must still ignore it.
      const earlyLook = (row: EnhancedForecastEntity): boolean => row.forecast_at.startsWith(EARLY_LOOK_DATE);
      deps.scoreWindowCondition = jest.fn((row, candidateBeach) => (
        earlyLook(row) ? 97 : candidateBeach.id === BEACH_B ? 84 : 78
      ));
      const rankWindows = dependencies().rankWindows as jest.Mock;
      deps.rankWindows = jest.fn((recommendations: SurfDiscoveryRecommendation[]) => {
        const ranked = rankWindows(recommendations) as ReturnType<WeekScoutServiceDependencies['rankWindows']>;
        return {
          ...ranked,
          diagnostics: ranked.diagnostics.map((diagnostic, index) => (
            earlyLook(recommendations[index].forecast)
              ? { ...diagnostic, heroWindowScore: 99 }
              : diagnostic
          )),
        };
      });
      return deps;
    }

    async function generate(dayCount: 7 | 10) {
      return generateWeekScoutForecast('user-week-scout', {
        candidateBeachIds: [BEACH_A, BEACH_B],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: START,
        dayCount,
      }, tenDayDependencies());
    }

    it('keeps the session decision and the first seven days identical to a 7-day request', async () => {
      const [seven, ten] = await Promise.all([generate(7), generate(10)]);

      expect(ten.days).toHaveLength(10);
      expect(ten.days[8].localDate).toBe(EARLY_LOOK_DATE);
      // The early-look day is the strongest of the horizon, and still not the headline.
      expect(ten.days[8].bestDayWindow?.rankingScore).toBe(99);
      expect(ten.sessionDecision.selection).not.toBeNull();
      expect(Date.parse(ten.sessionDecision.selection!.windowStart))
        .toBeLessThan(Date.parse('2026-08-07T10:00:00.000Z'));
      expect(ten.sessionDecision).toStrictEqual(seven.sessionDecision);
      expect(ten.days.slice(0, 7)).toStrictEqual(seven.days);
      expect(ten.recommendationAvailability).toStrictEqual(seven.recommendationAvailability);
      expect(ten.sessionTimePreference).toStrictEqual(seven.sessionTimePreference);
    });

    it('marks only days seven and later as an early look', async () => {
      const [seven, ten] = await Promise.all([generate(7), generate(10)]);

      for (const day of seven.days) expect(day).not.toHaveProperty('earlyLook');
      expect(JSON.stringify(seven)).not.toContain('earlyLook');
      for (const day of ten.days.slice(0, 7)) expect(day).not.toHaveProperty('earlyLook');
      expect(ten.days.slice(7).map((day) => [day.localDate, day.earlyLook])).toEqual([
        ['2026-08-07', true],
        ['2026-08-08', true],
        ['2026-08-09', true],
      ]);
      // Early-look days are still ranked per day.
      for (const day of ten.days.slice(7)) {
        expect(day.bestWindowId).not.toBeNull();
        expect(day.bestDayWindow?.id).toBe(day.bestWindowId);
      }
    });

    it('accepts a ten-day internal request', async () => {
      const response = await generateWeekScoutForecastForDays('user-week-scout', {
        candidateBeachIds: [BEACH_A, BEACH_B], localTimezone: 'Pacific/Honolulu', startLocalDate: START, dayCount: 10,
      }, tenDayDependencies());

      expect(response.days).toHaveLength(10);
      expect(response.days.filter((day) => day.earlyLook === true)).toHaveLength(3);
    });
  });

  it('week scout names the same window as the full-day selector for the same beach and day', async () => {
    const deps = dependencies();
    const morningForecast = forecast(BEACH_A, '2026-07-31T16:00:00.000Z');
    const eveningForecast = forecast(BEACH_A, '2026-08-01T02:00:00.000Z');
    deps.fetchBeaches = jest.fn(async () => [beach(BEACH_A, 'Ala Moana')]);
    deps.fetchForecasts = jest.fn(async () => new Map([[
      BEACH_A,
      [morningForecast, eveningForecast],
    ]]));
    const defaultRankWindows = deps.rankWindows;
    deps.rankWindows = jest.fn((recommendations) => {
      const ranked = defaultRankWindows(recommendations);
      return {
        ...ranked,
        diagnostics: ranked.diagnostics.map((diagnostic, index) => ({
          ...diagnostic,
          heroWindowScore:
            recommendations[index].window.peakTime?.toISOString()
              === '2026-08-01T03:00:00.000Z'
              ? 99
              : 60,
        })),
      };
    });

    const response = await generateWeekScoutForecastForDays('user-week-scout', {
      candidateBeachIds: [BEACH_A],
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 1,
    }, deps);

    expect(deps.selectBestWindows).toHaveBeenCalledTimes(3);
    const day = response.days[0];
    const morning = day.windows.find(({ bucket }) => bucket === 'morning');
    const evening = day.windows.find(({ bucket }) => bucket === 'evening');
    expect(morning).toMatchObject({
      isBeachDayBest: true,
      start: '2026-07-31T16:00:00.000Z',
      end: '2026-07-31T18:00:00.000Z',
    });
    expect(evening).toMatchObject({
      isBeachDayBest: false,
      rankingScore: 99,
    });
    expect(morning?.rankingScore).toBe(60);
    expect(day.windows).toHaveLength(2);
    expect(day.bestWindowId).toBe(morning?.id);
    expect(day.bestDayWindow).toBe(morning);
    expect(response.sessionDecision.selection?.candidateId).toBe(morning?.id);
  });

  it('does not promote a recommendable preview when the beach day best is skip', async () => {
    const deps = dependencies();
    const morningForecast = forecast(BEACH_A, '2026-07-31T16:00:00.000Z');
    const eveningForecast = forecast(BEACH_A, '2026-08-01T02:00:00.000Z');
    deps.fetchBeaches = jest.fn(async () => [beach(BEACH_A, 'Ala Moana')]);
    deps.fetchForecasts = jest.fn(async () => new Map([[
      BEACH_A,
      [morningForecast, eveningForecast],
    ]]));
    deps.scoreWindowCondition = jest.fn((sourceForecast) => (
      sourceForecast === morningForecast ? 30 : 80
    ));

    const response = await generateWeekScoutForecastForDays('user-week-scout', {
      candidateBeachIds: [BEACH_A],
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 1,
    }, deps);

    const day = response.days[0];
    expect(day.windows.find(({ isBeachDayBest }) => isBeachDayBest)).toMatchObject({
      bucket: 'morning',
      verdict: 'skip',
    });
    expect(day.windows.find(({ isBeachDayBest }) => !isBeachDayBest)).toMatchObject({
      bucket: 'evening',
      verdict: 'worth_it',
    });
    expect(day.bestWindowId).toBeNull();
    expect(day.bestDayWindow).toBeNull();
    expect(day.exclusionReasons).toEqual(['no_recommendable_windows']);
    expect(response.sessionDecision.selection).toBeNull();
  });

  it('keeps the answer live when the sync has not revisited a beach for hours', async () => {
    const deps = dependencies();
    const ingestedLongAgo = { ...forecast(BEACH_A, '2026-07-31T18:00:00.000Z'), data_source: 'CDIP', updated_at: '2026-07-31T02:00:00.000Z' } as EnhancedForecastEntity;
    deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, [ingestedLongAgo]]]));

    const response = await generateWeekScoutForecastForDays('user-week-scout', {
      candidateBeachIds: [BEACH_A],
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 1,
    }, deps);

    // 04:00 in Honolulu; the answer lasts until the local midnight that ends Jul 31.
    expect(response.coverage!.expiresAt).toBe('2026-08-01T10:00:00.000Z');
    expect(response.sessionDecision.expiresAt).toBe('2026-08-01T10:00:00.000Z');
  });

  it('keeps an answer until the end of the local day, falling back to an hour', () => {
    expect(weekScoutAnswerExpiry('2026-11-09T18:06:00.000Z', '2026-11-09', 'America/Los_Angeles'))
      .toBe('2026-11-10T08:00:00.000Z');
    // The Nov 1 DST change: midnight after Oct 31 is still PDT.
    expect(weekScoutAnswerExpiry('2026-10-31T20:00:00.000Z', '2026-10-31', 'America/Los_Angeles'))
      .toBe('2026-11-01T07:00:00.000Z');
    // A stale client date never yields an already-expired answer.
    expect(weekScoutAnswerExpiry('2026-11-09T18:06:00.000Z', '2026-11-07', 'America/Los_Angeles'))
      .toBe('2026-11-09T19:06:00.000Z');
    // A client date ahead of the server's never stretches an answer past 25 hours.
    expect(weekScoutAnswerExpiry('2026-11-09T18:06:00.000Z', '2026-11-12', 'America/Los_Angeles'))
      .toBe('2026-11-10T19:06:00.000Z');
    expect(weekScoutAnswerExpiry('2026-11-09T18:06:00.000Z', '2026-11-09', 'Not/AZone'))
      .toBe('2026-11-09T19:06:00.000Z');
  });

  it('assigns dayparts and coverage in the beach timezone', async () => {
    const deps = dependencies();
    const losAngelesBeach = {
      ...beach(BEACH_A, 'Ocean Beach'),
      timezone: 'America/Los_Angeles',
    } as Beach;
    deps.fetchBeaches = jest.fn(async () => [losAngelesBeach]);
    deps.fetchForecasts = jest.fn(async () => new Map([[
      BEACH_A,
      [forecast(BEACH_A, '2026-07-31T18:00:00.000Z')],
    ]]));

    const response = await generateWeekScoutForecastForDays('user-week-scout', {
      candidateBeachIds: [BEACH_A],
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 1,
    }, deps);

    expect(response.days[0].windows).toHaveLength(1);
    expect(response.days[0].windows[0].bucket).toBe('midday');
    expect(response.coverage?.days[0].buckets).toEqual([
      expect.objectContaining({ bucket: 'morning', evaluated: 0, missing: 1, noWindow: 0 }),
      expect.objectContaining({ bucket: 'midday', evaluated: 1, missing: 0, noWindow: 0 }),
      expect.objectContaining({ bucket: 'evening', evaluated: 0, missing: 1, noWindow: 0 }),
    ]);
    expect(response.sessionDecision.selection?.timezone).toBe('America/Los_Angeles');
  });

  it('scores only 252 returned slots out of 420 drafts for 20 beaches over seven days', async () => {
    const candidates = Array.from({ length: 20 }, (_, index) => beach(
      `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, `Beach ${index}`,
    ));
    const deps = dependencies();
    deps.fetchBeaches = jest.fn(async () => candidates);
    const rows = candidates.map((candidate) => [candidate.id, Array.from({ length: 7 }, (_, day) =>
      [16, 20, 24].map((hour) => forecast(candidate.id,
        new Date(Date.UTC(2026, 6, 31 + day, hour)).toISOString())),
    ).flat()] as const);
    deps.fetchForecasts = jest.fn(async () => new Map(rows));
    deps.fetchMatchEvidence = jest.fn(async (_user, _ids, forecasts) => new Map(
      forecasts.map((row) => [`${row.beach_id}:${row.forecast_at}`, row.beach_id === candidates[0].id ? {
        state: 'ready' as const, score: 1, label: 'MEH', confidence: 'high' as const,
        bonusApplied: 0, reason: 'Mismatch', reasons: ['Mismatch'], sessionCount: 25, similarSessionCount: 5,
      } : null]),
    ));
    const response = await generateWeekScoutForecast('user-week-scout', {
      candidateBeachIds: candidates.map((candidate) => candidate.id),
      localTimezone: 'Pacific/Honolulu', startLocalDate: '2026-07-31', dayCount: 7,
    }, deps);
    const returned = response.days.flatMap((day) => day.windows);
    expect(rows.flatMap(([, forecasts]) => forecasts)).toHaveLength(420);
    expect(returned).toHaveLength(252); // 20 day-bests + 8 midday + 8 evening per day.
    expect(deps.fetchMatchEvidence).toHaveBeenCalledTimes(1);
    const scored = (deps.fetchMatchEvidence as jest.Mock).mock.calls[0][2] as EnhancedForecastEntity[];
    expect(scored).toHaveLength(252);
    expect(new Set(scored.map((row) => `${row.beach_id}:${row.forecast_at}`))).toEqual(
      new Set(returned.map((window) => `${window.beachId}:${window.start}`)),
    );
    expect((deps.rankWindows as jest.Mock).mock.invocationCallOrder.every((order) =>
      order < (deps.fetchMatchEvidence as jest.Mock).mock.invocationCallOrder[0])).toBe(true);
    expect(returned[0].rankedSpots[0]).toMatchObject({ beachId: candidates[0].id, verdict: 'maybe' });
    for (const day of response.days) {
      expect(day.bestWindowId).not.toBeNull();
      expect(day.windows.find((window) => window.id === day.bestWindowId)?.verdict).not.toBe('skip');
    }
  });

  it('caps previews at eight per bucket without compacting away beach day bests', async () => {
    const candidates = Array.from({ length: 10 }, (_, index) => beach(
      `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      `Beach ${index + 1}`,
    ));
    const deps = dependencies();
    deps.fetchBeaches = jest.fn(async () => candidates);
    deps.fetchForecasts = jest.fn(async () => new Map(
      candidates.map((candidate) => [
        candidate.id,
        [
          forecast(candidate.id, '2026-07-31T16:00:00.000Z'),
          forecast(candidate.id, '2026-07-31T20:00:00.000Z'),
          forecast(candidate.id, '2026-08-01T00:00:00.000Z'),
        ],
      ]),
    ));

    const response = await generateWeekScoutForecast(
      'user-week-scout',
      {
        candidateBeachIds: candidates.map((candidate) => candidate.id),
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 7,
      },
      deps,
    );

    expect(mockEvaluateMajorEventHoldCandidates).toHaveBeenCalledWith(
      expect.objectContaining({
        candidates: expect.any(Array),
      }),
      { resolveWaterQualityHolds: expect.any(Function) },
    );
    const evaluatedCandidates = mockEvaluateMajorEventHoldCandidates.mock.calls.at(-1)?.[0]
      .candidates as unknown[];
    expect(deps.fetchBeaches).toHaveBeenCalledWith(
      candidates.map((candidate) => candidate.id),
    );
    expect(evaluatedCandidates).toHaveLength(30);
    expect(response.days[0].windows.filter(({ bucket }) => bucket === 'morning')).toHaveLength(10);
    expect(response.days[0].windows.filter(({ bucket }) => bucket === 'midday')).toHaveLength(8);
    expect(response.days[0].windows.filter(({ bucket }) => bucket === 'evening')).toHaveLength(8);
    expect(response.days[0].windows).toHaveLength(26);
    expect(response.days[0].windows.every((window) => (
      window.rankedSpots.length <= 8
    ))).toBe(true);
    expect(response.days[0].windows.some((window) => (
      window.id === response.days[0].bestWindowId
    ))).toBe(true);
  });

  it('keeps a ninth beach day best when compacting a single bucket', async () => {
    const candidates = Array.from({ length: 9 }, (_, index) => beach(
      `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      `Beach ${index + 1}`,
    ));
    const deps = dependencies();
    deps.fetchBeaches = jest.fn(async () => candidates);
    deps.fetchForecasts = jest.fn(async () => new Map(
      candidates.map((candidate) => [
        candidate.id,
        [forecast(candidate.id, '2026-07-31T16:00:00.000Z')],
      ]),
    ));

    const response = await generateWeekScoutForecast('user-week-scout', {
      candidateBeachIds: candidates.map(({ id }) => id),
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 7,
    }, deps);

    expect(response.days[0].windows).toHaveLength(9);
    expect(response.days[0].windows.every(({ isBeachDayBest }) => isBeachDayBest)).toBe(true);
    expect(response.days[0].windows.some(({ beachId }) => (
      beachId === candidates[8].id
    ))).toBe(true);
  });

  it('generates the same candidate fingerprint regardless of input order', async () => {
    const first = await generateWeekScoutForecast(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A, BEACH_B],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 7,
      },
      dependencies(),
    );
    const second = await generateWeekScoutForecast(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_B, BEACH_A],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 7,
      },
      dependencies(),
    );

    expect(first.candidateFingerprint).toBe(second.candidateFingerprint);
  });

  it('counts beach-local evaluated rows separately from missing rows and selector rejections', async () => {
    const deps = dependencies();
    const ids = Array.from({ length: 10 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`);
    const evaluatedIds = ids.slice(0, 9);
    deps.fetchBeaches = jest.fn(async () => ids.map((id) => beach(id, id)));
    deps.fetchForecasts = jest.fn(async () => new Map(evaluatedIds.map((id) => [
      id,
      [forecast(id, '2026-07-31T16:00:00.000Z')],
    ])));
    const defaultSelect = deps.selectBestWindows;
    deps.selectBestWindows = jest.fn((options: WindowSelectorOptions) => (
      options.forecasts[0].beach_id === ids[8] ? [] : defaultSelect(options)
    )) as unknown as WeekScoutServiceDependencies['selectBestWindows'];

    const response = await generateWeekScoutForecast('user-week-scout', {
      candidateBeachIds: ids,
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 7,
    }, deps);

    expect(response.coverage?.days[0]).toEqual(expect.objectContaining({
      eligible: 10,
      evaluated: 9,
      missing: 1,
      excluded: null,
    }));
    expect(response.coverage?.days[0].buckets).toEqual([
      expect.objectContaining({ bucket: 'morning', eligible: 10, evaluated: 9, missing: 1, noWindow: 1 }),
      expect.objectContaining({ bucket: 'midday', eligible: 10, evaluated: 0, missing: 10, noWindow: 0 }),
      expect.objectContaining({ bucket: 'evening', eligible: 10, evaluated: 0, missing: 10, noWindow: 0 }),
    ]);
    expect(response.days[0].windows.length).toBeLessThanOrEqual(8);
  });

  it('retains the requested eligible denominator when beach hydration omits an ID', async () => {
    const ids = Array.from({ length: 10 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`);
    const hydratedIds = ids.slice(0, 9);
    const deps = dependencies();
    deps.fetchBeaches = jest.fn(async () => hydratedIds.map((id) => beach(id, id)));
    deps.fetchForecasts = jest.fn(async () => new Map(hydratedIds.map((id) => [
      id, [forecast(id, '2026-07-31T16:00:00.000Z')],
    ])));

    const response = await generateWeekScoutForecast('user-week-scout', {
      candidateBeachIds: ids,
      localTimezone: 'Pacific/Honolulu', startLocalDate: '2026-07-31', dayCount: 7,
    }, deps);

    expect(response.coverage?.days[0]).toEqual(expect.objectContaining({
      eligible: 10, evaluated: 9, missing: 1,
    }));
  });

  it('marks a high-scoring window unrideable when its size exceeds the surfer skill band', async () => {
    const deps = dependencies();
    const largeForecast = {
      ...forecast(BEACH_A, '2026-07-31T16:00:00.000Z'),
      wave_height: '20',
    };
    deps.fetchBeaches = jest.fn(async () => [beach(BEACH_A, 'Ala Moana')]);
    deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, [largeForecast]]]));
    deps.scoreBeach = jest.fn(() => ({
      total: 90,
      matchQuality: 'perfect',
      subscores: {
        waveHeightFit: 25,
        periodEnergyScore: 20,
        windAlignment: 20,
        tideFit: 15,
        affinityBonus: 0,
        personalizationBonus: 0,
        distancePenalty: 0,
      },
      reasons: ['Powerful swell'],
      warnings: [],
    }));

    const response = await generateWeekScoutForecast(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 7,
      },
      deps,
    );

    expect(response.sessionDecision).toMatchObject({
      verdict: 'no',
      reasonCode: 'wave_height_exceeds_skill',
      selection: null,
    });
    expect(response.days[0].windows[0]).toMatchObject({
      verdict: 'skip',
      rideable: false,
      safe: true,
      forecast: {
        waveHeight: '20',
      },
    });
    expect(response.days[0].bestWindowId).toBeNull();
    expect(response.days[0].bestDayWindow).toBeNull();
    expect(response.days[0].exclusionReasons).toEqual(['no_rideable_windows']);
  });

  it('never lifts an unsafe window on personal history', async () => {
    const deps = dependencies();
    deps.scoreWindowCondition = jest.fn(() => 60);
    deps.scoreBeach = jest.fn(() => ({
      total: 82,
      matchQuality: 'excellent',
      subscores: {
        waveHeightFit: 22, periodEnergyScore: 18, windAlignment: 19, tideFit: 14,
        affinityBonus: 0, personalizationBonus: 0, distancePenalty: 0,
      },
      reasons: ['Strong conditions'],
      warnings: ['Unsafe hazard at this beach'],
    }));
    deps.fetchMatchEvidence = jest.fn(async (_user, _ids, forecasts: EnhancedForecastEntity[]) => new Map(
      forecasts.map((row) => [`${row.beach_id}:${row.forecast_at}`, {
        state: 'ready', score: 9, label: 'GOOD', confidence: 'high',
        bonusApplied: 0, reason: 'History', reasons: ['History'],
        sessionCount: 40, similarSessionCount: 12,
      } as SurfDiscoveryRecommendation['similarity']]),
    ));

    const response = await generateWeekScoutForecast('user-week-scout', {
      candidateBeachIds: [BEACH_A], localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31', dayCount: 7,
    }, deps);

    const windows = response.days.flatMap((day) => day.windows);
    expect(windows.length).toBeGreaterThan(0);
    expect(windows.every((window) => window.verdict !== 'worth_it')).toBe(true);
    expect(response.sessionDecision?.verdict).not.toBe('go');
  });

  describe('personal call', () => {
    const strongHistory = (label: 'GOOD' | 'MEH'): NonNullable<SurfDiscoveryRecommendation['similarity']> => ({
      state: 'ready', score: label === 'GOOD' ? 9 : 1, label, confidence: 'high',
      bonusApplied: 0, reason: 'History', reasons: ['History'], sessionCount: 40, similarSessionCount: 12,
    });

    function personalDependencies(score: number, history: 'GOOD' | 'MEH' | null): WeekScoutServiceDependencies {
      const deps = dependencies();
      deps.scoreWindowCondition = jest.fn(() => score);
      deps.fetchMatchEvidence = jest.fn(async (_user, _ids, forecasts: EnhancedForecastEntity[]) => new Map(
        forecasts.map((row) => [`${row.beach_id}:${row.forecast_at}`, history ? strongHistory(history) : null]),
      ));
      return deps;
    }

    const request: WeekScoutRequest = {
      candidateBeachIds: [BEACH_A, BEACH_B], localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31', dayCount: 7,
    };

    it('reads FAIR for a window whose general score is GOOD once personal history makes it a maybe', async () => {
      const response = await generateWeekScoutForecast('user-week-scout', request, personalDependencies(72, 'MEH'));
      const windows = response.days.flatMap((day) => day.windows);
      const spots = windows.flatMap((window) => window.rankedSpots);

      expect(scoreLabel(72)).toBe('GOOD');
      expect(windows.length).toBeGreaterThan(0);
      expect(spots.length).toBeGreaterThan(0);
      for (const holder of [...windows, ...spots]) {
        expect(holder).toMatchObject({
          conditionScore: 72, verdict: 'maybe', personalVerdict: 'maybe', personalLabel: 'FAIR',
        });
      }
      expect(weekScoutPersonalCallViolations(response)).toEqual([]);
      expect(response.days[0].bestDayWindow).toMatchObject({ personalVerdict: 'maybe', personalLabel: 'FAIR' });
    });

    it('keeps GOOD when nothing moves the call', async () => {
      const response = await generateWeekScoutForecast('user-week-scout', request, personalDependencies(78, null));
      const windows = response.days.flatMap((day) => day.windows);

      expect(windows.every((window) => window.verdict === 'worth_it'
        && window.personalVerdict === 'go' && window.personalLabel === 'GOOD')).toBe(true);
      expect(weekScoutPersonalCallViolations(response)).toEqual([]);
    });

    it('holds a maybe inside its band, so a 48 stays RIDEABLE and never reads GOOD', async () => {
      const response = await generateWeekScoutForecast('user-week-scout', request, personalDependencies(48, null));
      const windows = response.days.flatMap((day) => day.windows);

      expect(windows.length).toBeGreaterThan(0);
      expect(windows.every((window) => window.personalVerdict === 'maybe'
        && window.personalLabel === 'RIDEABLE')).toBe(true);
    });

    it('labels a window GOOD when history lifts a general 60 a tier', async () => {
      const response = await generateWeekScoutForecast('user-week-scout', request, personalDependencies(60, 'GOOD'));
      const windows = response.days.flatMap((day) => day.windows);

      expect(windows.length).toBeGreaterThan(0);
      expect(windows.every((window) => window.verdict === 'worth_it'
        && window.personalVerdict === 'go' && window.personalLabel === 'GOOD')).toBe(true);
    });

    it('reads MEH for a quality skip', async () => {
      const response = await generateWeekScoutForecast('user-week-scout', request, personalDependencies(30, null));
      const windows = response.days.flatMap((day) => day.windows);

      expect(windows.length).toBeGreaterThan(0);
      expect(windows.every((window) => window.verdict === 'skip'
        && window.personalVerdict === 'no' && window.personalLabel === 'MEH')).toBe(true);
    });

    it('adds no personal call without a signed-in user and changes nothing else', async () => {
      const signedIn = await generateWeekScoutForecast('user-week-scout', request, personalDependencies(72, 'MEH'));
      const anonymous = await generateWeekScoutForecast('', request, personalDependencies(72, 'MEH'));
      const withoutPersonal = (value: unknown): unknown => JSON.parse(JSON.stringify(value), (key, entry) =>
        key === 'personalVerdict' || key === 'personalLabel' ? undefined : entry);

      expect(JSON.stringify(anonymous)).not.toMatch(/personalVerdict|personalLabel/);
      expect(withoutPersonal(anonymous)).toEqual(withoutPersonal(signedIn));
    });

    it('leaves held windows without a call, as without a verdict', async () => {
      mockEvaluateMajorEventHoldCandidates.mockImplementationOnce(
        async ({ candidates }: { candidates: Array<{ candidateId: string }> }) =>
          candidates.map(({ candidateId }) => ({
            candidateId,
            evaluation: {
              outcome: 'explicit_none', reasonCode: 'major_event_hold', holdIds: ['hold-1'],
              expiresAt: '2026-08-02T00:00:00.000Z', holdEpoch: 'held-epoch',
            },
            recommendationAvailability: {
              state: 'none', reasonCode: 'major_event_hold',
              expiresAt: '2026-08-02T00:00:00.000Z', holdEpoch: 'held-epoch',
            },
          })),
      );

      const response = await generateWeekScoutForecast('user-week-scout', request, personalDependencies(72, 'MEH'));
      const windows = response.days.flatMap((day) => day.windows);

      expect(windows.length).toBeGreaterThan(0);
      expect(windows.every((window) => window.verdict === null && !('personalVerdict' in window))).toBe(true);
      expect(weekScoutPersonalCallViolations(response)).toEqual([]);
    });

    it('computes the call in the verdict pass, without another match read or scoring pass', async () => {
      const deps = personalDependencies(72, 'MEH');

      await generateWeekScoutForecast('user-week-scout', request, deps);

      expect(deps.fetchMatchEvidence).toHaveBeenCalledTimes(1);
      const evaluations = (deps.scoreWindowCondition as jest.Mock).mock.calls.length;
      const withoutPersonal = personalDependencies(72, 'MEH');
      await generateWeekScoutForecast('', request, withoutPersonal);
      expect((withoutPersonal.scoreWindowCondition as jest.Mock).mock.calls.length).toBe(evaluations);
    });
  });

  it('explains when every generated window is unsafe', async () => {
    const deps = dependencies();
    deps.scoreBeach = jest.fn(() => ({
      total: 82,
      matchQuality: 'excellent',
      subscores: {
        waveHeightFit: 22,
        periodEnergyScore: 18,
        windAlignment: 19,
        tideFit: 14,
        affinityBonus: 0,
        personalizationBonus: 0,
        distancePenalty: 0,
      },
      reasons: ['Strong conditions'],
      warnings: ['Unsafe hazard at this beach'],
    }));

    const response = await generateWeekScoutForecast(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 7,
      },
      deps,
    );

    expect(response.days[0].bestWindowId).toBeNull();
    expect(response.days[0].bestDayWindow).toBeNull();
    expect(response.days[0].exclusionReasons).toEqual(['no_safe_windows']);
  });

  it('moves a safe window at most one tier on personal history, end to end', async () => {
    const deps = dependencies();
    deps.scoreWindowCondition = jest.fn(() => 30);
    deps.fetchSkill = jest.fn(async (): Promise<SkillLevel | null> => 'advanced');
    deps.fetchMatchEvidence = jest.fn(async (_user, _ids, forecasts: EnhancedForecastEntity[]) => new Map(
      forecasts.map((row) => [`${row.beach_id}:${row.forecast_at}`, {
        state: 'ready', score: 9, label: 'GOOD', confidence: 'high',
        bonusApplied: 0, reason: 'History', reasons: ['History'],
        sessionCount: 40, similarSessionCount: 12,
      } as SurfDiscoveryRecommendation['similarity']]),
    ));

    const response = await generateWeekScoutForecast('user-week-scout', {
      candidateBeachIds: [BEACH_A], localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31', dayCount: 7,
    }, deps);

    // Physical Skip + strong history is one tier up (Maybe), never go.
    const verdicts = response.days.flatMap((day) => day.windows.map((window) => window.verdict));
    expect(verdicts).not.toContain('worth_it');
    expect(response.sessionDecision?.verdict).not.toBe('go');
  });

  it('keeps main no-selection result when every window is a quality skip', async () => {
    const deps = dependencies();
    deps.scoreWindowCondition = jest.fn(() => 30);

    const response = await generateWeekScoutForecast('user-week-scout', {
      candidateBeachIds: [BEACH_A], localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31', dayCount: 7,
    }, deps);

    expect(response.sessionDecision).toMatchObject({ verdict: 'no', reasonCode: 'no_candidates', selection: null });
  });

  it('explains when safe rideable windows all have skip verdicts', async () => {
    const deps = dependencies();
    deps.scoreWindowCondition = jest.fn(() => 30);

    const response = await generateWeekScoutForecast(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 7,
      },
      deps,
    );

    expect(response.days[0].windows[0]).toMatchObject({
      safe: true,
      rideable: true,
      verdict: 'skip',
    });
    expect(response.days[0].bestWindowId).toBeNull();
    expect(response.days[0].bestDayWindow).toBeNull();
    expect(response.days[0].exclusionReasons).toEqual([
      'no_recommendable_windows',
    ]);
  });

  it('evaluates exact generated windows with the verified profile skill', async () => {
    const response = await generateWeekScoutForecast(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A, BEACH_B],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 7,
      },
      dependencies(),
    );
    const firstWindow = response.days[0].windows[0];

    expect(mockEvaluateMajorEventHoldCandidates).toHaveBeenCalledWith({
      candidates: expect.arrayContaining([
        {
          candidateId: firstWindow.id,
          beachId: firstWindow.beachId,
          startsAt: firstWindow.start,
          endsAt: firstWindow.end,
        },
      ]),
      profileExperience: 'intermediate',
      applyWaterQualityHolds: true,
    }, { resolveWaterQualityHolds: expect.any(Function) });
    expect(mockEvaluateMajorEventHoldCandidates.mock.calls[0][0].candidates).toHaveLength(6);
    expect(response.recommendationAvailability).toEqual({
      state: 'available',
      holdEpoch: 'week-scout-test-epoch',
    });
  });

  it('removes a water-quality-held beach from Week Scout recommendations', async () => {
    mockEvaluateMajorEventHoldCandidates.mockImplementationOnce(
      async ({ candidates }: { candidates: Array<{ candidateId: string; beachId: string }> }) =>
        candidates.map(({ candidateId, beachId }) => {
          const held = beachId === BEACH_A;
          return {
            candidateId,
            evaluation: held
              ? {
                  outcome: 'explicit_none' as const,
                  reasonCode: 'water_quality_hold' as const,
                  holdIds: [`water-quality:${beachId}`],
                  holdEpoch: 'week-scout-water-quality-epoch',
                }
              : {
                  outcome: 'allow' as const,
                  holdIds: [],
                  holdEpoch: 'week-scout-water-quality-epoch',
                },
            recommendationAvailability: held
              ? {
                  state: 'none' as const,
                  reasonCode: 'water_quality_hold' as const,
                  holdEpoch: 'week-scout-water-quality-epoch',
                }
              : {
                  state: 'available' as const,
                  holdEpoch: 'week-scout-water-quality-epoch',
                },
          };
        }),
    );

    const response = await generateWeekScoutForecastForDays(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A, BEACH_B],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 2,
      },
      dependencies(),
    );

    const heldWindows = response.days.flatMap((day) =>
      day.windows.filter((window) => window.beachId === BEACH_A),
    );
    const allowedWindows = response.days.flatMap((day) =>
      day.windows.filter((window) => window.beachId === BEACH_B),
    );
    expect(heldWindows).toEqual([
      expect.objectContaining({
        isBeachDayBest: true,
        rankingScore: null,
        verdict: null,
      }),
    ]);
    expect(allowedWindows).toHaveLength(3);
    expect(allowedWindows.every((window) => window.rankingScore !== null)).toBe(true);
    expect(response.recommendationAvailability).toMatchObject({
      state: 'available',
    });
  });

  it('returns explicit none recommendation semantics while preserving physical day data when held', async () => {
    mockEvaluateMajorEventHoldCandidates.mockImplementationOnce(
      async ({ candidates }: { candidates: Array<{ candidateId: string }> }) =>
        candidates.map(({ candidateId }) => ({
          candidateId,
          evaluation: {
            outcome: 'explicit_none',
            reasonCode: 'major_event_hold',
            holdIds: ['hold-1'],
            expiresAt: '2026-08-02T00:00:00.000Z',
            holdEpoch: 'held-epoch',
          },
          recommendationAvailability: {
            state: 'none',
            reasonCode: 'major_event_hold',
            expiresAt: '2026-08-02T00:00:00.000Z',
            holdEpoch: 'held-epoch',
          },
        })),
    );

    const response = await generateWeekScoutForecast(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A, BEACH_B],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 7,
      },
      dependencies(),
    );
    const firstWindow = response.days[0].windows[0];

    expect(response.days[0].bestWindowId).toBeNull();
    expect(response.days[0].bestDayWindow).toBeNull();
    expect(response.days[0].exclusionReasons).toEqual([]);
    expect(firstWindow).toMatchObject({
      beachId: expect.any(String),
      start: expect.any(String),
      end: expect.any(String),
      forecast: {
        waveHeight: '3.5',
        period: '12s',
        tideHeightFt: 1.4,
      },
      conditionScore: null,
      rankingScore: null,
      verdict: null,
      takeaway: null,
      rankedSpots: [],
    });
    expect(response.recommendationAvailability).toMatchObject({
      state: 'none',
      reasonCode: 'major_event_hold',
    });
    expect(response.sessionDecision).toMatchObject({
      verdict: 'no',
      reasonCode: 'major_event_hold',
      selection: null,
    });
  });

  it('reports a week with no beaches as available, not as unreadable holds', async () => {
    mockEvaluateMajorEventHoldCandidates.mockClear();

    const response = await generateWeekScoutForecast(
      'user-week-scout',
      {
        candidateBeachIds: [],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 7,
      },
      { ...dependencies(), fetchBeaches: jest.fn(async () => []), fetchForecasts: jest.fn(async () => new Map()) },
    );

    expect(response.days.every((day) => day.windows.length === 0)).toBe(true);
    expect(mockEvaluateMajorEventHoldCandidates).not.toHaveBeenCalled();
    expect(response.recommendationAvailability).toEqual({ state: 'available', holdEpoch: 'no-candidates' });
    expect(response.sessionDecision?.reasonCode).not.toBe('hold_state_unavailable');
  });

  it('fails malformed hold decisions closed without dropping physical windows', async () => {
    mockEvaluateMajorEventHoldCandidates.mockResolvedValueOnce([]);

    const response = await generateWeekScoutForecast(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A, BEACH_B],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 7,
      },
      dependencies(),
    );

    expect(response.days[0].windows).toHaveLength(6);
    expect(response.days[0].windows[0].forecast.waveHeight).toBe('3.5');
    expect(response.days[0].windows[0].conditionScore).toBeNull();
    expect(response.days[0].bestWindowId).toBeNull();
    expect(response.days[0].bestDayWindow).toBeNull();
    expect(response.days[0].exclusionReasons).toEqual([]);
    expect(response.recommendationAvailability).toMatchObject({
      state: 'none',
      reasonCode: 'hold_state_unavailable',
    });
    expect(response.sessionDecision).toMatchObject({
      verdict: 'no',
      reasonCode: 'hold_state_unavailable',
      selection: null,
    });
  });

  it('ranks the near K-40 candidate above a modestly stronger raw Ocean Beach score', async () => {
    const rawScores = { [BEACH_A]: 82, [BEACH_B]: 89 };
    const response = await generateWeekScoutForecastForDays(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A, BEACH_B],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 1,
        userLocation: K40_LOCATION,
      },
      k40Dependencies(rawScores),
    );
    const morning = response.days[0].windows.filter(({ bucket }) => bucket === 'morning');
    const winner = response.days[0].windows.find(
      ({ id }) => id === response.days[0].bestWindowId,
    );
    const farDistance = calculateDistanceInMiles(K40_LOCATION, {
      lat: 32.749,
      lon: -117.252,
    });

    // Distance friction still orders the day's list; the day's headline is the
    // session pick so it matches the Best card (other days keep distance picks).
    expect(morning[0].beachId).toBe(BEACH_A);
    expect(winner?.id).toBe(response.sessionDecision.selection?.candidateId);
    expect(morning.find(({ beachId }) => beachId === BEACH_B)?.rankingScore).toBe(
      rawScores[BEACH_B] + calculateDistancePenalty(farDistance),
    );
  });

  it.each([
    { driveRadiusMiles: 45, penalized: false },
    { driveRadiusMiles: 15, penalized: true },
  ])('applies distance friction only past a $driveRadiusMiles-mile drive range', async ({ driveRadiusMiles, penalized }) => {
    const rawScores = { [BEACH_A]: 82, [BEACH_B]: 89 };
    const response = await generateWeekScoutForecastForDays(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A, BEACH_B],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 1,
        userLocation: K40_LOCATION,
        driveRadiusMiles,
      },
      k40Dependencies(rawScores),
    );
    const morning = response.days[0].windows.filter(({ bucket }) => bucket === 'morning');
    const farDistance = calculateDistanceInMiles(K40_LOCATION, { lat: 32.749, lon: -117.252 });

    expect(farDistance).toBeGreaterThan(15);
    expect(farDistance).toBeLessThan(45);
    expect(morning[0].beachId).toBe(penalized ? BEACH_A : BEACH_B);
    expect(morning.find(({ beachId }) => beachId === BEACH_B)?.rankingScore).toBe(
      rawScores[BEACH_B] + (penalized ? calculateDistancePenalty(farDistance - 15 + 10) : 0),
    );
  });

  it('keeps a much stronger distant winner and marks it worth the drive', async () => {
    const response = await generateWeekScoutForecastForDays(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A, BEACH_B],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 1,
        userLocation: K40_LOCATION,
      },
      k40Dependencies({ [BEACH_A]: 82, [BEACH_B]: 98 }),
    );
    const winner = response.days[0].windows.find(
      ({ id }) => id === response.days[0].bestWindowId,
    );

    expect(winner?.beachId).toBe(BEACH_B);
    expect(winner?.rankedSpots.find(({ beachId }) => beachId === BEACH_B)?.reason).toBe(
      WORTH_THE_DRIVE_REASON,
    );
  });

  it('preserves ranking scores exactly when request coordinates are unavailable', async () => {
    const rawScores = { [BEACH_A]: 82, [BEACH_B]: 83 };
    const response = await generateWeekScoutForecastForDays(
      'user-week-scout',
      {
        candidateBeachIds: [BEACH_A, BEACH_B],
        localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31',
        dayCount: 1,
      },
      k40Dependencies(rawScores),
    );
    const morning = response.days[0].windows.filter(({ bucket }) => bucket === 'morning');

    expect(morning.map(({ beachId, rankingScore }) => ({ beachId, rankingScore }))).toEqual([
      { beachId: BEACH_B, rankingScore: rawScores[BEACH_B] },
      { beachId: BEACH_A, rankingScore: rawScores[BEACH_A] },
    ]);
  });

  describe('skill and board selection under skill-aware go checks', () => {
    const USER = 'go-check-user';
    const savedEnabled = process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
    const savedAllowlist = process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;

    function setFlag(on: boolean): void {
      if (on) {
        process.env.SKILL_AWARE_GO_CHECKS_ENABLED = 'true';
        process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = USER;
      } else {
        delete process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
        delete process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;
      }
    }

    afterEach(() => {
      if (savedEnabled === undefined) delete process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
      else process.env.SKILL_AWARE_GO_CHECKS_ENABLED = savedEnabled;
      if (savedAllowlist === undefined) delete process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;
      else process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = savedAllowlist;
    });

    async function scoredBoardClasses(on: boolean): Promise<unknown> {
      setFlag(on);
      const deps = dependencies();
      const row = forecast(BEACH_A, '2026-07-31T20:00:00.000Z');
      deps.fetchBeaches = jest.fn(async () => [beach(BEACH_A, 'Ala Moana')]);
      deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, [row]]]));
      deps.fetchBoardClasses = jest.fn(async () => ['shortboard' as const, 'longboard' as const]);
      deps.scoreWindowCondition = jest.fn(() => 64);
      await generateWeekScoutRankingForDays(USER, {
        candidateBeachIds: [BEACH_A], localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31', dayCount: 1,
      }, deps);
      // precondition: the scorer ran for the row
      expect(deps.scoreWindowCondition).toHaveBeenCalled();
      return (deps.scoreWindowCondition as jest.Mock).mock.calls[0][3];
    }

    it.each([false, true])('ranks and rates the same beginner row without skill or boards (flag %s)', async (flag) => {
      setFlag(flag);
      const deps = dependencies();
      const live = weekScoutDependenciesAt(deps.now);
      const spot = { ...beach(BEACH_A, 'Ala Moana'), skill_level: 'beginner' };
      const rows = [
        { ...forecast(BEACH_A, '2026-07-31T16:00:00.000Z'), wave_height: '4' },
        { ...forecast(BEACH_A, '2026-07-31T19:00:00.000Z'), wave_height: '2' },
      ];
      deps.fetchBeaches = async () => [spot];
      deps.fetchForecasts = async () => new Map([[BEACH_A, rows]]);
      deps.fetchSkill = async () => null;
      deps.fetchBoardClasses = async () => [];
      const selector = jest.fn((options: WindowSelectorOptions) => live.selectBestWindows(options));
      deps.selectBestWindows = selector as unknown as WeekScoutServiceDependencies['selectBestWindows'];
      deps.scoreWindowCondition = live.scoreWindowCondition;
      deps.scoreWindowConditionDetails = live.scoreWindowConditionDetails;
      const response = await generateWeekScoutForecastForDays(USER, {
        candidateBeachIds: [BEACH_A], localTimezone: 'Pacific/Honolulu',
        startLocalDate: '2026-07-31', dayCount: 1,
      }, deps);
      expect(selector).toHaveBeenCalledWith(expect.objectContaining({ userSkillLevel: 'beginner', boardClasses: [] }));
      const morning = response.days[0].windows.find(({ bucket }) => bucket === 'morning');
      expect(morning).toMatchObject({
        forecast: { waveHeight: '2' },
        conditionScore: scoreWindowForSelection(rows[1], spot, null, 'beginner', []),
      });
    });

    it('keeps the read order with the flag off', async () => {
      await expect(scoredBoardClasses(false)).resolves.toEqual(['shortboard', 'longboard']);
    });

    it('gives the scorer the fixed class order with the flag on', async () => {
      await expect(scoredBoardClasses(true)).resolves.toEqual(['longboard', 'shortboard']);
    });
  });

  describe('skill-aware go checks', () => {
    const USER = 'go-check-user';
    const savedEnabled = process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
    const savedAllowlist = process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;
    const learnerBeach: Beach = { ...beach(BEACH_A, 'Ala Moana'), skill_level: 'beginner' };
    // Clean 2.5 ft at 9 s with a light offshore: medium-mixed.
    const row = {
      ...forecast(BEACH_A, '2026-07-31T16:00:00.000Z'),
      wave_height: '2.5',
      wave_period: '9s',
      wind_speed: '3',
      wind_direction: 'E',
      wind_direction_deg: 90,
    } as EnhancedForecastEntity;
    const request: WeekScoutRequest = {
      candidateBeachIds: [BEACH_A],
      localTimezone: 'Pacific/Honolulu',
      startLocalDate: '2026-07-31',
      dayCount: 7,
    };
    let deps: WeekScoutServiceDependencies;

    function setFlag(on: boolean): void {
      if (on) {
        process.env.SKILL_AWARE_GO_CHECKS_ENABLED = 'true';
        process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = USER;
      } else {
        delete process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
        delete process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;
      }
    }

    beforeEach(() => {
      deps = dependencies();
      deps.fetchBeaches = jest.fn(async () => [learnerBeach]);
      deps.fetchForecasts = jest.fn(async () => new Map([[BEACH_A, [row]]]));
      deps.fetchSkill = jest.fn(async (): Promise<SkillLevel | null> => null);
      deps.fetchBoardClasses = jest.fn(async () => ['longboard' as const]);
      deps.scoreWindowCondition = jest.fn(() => 72);
      deps.scoreWindowConditionDetails = jest.fn(() => ({ score: 72, boardClass: 'longboard' as const }));
    });

    afterEach(() => {
      if (savedEnabled === undefined) delete process.env.SKILL_AWARE_GO_CHECKS_ENABLED;
      else process.env.SKILL_AWARE_GO_CHECKS_ENABLED = savedEnabled;
      if (savedAllowlist === undefined) delete process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST;
      else process.env.SKILL_AWARE_GO_CHECKS_USER_ALLOWLIST = savedAllowlist;
    });

    function rankedRecommendations(fromCall = 0): SurfDiscoveryRecommendation[] {
      return (deps.rankWindows as jest.Mock).mock.calls
        .slice(fromCall)
        .flatMap(([recommendations]: [SurfDiscoveryRecommendation[]]) => recommendations);
    }

    async function runBoth() {
      setFlag(false);
      const off = await generateWeekScoutForecast(USER, request, deps);
      const offRecommendations = rankedRecommendations();
      const onFromCall = (deps.rankWindows as jest.Mock).mock.calls.length;
      setFlag(true);
      const on = await generateWeekScoutForecast(USER, request, deps);
      return {
        off,
        on,
        offWindow: off.days[0].windows[0],
        onWindow: on.days[0].windows[0],
        offRecommendations,
        onRecommendations: rankedRecommendations(onFromCall),
      };
    }

    function labelsOf(response: CanonicalWeekScoutResponse): unknown[] {
      return response.days.flatMap((day) => day.windows.map((window) => [
        window.beachId,
        day.localDate,
        window.bucket,
        window.verdict,
        window.personalVerdict,
        window.conditionScore,
      ]));
    }

    it("labels a clean 2.5 ft medium-mixed window that scores GOOD Worth it, allowlisted or not", async () => {
      const { off, on, offWindow, onWindow, offRecommendations, onRecommendations } = await runBoth();

      // precondition: both runs resolved the character (the label catch returns no character)
      for (const [window, recommendations] of [
        [offWindow, offRecommendations],
        [onWindow, onRecommendations],
      ] as const) {
        expect(recommendations.find((candidate) => candidate.recommendationId === window.id)?.character?.category)
          .toBe('medium-mixed');
      }
      expect(offWindow).toMatchObject({ verdict: 'worth_it', personalVerdict: 'go' });
      expect(onWindow).toMatchObject({ verdict: 'worth_it', personalVerdict: 'go' });
      expect(onWindow.id).not.toBe(offWindow.id);
      expect(on.scorerVersion).toMatch(/\+skill-aware-go-v1$/);
      expect(off.scorerVersion).not.toMatch(/skill-aware/);
    });

    it('keeps labels for an intermediate with no boards', async () => {
      deps.fetchSkill = jest.fn(async (): Promise<SkillLevel | null> => 'intermediate');
      deps.fetchBoardClasses = jest.fn(async () => []);
      deps.scoreWindowConditionDetails = jest.fn(() => ({ score: 72, boardClass: null }));
      const { off, on } = await runBoth();

      expect(labelsOf(off).length).toBeGreaterThan(0);
      expect(labelsOf(on)).toEqual(labelsOf(off));
    });

    it('passes beginner to the engine but keeps the raw skill for swells', async () => {
      setFlag(true);
      deps.fetchBoardClasses = jest.fn(async () => []);
      deps.scoreWindowConditionDetails = jest.fn(() => ({ score: 72, boardClass: null }));
      deps.loadSwellSnapshots = jest.fn(async () => []);
      await generateWeekScoutForecast(USER, { ...request, includeSwells: true }, deps);

      expect(buildWeekScoutSwells).toHaveBeenCalledWith(expect.objectContaining({ userSkillLevel: null }));
      const skills = (getCanonicalPersonalCall as jest.Mock).mock.calls.map(([, skill]) => skill);
      expect(skills.length).toBeGreaterThan(0);
      expect(new Set(skills)).toEqual(new Set(['beginner']));
    });

    it('rates a no-skill user as beginner in the hold check (:1183) and the session decision (:1629) only when allowlisted', async () => {
      const holdSkills = (): unknown[] => mockEvaluateMajorEventHoldCandidates.mock.calls
        .map(([args]: [{ profileExperience: unknown }]) => args.profileExperience);

      setFlag(false);
      mockEvaluateMajorEventHoldCandidates.mockClear();
      const off = await generateWeekScoutForecast(USER, request, deps);
      // precondition: the hold check ran
      expect(holdSkills().length).toBeGreaterThan(0);
      expect(new Set(holdSkills())).toEqual(new Set([null]));
      expect(off.sessionDecision.skillEligibility.skill).toBe('unknown');

      setFlag(true);
      mockEvaluateMajorEventHoldCandidates.mockClear();
      const on = await generateWeekScoutForecast(USER, request, deps);
      expect(holdSkills().length).toBeGreaterThan(0);
      expect(new Set(holdSkills())).toEqual(new Set(['beginner']));
      expect(on.sessionDecision.skillEligibility.skill).toBe('beginner');
    });

    it('keeps an unsafe above-beginner window as a vetoed candidate only when allowlisted (:1604)', async () => {
      deps.fetchBeaches = jest.fn(async () => [{ ...learnerBeach, skill_level: 'advanced' }]);
      deps.scoreBeach = jest.fn(() => ({
        total: 82,
        matchQuality: 'excellent',
        subscores: {
          waveHeightFit: 22,
          periodEnergyScore: 18,
          windAlignment: 19,
          tideFit: 14,
          affinityBonus: 0,
          personalizationBonus: 0,
          distancePenalty: 0,
        },
        reasons: ['Strong conditions'],
        warnings: ['Unsafe hazard at this beach'],
      }));
      const { off, on, onWindow } = await runBoth();

      // precondition: the window is an unsafe skip
      expect(onWindow).toMatchObject({ safe: false, verdict: 'skip' });
      expect(off.sessionDecision.reasonCode).not.toBe('beach_skill_exceeds_user');
      expect(on.sessionDecision.reasonCode).toBe('beach_skill_exceeds_user');
    });

    it('applies the flag to Weekend Scout rankings, with the Week Scout label for the same window', async () => {
      setFlag(false);
      const off = await generateWeekScoutRankingForDays(USER, request, deps);
      expect(deps.scoreWindowConditionDetails).not.toHaveBeenCalled();
      expect(off.days[0].windows[0].verdict).toBe('worth_it');

      setFlag(true);
      const on = await generateWeekScoutRankingForDays(USER, request, deps);
      const week = await generateWeekScoutForecast(USER, request, deps);
      const onWindow = on.days[0].windows[0];
      expect(onWindow.verdict).toBe('worth_it');
      expect(onWindow.id).toBe(week.days[0].windows[0].id);
      expect(onWindow.verdict).toBe(week.days[0].windows[0].verdict);
      expect(on.scorerVersion).toMatch(/\+skill-aware-go-v1$/);
      expect(off.scorerVersion).not.toMatch(/skill-aware/);
      expect(deps.scoreWindowConditionDetails).toHaveBeenCalled();
    });
  });
});

describe('Week Scout hourly bridge', () => {
  const START = '2026-07-31';
  const HOUR = 60 * 60 * 1000;
  // 05:00 HST on day 0, every 3 h through day 10. Without sun times, light is 06:00-18:00 HST.
  const FIRST_ROW_MS = Date.parse('2026-07-31T15:00:00.000Z');
  const HEADLINE_END_MS = Date.parse('2026-08-07T10:00:00.000Z'); // 2026-08-07 00:00 HST

  function bridgeDependencies() {
    const deps = dependencies();
    const rows = new Map([BEACH_A, BEACH_B].map((beachId) => [
      beachId,
      Array.from({ length: 11 * 8 }, (_, index) => ({
        ...forecast(beachId, new Date(FIRST_ROW_MS + index * 3 * HOUR).toISOString()),
        id: `${beachId}-${index}`,
        tide_height: `${(1 + (index % 4) * 0.5).toFixed(1)} ft`,
      })),
    ]));
    deps.fetchForecasts = jest.fn(async () => rows);
    deps.fetchTideSeries = jest.fn(async () => new Map());
    return deps;
  }

  function selectedRows(deps: WeekScoutServiceDependencies): EnhancedForecastEntity[] {
    return (deps.selectBestWindows as unknown as jest.Mock).mock.calls
      .flatMap(([options]: [WindowSelectorOptions]) => options.forecasts);
  }

  async function generate(deps: WeekScoutServiceDependencies) {
    return generateWeekScoutForecastForDays('user-week-scout', {
      candidateBeachIds: [BEACH_A, BEACH_B], localTimezone: 'Pacific/Honolulu', startLocalDate: START, dayCount: 10,
    }, deps);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockEvaluateMajorEventHoldCandidates.mockImplementation(
      async ({ candidates }: { candidates: Array<{ candidateId: string }> }) =>
        candidates.map(({ candidateId }) => ({
          candidateId,
          evaluation: { outcome: 'allow', holdIds: [], holdEpoch: 'week-scout-test-epoch' },
          recommendationAvailability: { state: 'available', holdEpoch: 'week-scout-test-epoch' },
        })),
    );
  });

  afterEach(() => {
    delete process.env.HOURLY_BRIDGE_ENABLED;
    delete process.env.HOURLY_BRIDGE_SURFACES;
  });

  it('flag off with no tide band: scores the stored rows only and reads no tide series', async () => {
    const deps = bridgeDependencies();
    await generate(deps);

    expect(selectedRows(deps).some((row) => row.id.includes(':h+'))).toBe(false);
    expect(deps.fetchTideSeries).not.toHaveBeenCalled();
  });

  it.each([false, true])('shares one tide read with the ranked windows (bridge enabled: %s)', async (bridge) => {
    process.env.HOURLY_BRIDGE_ENABLED = String(bridge);
    const deps = bridgeDependencies();
    deps.fetchBeaches = jest.fn(async () => [
      { ...beach(BEACH_A, 'Ala Moana'), preferred_tide_ft_min: 1, preferred_tide_ft_max: 5 },
      { ...beach(BEACH_B, 'Diamond Head'), preferred_tide_ft_min: -2, preferred_tide_ft_max: 8 },
    ]);
    const series = [{ ts: '2026-07-31T19:00:00.000Z', heightFt: 0.2 }];
    deps.fetchTideSeries = jest.fn(async () => new Map([[BEACH_A, series]]));
    await generate(deps);

    expect(deps.fetchTideSeries).toHaveBeenCalledTimes(1);
    expect(deps.fetchTideSeries).toHaveBeenCalledWith(
      bridge ? [BEACH_A, BEACH_B] : [BEACH_A], expect.any(String), '2026-08-10T16:00:00.000Z',
    );
    expect(deps.selectBestWindows).toHaveBeenCalledWith(
      expect.objectContaining({ beach: expect.objectContaining({ id: BEACH_A }), tideSeries: series }),
    );
    expect(deps.selectBestWindows).toHaveBeenCalledWith(
      expect.objectContaining({ beach: expect.objectContaining({ id: BEACH_B }), tideSeries: undefined }),
    );
    expect(selectedRows(deps).some((row) => row.id.includes(':h+'))).toBe(bridge);
  });

  it('keeps ranking the stored rows when the tide read fails with the bridge off', async () => {
    process.env.HOURLY_BRIDGE_ENABLED = 'false';
    const deps = bridgeDependencies();
    deps.fetchBeaches = jest.fn(async () => [
      { ...beach(BEACH_A, 'Ala Moana'), preferred_tide_ft_min: 1, preferred_tide_ft_max: 5 },
    ]);
    deps.fetchTideSeries = jest.fn(async () => { throw new Error('tide read down'); });
    await generateWeekScoutForecastForDays('user-week-scout', {
      candidateBeachIds: [BEACH_A], localTimezone: 'Pacific/Honolulu', startLocalDate: START, dayCount: 1,
    }, deps);
    expectConsoleWarnings([/Hourly tide read failed/]);
    expect(deps.fetchTideSeries).toHaveBeenCalledTimes(1);
    expect(deps.fetchTideSeries).toHaveBeenCalledWith(
      [BEACH_A], expect.any(String), '2026-08-01T16:00:00.000Z',
    );
    expect(selectedRows(deps).length).toBeGreaterThan(0);
    expect(selectedRows(deps).some((row) => row.id.includes(':h+'))).toBe(false);
  });

  it('flag on: bridges daylight hours of days 0-6 only, never an early-look day', async () => {
    process.env.HOURLY_BRIDGE_ENABLED = 'true';
    const deps = bridgeDependencies();
    const response = await generate(deps);

    const bridged = selectedRows(deps).filter((row) => row.id.includes(':h+'));
    expect(bridged.length).toBeGreaterThan(0);
    for (const row of bridged) {
      const ms = Date.parse(row.forecast_at);
      expect(ms).toBeLessThan(HEADLINE_END_MS);
      const hst = getLocalHour(new Date(ms), 'Pacific/Honolulu');
      expect(hst).toBeGreaterThanOrEqual(6);
      expect(hst).toBeLessThan(18);
    }
    // Day 0, both beaches: 06, 07, 09, 10, 12, 13, 15, 16 HST.
    const dayZero = bridged.filter((row) => row.beach_id === BEACH_A && row.forecast_at < '2026-08-01T10:00:00.000Z');
    expect([...new Set(dayZero.map((row) => getLocalHour(new Date(row.forecast_at), 'Pacific/Honolulu')))])
      .toEqual([6, 7, 9, 10, 12, 13, 15, 16]);
    expect(response.days.slice(7).every((day) => day.earlyLook === true)).toBe(true);
    expect(deps.fetchTideSeries).toHaveBeenCalledWith(
      [BEACH_A, BEACH_B],
      '2026-07-31T12:00:00.000Z',
      new Date(HEADLINE_END_MS + 6 * HOUR).toISOString(),
    );
  });

  it('flag on: window ids are deterministic and distinct from flag-off ids', async () => {
    const off = await generate(bridgeDependencies());
    process.env.HOURLY_BRIDGE_ENABLED = 'true';
    const [first, second] = [await generate(bridgeDependencies()), await generate(bridgeDependencies())];
    const ids = (response: Awaited<ReturnType<typeof generate>>): string[] =>
      response.days.flatMap((day) => day.windows.map((window) => window.id));

    expect(ids(first)).toEqual(ids(second));
    expect(ids(first).length).toBeGreaterThan(0);
    expect(ids(first).filter((id) => ids(off).includes(id))).toEqual([]);
  });

  it('flag on for another surface leaves Week Scout ids unchanged', async () => {
    const off = await generate(bridgeDependencies());
    process.env.HOURLY_BRIDGE_ENABLED = 'true';
    process.env.HOURLY_BRIDGE_SURFACES = 'discover';
    const deps = bridgeDependencies();
    const other = await generate(deps);

    expect(other.days.map((day) => day.windows.map((window) => window.id)))
      .toEqual(off.days.map((day) => day.windows.map((window) => window.id)));
    expect(deps.fetchTideSeries).not.toHaveBeenCalled();
  });

  it('flag on: a failed tide read still bridges, from the row tides', async () => {
    process.env.HOURLY_BRIDGE_ENABLED = 'true';
    const deps = bridgeDependencies();
    deps.fetchTideSeries = jest.fn(async () => { throw new Error('tide read down'); });
    await generate(deps);
    expectConsoleWarnings([/Hourly tide read failed/]);

    const bridged = selectedRows(deps).filter((row) => row.id.includes(':h+'));
    expect(bridged.length).toBeGreaterThan(0);
    expect(bridged.every((row) => row.raw_forecast?.hourly_bridge?.tide_source === 'row_lerp')).toBe(true);
  });
});

describe('Week Scout takeaway from scorer reasons', () => {
  const sizeFact = { code: 'size_good', heightFt: 3.9 } as const;

  function depsWithReasons(conditionScore: number): WeekScoutServiceDependencies {
    const deps = dependencies();
    deps.scoreWindowCondition = jest.fn(() => conditionScore);
    const scoreBeach = deps.scoreBeach;
    deps.scoreBeach = jest.fn((beach, row, options) => ({
      ...scoreBeach(beach, row, options),
      reasons: [formatReasonSentence(sizeFact), 'Light trade wind'],
      reasonCodes: ['size_good' as const, null],
    }));
    return deps;
  }

  async function windows(conditionScore: number) {
    const response = await generateWeekScoutForecast(
      'user-week-scout',
      { candidateBeachIds: [BEACH_A, BEACH_B], localTimezone: 'Pacific/Honolulu', startLocalDate: '2026-07-31', dayCount: 7 },
      depsWithReasons(conditionScore),
    );
    return response.days.flatMap((day) => day.windows);
  }

  it('uses the formatted first reason as the takeaway', async () => {
    const shown = await windows(78);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((window) => window.takeaway === 'Good size at 3–4 ft.')).toBe(true);
  });

  it('shows no takeaway that contradicts a Skip window', async () => {
    const shown = await windows(25);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((window) => window.takeaway === null)).toBe(true);
  });

  it('drops a Good size takeaway when the FINAL verdict is skip/MEH, even at conditionScore 63', async () => {
    const personalCall = getCanonicalPersonalCall as jest.Mock;
    personalCall.mockReturnValue({ verdict: 'no', label: 'MEH' });
    try {
      const shown = await windows(63);
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.every((window) => window.conditionScore === 63 && window.verdict === 'skip')).toBe(true);
      expect(shown.every((window) => window.personalLabel === 'MEH')).toBe(true);
      expect(shown.map((window) => window.takeaway)).toEqual(shown.map(() => null));
    } finally {
      personalCall.mockReset();
      personalCall.mockImplementation(
        jest.requireActual('@/lib/recommendations/canonical-decision/discovery-adapter').getCanonicalPersonalCall,
      );
    }
  });

  it('keeps the Good size takeaway when the final verdict is not negative', async () => {
    const personalCall = getCanonicalPersonalCall as jest.Mock;
    personalCall.mockReturnValue({ verdict: 'maybe', label: 'FAIR' });
    try {
      const shown = await windows(63);
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.every((window) => window.takeaway === 'Good size at 3–4 ft.')).toBe(true);
    } finally {
      personalCall.mockReset();
      personalCall.mockImplementation(
        jest.requireActual('@/lib/recommendations/canonical-decision/discovery-adapter').getCanonicalPersonalCall,
      );
    }
  });

  it('reads the code, not the words: an uncoded line is never treated as a scorer sentence', async () => {
    const deps = depsWithReasons(25);
    const scoreBeach = deps.scoreBeach;
    deps.scoreBeach = jest.fn((beach, row, options) => ({ ...scoreBeach(beach, row, options), reasonCodes: undefined }));
    const response = await generateWeekScoutForecast(
      'user-week-scout',
      { candidateBeachIds: [BEACH_A, BEACH_B], localTimezone: 'Pacific/Honolulu', startLocalDate: '2026-07-31', dayCount: 7 },
      deps,
    );
    const shown = response.days.flatMap((day) => day.windows);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((window) => window.takeaway === 'Good size at 3–4 ft.')).toBe(true);
  });

  it('keeps a binding tide caution as the takeaway ahead of the wave sentence', async () => {
    const deps = depsWithReasons(78);
    const scoreBeach = deps.scoreBeach;
    deps.scoreBeach = jest.fn((beach, row, options) => ({
      ...scoreBeach(beach, row, options),
      reasons: ['Tide back in range by ~1 PM', formatReasonSentence(sizeFact)],
      reasonCodes: ['caution_tide' as const, 'size_good' as const],
    }));
    deps.calculatePersonalizationBonus = jest.fn(() => ({
      affinityBonus: 0, personalizationBonus: 0, reasons: ['Conditions at Avalanche match your experience level today'],
    }));
    const response = await generateWeekScoutForecast(
      'user-week-scout',
      { candidateBeachIds: [BEACH_A, BEACH_B], localTimezone: 'Pacific/Honolulu', startLocalDate: '2026-07-31', dayCount: 7 },
      deps,
    );
    const shown = response.days.flatMap((day) => day.windows);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((window) => window.takeaway === 'Tide back in range by ~1 PM')).toBe(true);
  });

  it('prefers the wave sentence over a personalization line, so the takeaway never names the surfer level', async () => {
    const deps = depsWithReasons(78);
    deps.calculatePersonalizationBonus = jest.fn(() => ({
      affinityBonus: 0, personalizationBonus: 0, reasons: ['Conditions at Avalanche match your experience level today'],
    }));
    const response = await generateWeekScoutForecast(
      'user-week-scout',
      { candidateBeachIds: [BEACH_A, BEACH_B], localTimezone: 'Pacific/Honolulu', startLocalDate: '2026-07-31', dayCount: 7 },
      deps,
    );
    const shown = response.days.flatMap((day) => day.windows);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((window) => window.takeaway === 'Good size at 3–4 ft.')).toBe(true);
  });
});

describe('Week Scout safe flag with the new warning words', () => {
  // isSafe reads warnings by text. The old list also held "above your usual range",
  // which no warning ever carried; these cases pin the same safe result.
  async function safeWith(warnings: string[]): Promise<boolean[]> {
    const deps = dependencies();
    const scoreBeach = deps.scoreBeach;
    deps.scoreBeach = jest.fn((beach, row, options) => ({ ...scoreBeach(beach, row, options), warnings }));
    const response = await generateWeekScoutForecast(
      'user-week-scout',
      { candidateBeachIds: [BEACH_A, BEACH_B], localTimezone: 'Pacific/Honolulu', startLocalDate: '2026-07-31', dayCount: 7 },
      deps,
    );
    return response.days.flatMap((day) => day.windows).map((window) => window.safe as boolean);
  }

  it.each([
    ['row 9', 'Heads up: bigger surf today at 4–5 ft.'],
    ['row 8', 'Heads up: much bigger surf today at 6–7 ft.'],
    ['row 7 (was "Dangerous: …", which the \\bdanger\\b test never matched)', 'Heads up: a big jump in size today at 8–9 ft. Watch it from the beach first.'],
    ['row 6', 'Heads up: an advanced break, with more size today at 5–6 ft.'],
    ['12 ft override', 'Heads up: big, powerful surf at 12–13 ft.'],
    ['row 10', 'Small surf at 1–2 ft.'],
  ])('a %s warning keeps the window safe, as its old words did', async (_label, warning) => {
    const safe = await safeWith([warning]);
    expect(safe.length).toBeGreaterThan(0);
    expect(safe.every(Boolean)).toBe(true);
  });

  it('a hazard warning still makes the window unsafe', async () => {
    const safe = await safeWith(['Shark hazard reported']);
    expect(safe.length).toBeGreaterThan(0);
    expect(safe.some(Boolean)).toBe(false);
  });
});

describe('weekScoutDependenciesAt', () => {
  it('pins the clock to the given instant, not the real clock', () => {
    const at = new Date('2026-11-16T14:00:00.000Z');
    expect(weekScoutDependenciesAt(at).now).toBe(at);
  });
});
