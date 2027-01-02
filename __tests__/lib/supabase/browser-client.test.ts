import type { SupabaseClient } from "@supabase/supabase-js";

jest.mock("@supabase/realtime-js", () => ({
  RealtimeClient: jest.fn((endpoint: string) => {
    const { Socket } = jest.requireActual("@supabase/phoenix");
    new Socket(endpoint);
    return { setAuth: jest.fn() };
  }),
}));

const user = { id: "test-user" };
const session = {
  access_token: "test-access-token",
  refresh_token: "test-refresh-token",
  expires_in: 3600,
  token_type: "bearer",
  user,
};

function createBrowserClient(): SupabaseClient {
  let client!: SupabaseClient;
  jest.isolateModules(() => {
    const { createClient } = jest.requireActual("@/lib/supabase/client");
    client = createClient();
  });
  return client;
}

describe("browser auth storage", () => {
  let client: SupabaseClient | undefined;

  beforeEach(() => {
    jest.replaceProperty(process, "env", {
      ...process.env,
      NEXT_PUBLIC_SUPABASE_URL: "https://auth.example.test",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-key",
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await client?.auth.stopAutoRefresh();
    client = undefined;
    document.cookie = "sb-auth-auth-token=; max-age=0; path=/";
  });

  it.each(["allowed", "refused"] as const)("starts signed out and can sign in with cookies %s", async (cookieAccess) => {
    const deny = (): never => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
    jest.spyOn(window, "localStorage", "get").mockImplementation(deny);
    const cookieGetter = jest.spyOn(document, "cookie", "get");
    if (cookieAccess === "refused") {
      jest.spyOn(window, "sessionStorage", "get").mockImplementation(deny);
      cookieGetter.mockImplementation(deny);
    }

    client = createBrowserClient();
    await expect(client.auth.initialize()).resolves.toEqual({ error: null });
    await expect(client.auth.getSession()).resolves.toEqual({
      data: { session: null },
      error: null,
    });

    jest.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(session)),
    );
    await expect(client.auth.signInWithPassword({
      email: "surfer@example.test",
      password: "test-password",
    })).resolves.toMatchObject({ data: { user }, error: null });
    await expect(client.auth.getSession()).resolves.toMatchObject({
      data: { session: { user } },
      error: null,
    });
    cookieGetter.mockRestore();
    expect(document.cookie.includes("sb-auth-auth-token=base64-")).toBe(cookieAccess === "allowed");
  });

  it.each(["cookie", "sessionStorage"] as const)("throws unrelated errors when reading %s", async (property) => {
    const error = new TypeError("Unexpected storage failure");
    const getter = property === "cookie"
      ? jest.spyOn(document, "cookie", "get")
      : jest.spyOn(window, "sessionStorage", "get");
    getter.mockImplementation(() => {
      throw error;
    });

    await expect(async () => createBrowserClient()).rejects.toBe(error);
  });
});
