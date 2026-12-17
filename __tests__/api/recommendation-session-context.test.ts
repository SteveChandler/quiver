/** @jest-environment node */

import { NextRequest } from 'next/server';

if (typeof (globalThis as any).Response?.json !== 'function') {
  (globalThis as any).Response.json = (data: any, init?: ResponseInit) =>
    new Response(JSON.stringify(data), {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(init?.headers || {}),
      },
    });
}

const mockUser = { id: 'user-1' };
const upsertSpy = jest.fn();
const sessionUpdateSpy = jest.fn();
let mockSessionOwner: string | null = 'user-1';
let mockSessionRecommendationId: string | null = null;
let upsertError: { message: string } | null = null;
let sessionUpdateError: { message: string } | null = null;

function buildSupabase() {
  return {
    from(table: string) {
      if (table === 'sessions') {
        return {
          select() {
            return {
              eq(_col: string, _val: string) {
                return {
                  eq(_col2: string, val2: string) {
                    return {
                      maybeSingle: async () => ({
                        data: mockSessionOwner === val2
                          ? {
                              id: 'session-1',
                              user_id: val2,
                              recommendation_id: mockSessionRecommendationId,
                            }
                          : null,
                        error: null,
                      }),
                    };
                  },
                };
              },
            };
          },
          update(updatePayload: Record<string, unknown>) {
            return {
              eq(col1: string, val1: string) {
                return {
                  eq(col2: string, val2: string) {
                    return {
                      is(col3: string, val3: null) {
                        sessionUpdateSpy(updatePayload, {
                          [col1]: val1,
                          [col2]: val2,
                          [col3]: val3,
                        });
                        return Promise.resolve({
                          data: null,
                          error: sessionUpdateError,
                        });
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }

      if (table === 'recommendation_session_contexts') {
        return {
          upsert(payload: Record<string, unknown>, options: Record<string, unknown>) {
            upsertSpy(payload, options);
            return Promise.resolve({ data: null, error: upsertError });
          },
        };
      }

      throw new Error(`Unexpected table ${table}`);
    },
  };
}

jest.mock('@/lib/middleware/api-wrappers', () => ({
  withAuth: (handler: any) => (request: NextRequest) =>
    handler(request, { user: mockUser, supabase: buildSupabase() }),
}));

import { POST } from '@/app/api/recommendations/session-context/route';

const payload = {
  sessionId: '11111111-1111-4111-8111-111111111111',
  recommendationId: 'rec-1',
  sourceSurface: 'home_also_worth_it',
  beachId: '22222222-2222-4222-8222-222222222222',
  beachName: 'HB Pier',
  windowStart: '2026-05-31T15:00:00.000Z',
  windowEnd: '2026-05-31T17:00:00.000Z',
  forecastAt: '2026-05-31T15:00:00.000Z',
  conditionScore: 82,
  personalMatchScore: 7.8,
  overallScore: 88,
  reasonType: 'session_history',
  recommendationState: 'future_fallback',
  rankingPosition: 2,
  fallbackHorizonHours: 72,
};

function request(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/recommendations/session-context', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

describe('/api/recommendations/session-context', () => {
  beforeEach(() => {
    upsertSpy.mockClear();
    sessionUpdateSpy.mockClear();
    mockSessionOwner = 'user-1';
    mockSessionRecommendationId = null;
    upsertError = null;
    sessionUpdateError = null;
  });

  it('persists recommendation attribution and backfills null sessions.recommendation_id', async () => {
    const response = await POST(request(payload));
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json.success).toBe(true);
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'user-1',
        session_id: payload.sessionId,
        recommendation_id: 'rec-1',
        source_surface: 'home_also_worth_it',
        recommendation_state: 'future_fallback',
        fallback_horizon_hours: 72,
      }),
      { onConflict: 'user_id,session_id,recommendation_id' },
    );
    expect(sessionUpdateSpy).toHaveBeenCalledWith(
      { recommendation_id: 'rec-1' },
      {
        id: payload.sessionId,
        user_id: 'user-1',
        recommendation_id: null,
      },
    );
  });

  it('does not overwrite an existing sessions.recommendation_id', async () => {
    mockSessionRecommendationId = 'existing-rec';
    const response = await POST(request(payload));
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json.success).toBe(true);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(sessionUpdateSpy).not.toHaveBeenCalled();
  });

  it('returns 500 when backfilling sessions.recommendation_id fails', async () => {
    sessionUpdateError = { message: 'db write failed' };
    const response = await POST(request(payload));
    const json = await response.json();

    expect(response.status).toBe(500);
    expect(json).toEqual({ success: false, error: 'db write failed' });
  });

  it('returns 500 without updating sessions when context upsert fails', async () => {
    upsertError = { message: 'upsert failed' };
    const response = await POST(request(payload));
    const json = await response.json();

    expect(response.status).toBe(500);
    expect(json).toEqual({ success: false, error: 'upsert failed' });
    expect(sessionUpdateSpy).not.toHaveBeenCalled();
  });

  it('rejects context for sessions the user does not own', async () => {
    mockSessionOwner = 'another-user';
    const response = await POST(request(payload));

    expect(response.status).toBe(404);
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(sessionUpdateSpy).not.toHaveBeenCalled();
  });

  it('stores link_method inferred for inferred links and still backfills the session', async () => {
    const response = await POST(request({ ...payload, linkMethod: 'inferred' }));

    expect(response.status).toBe(200);
    // An inferred link never rewrites a row that is already there (it can be explicit).
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ link_method: 'inferred' }),
      { onConflict: 'user_id,session_id,recommendation_id', ignoreDuplicates: true },
    );
    expect(sessionUpdateSpy).toHaveBeenCalledWith(
      { recommendation_id: 'rec-1' },
      {
        id: payload.sessionId,
        user_id: 'user-1',
        recommendation_id: null,
      },
    );
  });

  it.each([
    ['explicit', { ...payload, linkMethod: 'explicit' }],
    ['absent', payload],
    ['null', { ...payload, linkMethod: null }],
  ])('sends no link_method key and updates on conflict when linkMethod is %s', async (_label, body) => {
    const response = await POST(request(body));

    expect(response.status).toBe(200);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(upsertSpy.mock.calls[0][0]).not.toHaveProperty('link_method');
    expect(upsertSpy.mock.calls[0][1]).toEqual({
      onConflict: 'user_id,session_id,recommendation_id',
    });
  });

  it('rejects an unknown linkMethod', async () => {
    const response = await POST(request({ ...payload, linkMethod: 'guessed' }));

    expect(response.status).toBe(400);
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(sessionUpdateSpy).not.toHaveBeenCalled();
  });

  it('stores a null personalMatchScore as null, not as 0', async () => {
    const response = await POST(request({ ...payload, personalMatchScore: null }));

    expect(response.status).toBe(200);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(upsertSpy.mock.calls[0][0]).toHaveProperty('personal_match_score', null);
  });

  it('keeps a real 0 personalMatchScore as 0', async () => {
    const response = await POST(request({ ...payload, personalMatchScore: 0 }));

    expect(response.status).toBe(200);
    expect(upsertSpy.mock.calls[0][0]).toHaveProperty('personal_match_score', 0);
  });

  it.each([
    ['absent', (() => {
      const { personalMatchScore: _omitted, ...rest } = payload;
      return rest;
    })()],
    ['out of range', { ...payload, personalMatchScore: 11 }],
  ])('rejects a personalMatchScore that is %s', async (_label, body) => {
    const response = await POST(request(body));

    expect(response.status).toBe(400);
    expect(upsertSpy).not.toHaveBeenCalled();
  });

  it('rejects malformed attribution payloads', async () => {
    const response = await POST(request({ ...payload, recommendationId: '' }));

    expect(response.status).toBe(400);
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(sessionUpdateSpy).not.toHaveBeenCalled();
  });
});
