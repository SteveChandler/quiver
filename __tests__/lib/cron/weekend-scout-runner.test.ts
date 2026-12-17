/**
 * @jest-environment node
 */

import fixture from '@/__tests__/fixtures/weekend-scout-v1.json';
import { expectConsoleErrors } from '@/__tests__/setup/test-utils';
import { NOTIFICATION_REGISTRY } from '@/lib/notifications/registry';
import { isWeekendWindowBodyV2Enabled } from '@/lib/flags/weekend-window';
import type { WeekendWindowBodyResult } from '@/lib/cron/weekend-window-body';
import { parseWeekendScoutSnapshot } from '@/lib/services/discovery/weekend-scout-contract';
import type { CreateWeekendScoutSnapshotResult } from '@/lib/services/discovery/weekend-scout-snapshots';
import {
  homeBeachFromProfileRow,
  isLocalFridayNoon,
  runWeekendScoutCron,
  WEEKEND_BODY_V2_BUDGET_MS,
  type WeekendScoutCronDependencies,
  type WeekendScoutCronProfile,
} from '@/lib/cron/weekend-scout-runner';

const mockSelectBeach = jest.fn(async <T extends { id: string }>(beach: T | null) => beach);

jest.mock('@/lib/recommendations/selection', () => ({
  selectBeach: (beach: { id: string } | null) => mockSelectBeach(beach),
}));

function profile(overrides: Partial<WeekendScoutCronProfile> = {}): WeekendScoutCronProfile {
  return {
    id: 'user-1',
    notifPushEnabled: true,
    notifForecastAlerts: true,
    homeBeachId: null,
    location: {
      lat: 32.81,
      lon: -117.27,
      timezone: 'America/Los_Angeles',
      capturedAt: '2026-07-24T18:55:00.000Z',
    },
    ...overrides,
  };
}

const snapshot = parseWeekendScoutSnapshot(fixture);

const stored = {
  status: 'ready' as const,
  snapshot,
  maxDriveMinutes: 45,
  leadBeachId: fixture.results[0].beachId,
  leadBeachName: fixture.results[0].beachName,
  leadWindowLocal: fixture.results[0].bestWindow.localLabel,
  leadWindowTimezone: 'America/Los_Angeles',
};

function dependencies(): WeekendScoutCronDependencies {
  return {
    now: new Date('2026-07-24T19:00:00.000Z'),
    validateRequest: jest.fn(() => true),
    loadProfiles: jest.fn(async () => [profile()]),
    fetchHomeBeach: jest.fn(async () => null),
    createSnapshot: jest.fn(async () => stored),
    enqueue: jest.fn(async () => ({ enqueued: true as const, eventId: 'event-1' })),
  };
}

async function body(response: Response) {
  return response.json() as Promise<{ success: boolean; data: any }>;
}

describe('runWeekendScoutCron', () => {
  const originalEnabled = process.env.WEEKEND_WINDOW_ENABLED;
  const originalAllowlist = process.env.WEEKEND_WINDOW_TEST_USER_IDS;

  beforeEach(() => {
    process.env.WEEKEND_WINDOW_ENABLED = 'true';
    delete process.env.WEEKEND_WINDOW_TEST_USER_IDS;
  });

  afterAll(() => {
    if (originalEnabled === undefined) delete process.env.WEEKEND_WINDOW_ENABLED;
    else process.env.WEEKEND_WINDOW_ENABLED = originalEnabled;
    if (originalAllowlist === undefined) delete process.env.WEEKEND_WINDOW_TEST_USER_IDS;
    else process.env.WEEKEND_WINDOW_TEST_USER_IDS = originalAllowlist;
  });

  it('rejects invalid cron authentication before loading users', async () => {
    const deps = dependencies();
    deps.validateRequest = jest.fn(() => false);
    const response = await runWeekendScoutCron(new Request('http://localhost/cron'), deps);
    expect(response.status).toBe(401);
    expect(deps.loadProfiles).not.toHaveBeenCalled();
  });

  it('returns a skipped summary while the kill switch is off', async () => {
    delete process.env.WEEKEND_WINDOW_ENABLED;
    const deps = dependencies();
    const response = await runWeekendScoutCron(new Request('http://localhost/cron'), deps);
    const result = await body(response);
    expect(result.data).toMatchObject({ skipped: true, reason: 'disabled', sent: 0 });
    expect(deps.loadProfiles).not.toHaveBeenCalled();
  });

  it('filters preferences, allowlist, location freshness, and local Friday noon before ranking', async () => {
    process.env.WEEKEND_WINDOW_TEST_USER_IDS = 'user-1,user-stale,user-future,user-missing,user-wrong-time';
    const deps = dependencies();
    deps.loadProfiles = jest.fn(async () => [
      profile(),
      profile({ id: 'user-disabled', notifForecastAlerts: false, location: null, homeBeachId: 'beach-1' }),
      profile({ id: 'user-not-allowed', location: null, homeBeachId: 'beach-1' }),
      profile({ id: 'user-missing', location: null }),
      profile({
        id: 'user-stale',
        location: { ...profile().location!, capturedAt: '2026-07-23T18:59:59.999Z' },
      }),
      profile({
        id: 'user-future',
        location: { ...profile().location!, capturedAt: '2026-07-24T19:05:00.001Z' },
      }),
      profile({
        id: 'user-wrong-time',
        location: { ...profile().location!, timezone: 'Pacific/Honolulu' },
      }),
    ]);

    const response = await runWeekendScoutCron(new Request('http://localhost/cron'), deps);
    const result = await body(response);

    expect(result.data.sent).toBe(1);
    expect(result.data.skippedCounts).toMatchObject({
      disabledPrefs: 1,
      notInAllowlist: 1,
      missingLocation: 1,
      staleLocation: 2,
      notLocalFridayNoon: 1,
    });
    expect(deps.createSnapshot).toHaveBeenCalledTimes(1);
    expect(deps.fetchHomeBeach).not.toHaveBeenCalled();
    expect(result.data.homeBeachOrigin).toBe(0);
  });

  it('gates the weekend push on forecast alerts, not session reminders, as the registry does', async () => {
    expect(NOTIFICATION_REGISTRY.weekend_window.prefs.perType.push).toBe('notif_forecast_alerts');
    const deps = dependencies();
    deps.loadProfiles = jest.fn(async () => [
      { ...profile({ id: 'user-reminders-off' }), notifReminders: false } as WeekendScoutCronProfile,
      profile({ id: 'user-forecast-off', notifForecastAlerts: false }),
      profile({ id: 'user-forecast-null', notifForecastAlerts: null }),
    ]);

    const result = await body(await runWeekendScoutCron(new Request('http://localhost/cron'), deps));

    expect(result.data.skippedCounts.disabledPrefs).toBe(1);
    expect(result.data.sent).toBe(2);
    const recipients = (deps.enqueue as jest.Mock).mock.calls.map(([args]) => args.recipientUserId);
    expect(recipients).toEqual(['user-reminders-off', 'user-forecast-null']);
  });

  it('uses the home beach timezone for Friday noon, and counts only fallback candidates', async () => {
    const deps = dependencies();
    deps.loadProfiles = jest.fn(async () => [
      profile({
        id: 'stale',
        location: { ...profile().location!, capturedAt: '2026-07-21T18:55:00.000Z', timezone: 'UTC' },
        homeBeachId: 'west',
      }),
      profile({ id: 'missing', location: null, homeBeachId: 'west' }),
      profile({ id: 'wrong-time', location: null, homeBeachId: 'hawaii' }),
      profile({ id: 'fresh', homeBeachId: 'hawaii' }),
    ]);
    deps.fetchHomeBeach = jest.fn(async (id: string) => ({
      id, name: 'Home Beach', lat: 32.8, lon: -117.2,
      timezone: id === 'west' ? 'America/Los_Angeles' : 'Pacific/Honolulu',
    }));

    const result = await body(await runWeekendScoutCron(new Request('http://localhost/cron'), deps));

    expect(result.data).toMatchObject({ candidates: 3, homeBeachOrigin: 2, sent: 3, errors: 0 });
    expect(result.data.skippedCounts).toMatchObject({ missingLocation: 0, staleLocation: 0, notLocalFridayNoon: 1 });
    for (const id of ['stale', 'missing']) {
      expect(deps.createSnapshot).toHaveBeenCalledWith(id, '2026-07-25', {
        now: deps.now,
        origin: {
          lat: 32.8, lon: -117.2, timezone: 'America/Los_Angeles',
          source: { kind: 'home_beach', beachId: 'west', beachName: 'Home Beach' },
        },
      });
    }
    expect(deps.createSnapshot).not.toHaveBeenCalledWith('wrong-time', expect.anything(), expect.anything());
    expect(deps.createSnapshot).toHaveBeenCalledWith('fresh', '2026-07-25', expect.objectContaining({
      origin: expect.objectContaining({ source: { kind: 'location' } }),
    }));
    // One read per surfer that needs it: the origin and the slot date share it, and 'fresh' reads it
    // only for the slot date (the Daily Call's fallback when its fix is too old).
    expect(jest.mocked(deps.fetchHomeBeach).mock.calls.map(([id]) => id)).toEqual(['west', 'west', 'hawaii', 'hawaii']);
  });

  it('counts a home beach read failure as an error and continues to the next profile', async () => {
    const deps = dependencies();
    deps.loadProfiles = jest.fn(async () => [
      profile({ id: 'failed-home', location: null, homeBeachId: 'beach-1' }),
      profile(),
    ]);
    deps.fetchHomeBeach = jest.fn(async () => { throw new Error('beach database unavailable'); });

    const result = await body(await runWeekendScoutCron(new Request('http://localhost/cron'), deps));
    expectConsoleErrors([/Error processing failed-home/]);

    expect(result.data).toMatchObject({ errors: 1, candidates: 1, sent: 1, homeBeachOrigin: 0 });
    expect(result.data.skippedCounts).toMatchObject({ missingLocation: 0, staleLocation: 0 });
    expect(deps.createSnapshot).toHaveBeenCalledTimes(1);
  });

  it('enqueues only the stored snapshot summary with a stable weekend dedupe key', async () => {
    const deps = dependencies();
    const response = await runWeekendScoutCron(new Request('http://localhost/cron'), deps);
    const result = await body(response);

    expect(result.data.sent).toBe(1);
    expect(deps.createSnapshot).toHaveBeenCalledWith('user-1', '2026-07-25', expect.objectContaining({
      now: deps.now,
      origin: expect.objectContaining({ source: { kind: 'location' } }),
    }));
    expect(deps.enqueue).toHaveBeenCalledWith({
      type: 'weekend_window',
      recipientUserId: 'user-1',
      dedupeKey: 'weekend_window:user-1:2026-07-25',
      payload: {
        snapshot_id: fixture.snapshotId,
        weekend_start: fixture.weekendStart,
        weekend_end: fixture.weekendEnd,
        qualifying_count: 3,
        beach_id: fixture.results[0].beachId,
        lead_beach_id: fixture.results[0].beachId,
        lead_beach_name: "Black's",
        lead_window_local: 'Saturday morning',
        lead_window_time: '7–9:30 AM',
        lead_window_part_of_day: 'morning',
        lead_wave_height: '4.2',
        lead_period: '13',
        lead_wind_speed: '4',
        lead_wind_direction: 'E',
        variant_index: expect.any(Number),
        forecast_at: fixture.results[0].bestWindow.start,
        policy_context: {
          kind: 'positive_session_recommendation',
          beach_id: fixture.results[0].beachId,
          starts_at: fixture.results[0].bestWindow.start,
          ends_at: fixture.results[0].bestWindow.end,
        },
        // The one-surf-push-a-day slot date, with or without the v2 body.
        alert_date: '2026-07-24',
      },
    });
    const [{ payload }] = (deps.enqueue as jest.MockedFunction<typeof deps.enqueue>).mock.calls[0];
    const def = NOTIFICATION_REGISTRY.weekend_window;
    expect(def.buildPushPayload(def.validatePayload(payload)).body).toContain('7–9:30 AM');
    expect(mockSelectBeach).toHaveBeenCalledWith({
      id: fixture.results[0].beachId,
      name: fixture.results[0].beachName,
    });
  });

  it('counts build skips, duplicates, and isolated enqueue failures', async () => {
    const deps = dependencies();
    deps.loadProfiles = jest.fn(async () => [
      profile({ id: 'limit' }),
      profile({ id: 'empty' }),
      profile({ id: 'quality' }),
      profile({ id: 'duplicate' }),
      profile({ id: 'failed' }),
    ]);
    deps.createSnapshot = jest.fn(async (
      userId,
    ): Promise<CreateWeekendScoutSnapshotResult> => {
      if (userId === 'limit') return { status: 'candidate_limit_reached' };
      if (userId === 'empty') return { status: 'no_candidates' };
      if (userId === 'quality') return { status: 'no_qualifying_windows' };
      return stored;
    });
    deps.enqueue = jest.fn(async (args) => {
      if (args.recipientUserId === 'duplicate') {
        return { enqueued: false as const, reason: 'duplicate' as const };
      }
      throw new Error('queue unavailable');
    });

    const result = await body(await runWeekendScoutCron(new Request('http://localhost/cron'), deps));
    expectConsoleErrors([/Enqueue failed for failed/]);

    expect(result.data).toMatchObject({ sent: 0, duplicates: 1, errors: 1 });
    expect(result.data.skippedCounts).toMatchObject({
      candidateLimitReached: 1,
      noCandidates: 1,
      noQualifyingWindows: 1,
      enqueueFailed: 1,
    });
  });
});

describe('runWeekendScoutCron with WEEKEND_WINDOW_BODY_V2_ENABLED', () => {
  const originalEnabled = process.env.WEEKEND_WINDOW_ENABLED;
  const originalV2 = process.env.WEEKEND_WINDOW_BODY_V2_ENABLED;
  const leadBeach = { id: fixture.results[0].beachId, name: "Black's Beach" } as never;
  const v2Copy = {
    title: 'Saturday morning. Black\'s 7 to 9:30 AM',
    body: 'Chest high, 3–4 ft at 13s, with light offshore wind. Rising tide the whole window. Two more spots look good this weekend.',
  };

  beforeEach(() => {
    process.env.WEEKEND_WINDOW_ENABLED = 'true';
    delete process.env.WEEKEND_WINDOW_BODY_V2_ENABLED;
  });

  afterAll(() => {
    if (originalEnabled === undefined) delete process.env.WEEKEND_WINDOW_ENABLED;
    else process.env.WEEKEND_WINDOW_ENABLED = originalEnabled;
    if (originalV2 === undefined) delete process.env.WEEKEND_WINDOW_BODY_V2_ENABLED;
    else process.env.WEEKEND_WINDOW_BODY_V2_ENABLED = originalV2;
  });

  function v2Dependencies(
    writeBodyV2: NonNullable<WeekendScoutCronDependencies['writeBodyV2']> = jest.fn(async () => ({
      status: 'written' as const, copy: v2Copy,
    })),
  ): WeekendScoutCronDependencies {
    return {
      ...dependencies(),
      isBodyV2Enabled: isWeekendWindowBodyV2Enabled,
      loadBodyV2Context: jest.fn(async () => ({ beach: leadBeach, experienceLevel: 'intermediate' })),
      writeBodyV2,
    };
  }

  function enqueuedPayload(deps: WeekendScoutCronDependencies): Record<string, unknown> {
    const [{ payload }] = (deps.enqueue as jest.MockedFunction<typeof deps.enqueue>).mock.calls[0];
    return payload as Record<string, unknown>;
  }

  it('with the flag unset sends the same payload, title and body as without the v2 dependencies', async () => {
    const plain = dependencies();
    const plainResult = await body(await runWeekendScoutCron(new Request('http://localhost/cron'), plain));
    const wired = v2Dependencies();
    const wiredResult = await body(await runWeekendScoutCron(new Request('http://localhost/cron'), wired));

    const plainPayload = enqueuedPayload(plain);
    const wiredPayload = enqueuedPayload(wired);
    expect(wiredPayload).toEqual(plainPayload);
    // The flag changes only the body: the push takes the one-surf-push-a-day slot either way.
    expect(wiredPayload.alert_date).toBe('2026-07-24');
    for (const key of ['title', 'body', 'body_version']) expect(wiredPayload).not.toHaveProperty(key);
    expect(wired.writeBodyV2).not.toHaveBeenCalled();
    expect(wired.loadBodyV2Context).not.toHaveBeenCalled();
    expect(wiredResult.data).not.toHaveProperty('bodyV2Fallback');
    expect(plainResult.data).not.toHaveProperty('bodyV2Fallback');
    const def = NOTIFICATION_REGISTRY.weekend_window;
    const wiredPush = def.buildPushPayload(def.validatePayload(wiredPayload));
    const plainPush = def.buildPushPayload(def.validatePayload(plainPayload));
    expect({ title: wiredPush.title, body: wiredPush.body }).toEqual({ title: plainPush.title, body: plainPush.body });
  });

  it('with the flag on sends the v2 title and body and the Friday alert_date in the origin timezone', async () => {
    process.env.WEEKEND_WINDOW_BODY_V2_ENABLED = 'true';
    const deps = v2Dependencies();
    const result = await body(await runWeekendScoutCron(new Request('http://localhost/cron'), deps));

    expect(result.data).toMatchObject({ sent: 1, bodyV2Fallback: 0 });
    const payload = enqueuedPayload(deps);
    expect(payload).toMatchObject({ alert_date: '2026-07-24', ...v2Copy, body_version: 'v2', lead_window_time: '7–9:30 AM' });
    expect(deps.writeBodyV2).toHaveBeenCalledWith(expect.objectContaining({
      beach: leadBeach,
      profile: { id: 'user-1', experienceLevel: 'intermediate' },
      window: {
        start: fixture.results[0].bestWindow.displayWindowStart,
        end: fixture.results[0].bestWindow.displayWindowEnd,
      },
      peakTime: fixture.results[0].bestWindow.peakTime,
      timezone: 'America/Los_Angeles',
      qualifyingCount: 3,
    }), expect.anything());
    const def = NOTIFICATION_REGISTRY.weekend_window;
    const push = def.buildPushPayload(def.validatePayload(payload));
    expect({ title: push.title, body: push.body }).toEqual(v2Copy);
  });

  it.each<[string, () => Promise<WeekendWindowBodyResult>, string]>([
    ['the writer has no body', async () => ({ status: 'no_body' }), 'bodyV2_no_body'],
    ['the rows disagree with the lead result', async () => ({ status: 'source_mismatch' }), 'bodyV2_source_mismatch'],
    ['the writer throws', async () => { throw new Error('forecast read failed'); }, 'bodyV2_error'],
  ])('with the flag on falls back to the weekend copy and counts it when %s', async (_label, write, counter) => {
    process.env.WEEKEND_WINDOW_BODY_V2_ENABLED = 'true';
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const deps = v2Dependencies(jest.fn(write));
    const result = await body(await runWeekendScoutCron(new Request('http://localhost/cron'), deps));
    warn.mockRestore();

    expect(result.data).toMatchObject({ sent: 1, errors: 0, bodyV2Fallback: 1 });
    expect(result.data.skippedCounts[counter]).toBe(1);
    const payload = enqueuedPayload(deps);
    expect(payload.alert_date).toBe('2026-07-24');
    for (const key of ['title', 'body', 'body_version']) expect(payload).not.toHaveProperty(key);
    const def = NOTIFICATION_REGISTRY.weekend_window;
    const push = def.buildPushPayload(def.validatePayload(payload));
    expect(push.body).toContain('7–9:30 AM');
  });

  it('with the flag on stops the v2 reads after the run deadline and sends the weekend copy with alert_date', async () => {
    process.env.WEEKEND_WINDOW_BODY_V2_ENABLED = 'true';
    const clock = jest.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(WEEKEND_BODY_V2_BUDGET_MS);
    const deps = v2Dependencies();
    const result = await body(await runWeekendScoutCron(new Request('http://localhost/cron'), deps));
    clock.mockRestore();

    expect(deps.loadBodyV2Context).not.toHaveBeenCalled();
    expect(deps.writeBodyV2).not.toHaveBeenCalled();
    expect(result.data).toMatchObject({ sent: 1, bodyV2Fallback: 1 });
    expect(result.data.skippedCounts.bodyV2_deadline).toBe(1);
    const payload = enqueuedPayload(deps);
    expect(payload.alert_date).toBe('2026-07-24');
    expect(payload).not.toHaveProperty('body_version');
  });

  it('dates the slot as the Daily Call does when the fix and the profile timezone disagree', async () => {
    process.env.WEEKEND_WINDOW_BODY_V2_ENABLED = 'true';
    // Friday noon in Kiritimati is Thursday 3 PM in Los Angeles.
    const now = new Date('2026-07-23T22:00:00.000Z');
    const at = (capturedAt: string) => profile({
      timezone: 'America/Los_Angeles',
      location: { lat: 1.87, lon: -157.4, timezone: 'Pacific/Kiritimati', capturedAt },
    });
    const run = async (surfer: WeekendScoutCronProfile) => {
      const deps = { ...v2Dependencies(), now, loadProfiles: jest.fn(async () => [surfer]) };
      await runWeekendScoutCron(new Request('http://localhost/cron'), deps);
      return enqueuedPayload(deps).alert_date;
    };

    // A fix the Daily Call trusts (12 h or less) sets the date; an older one that Weekend Scout still
    // uses does not, so the profile's zone does, as the Daily Call reads it.
    expect(await run(at('2026-07-23T21:00:00.000Z'))).toBe('2026-07-24');
    expect(await run(at('2026-07-23T08:00:00.000Z'))).toBe('2026-07-23');
  });
});

describe('isLocalFridayNoon', () => {
  it('covers both UTC date boundaries for Friday noon', () => {
    expect(isLocalFridayNoon(new Date('2026-07-23T22:00:00.000Z'), 'Pacific/Kiritimati')).toBe(true);
    expect(isLocalFridayNoon(new Date('2026-07-25T00:00:00.000Z'), 'Etc/GMT+12')).toBe(true);
    expect(isLocalFridayNoon(new Date('2026-07-24T18:00:00.000Z'), 'America/Los_Angeles')).toBe(false);
  });
});

describe('homeBeachFromProfileRow', () => {
  const beach = { id: 'b1', name: 'La Jolla Shores', lat: 32.86, lon: -117.26, timezone: 'America/Los_Angeles', deleted_at: null, is_private: false };

  it('returns the embedded public home beach', () => {
    expect(homeBeachFromProfileRow({ home_beach: beach })).toEqual({
      id: 'b1', name: 'La Jolla Shores', lat: 32.86, lon: -117.26, timezone: 'America/Los_Angeles',
    });
    expect(homeBeachFromProfileRow({ home_beach: [beach] })?.id).toBe('b1');
  });

  it('gives no origin for a deleted, private or missing beach', () => {
    expect(homeBeachFromProfileRow({ home_beach: { ...beach, deleted_at: '2026-11-01T00:00:00Z' } })).toBeNull();
    expect(homeBeachFromProfileRow({ home_beach: { ...beach, is_private: true } })).toBeNull();
    expect(homeBeachFromProfileRow({ home_beach: null })).toBeNull();
    expect(homeBeachFromProfileRow({})).toBeNull();
  });
});
