/** @jest-environment node */

import { AuthApiError, AuthSessionMissingError } from "@supabase/supabase-js";
import { GET } from "@/app/api/auth/[...supabase]/route";
import { setupApiTestEnvironment } from "@/test-utils/api-test-helpers";

const mockGetUser = jest.fn();

jest.mock("@supabase/ssr", () => ({
  createServerClient: jest.fn(() => ({ auth: { getUser: mockGetUser } })),
}));

jest.mock("next/headers", () => ({
  cookies: jest.fn(async () => ({ getAll: () => [], set: jest.fn() })),
}));

describe("GET /api/auth/[...supabase]", () => {
  let cleanup: () => void;
  let consoleErrorSpy: jest.SpiedFunction<typeof console.error>;

  beforeEach(() => {
    ({ cleanup } = setupApiTestEnvironment());
    consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    cleanup();
  });

  it("returns null without logging a missing session", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: null },
      error: new AuthSessionMissingError(),
    });

    const response = await GET();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toBeNull();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it("returns null and logs other auth errors", async () => {
    const error = new AuthApiError("Invalid JWT", 400, "bad_jwt");
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error });

    const response = await GET();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toBeNull();
    expect(consoleErrorSpy).toHaveBeenCalledWith("Error getting user in API route:", error);
  });
});
