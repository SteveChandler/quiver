/** @jest-environment node */

import { NextRequest } from "next/server";

// The real withAuth runs, so the 401 comes from the wrapper and not from a mock.
jest.mock("@/lib/middleware/api-wrappers", () => {
  const actual = jest.requireActual("@/lib/middleware/api-wrappers");
  return { ...actual, withRateLimit: (handler: unknown) => handler };
});

const mockGetUser = jest.fn();
const mockAuthClient = { auth: { getUser: mockGetUser } };

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: jest.fn(async () => mockAuthClient),
}));
jest.mock("@/lib/supabase/bearer-client", () => ({
  createBearerTokenClient: jest.fn(() => mockAuthClient),
}));

const beachId = "11111111-1111-4111-8111-111111111111";

// One open call: a personal exposure for a forecast slot that ended. The route
// returned it while the card existed and CALL_FEEDBACK_ENABLED was "true".
const mockTables: Record<string, { data: unknown; error: null }> = {
  user_events: {
    data: [
      {
        beach_id: beachId,
        created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        metadata: {
          call_id: "open-call",
          forecast_at: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
          surface: "home",
          label: "EPIC",
          is_any_board: true,
          is_personal: true,
        },
      },
    ],
    error: null,
  },
  forecast_feedback_contexts: { data: [], error: null },
  sessions: { data: [], error: null },
};

const mockFrom = jest.fn((table: string) => {
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "gte", "order", "in"]) {
    query[method] = jest.fn(() => query);
  }
  query.then = (resolve: (result: unknown) => unknown) => Promise.resolve(resolve(mockTables[table]));
  return query;
});

jest.mock("@/lib/supabase", () => ({
  ...jest.requireActual("@/lib/supabase"),
  createServiceRoleClient: () => ({ from: mockFrom }),
}));

import { GET } from "@/app/api/recommendations/pending-call-check/route";

const originalEnv = process.env;

function request(query: string): NextRequest {
  return new NextRequest(`http://localhost/api/recommendations/pending-call-check${query}`, {
    headers: { authorization: "Bearer test-token" },
  });
}

beforeEach(() => {
  // The removed flag must not bring the card back for installed app versions.
  process.env = { ...originalEnv, CALL_FEEDBACK_ENABLED: "true" };
  mockFrom.mockClear();
  mockGetUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
});

afterAll(() => {
  process.env = originalEnv;
});

describe("GET /api/recommendations/pending-call-check", () => {
  it("returns 401 for a request with no session", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: "Not authenticated" } });

    const response = await GET(request(`?beachId=${beachId}`));

    expect(response.status).toBe(401);
    expect((await response.json()).success).toBe(false);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it.each([
    ["a beach that has an open call", `?beachId=${beachId}`],
    ["no beachId", ""],
    ["a beachId that is not a UUID", "?beachId=not-a-uuid"],
  ])("returns no call and reads no table for %s", async (_label, query) => {
    const response = await GET(request(query));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: { call: null } });
    expect(mockFrom).not.toHaveBeenCalled();
  });
});
