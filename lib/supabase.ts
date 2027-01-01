import { createClient } from "@supabase/supabase-js";
import {
  createBrowserClient as createSupabaseBrowserClient,
  createServerClient as createSupabaseServerClient,
} from "@supabase/ssr";
import type { Database } from "@/types/database.generated";

/**
 * Create a fetch wrapper that forces "no-store" semantics.
 *
 * Why: In Next.js (especially Edge runtime), fetch responses can be cached unless explicitly disabled.
 * Supabase JS uses fetch internally, so monitoring/cron reads can see stale data unless we force no-store.
 */
export function createNoStoreFetch(baseFetch: typeof fetch = globalThis.fetch): typeof fetch {
  return (async (input: any, init?: any) => {
    // Preserve existing headers from init, or from Request input when present.
    const headers = new Headers(
      init?.headers ??
        (typeof Request !== "undefined" && input instanceof Request
          ? input.headers
          : undefined)
    );

    // Extra defense: set no-cache headers for intermediaries.
    // (Next's caching behavior is primarily driven by fetch's `cache` / `next` options.)
    if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
    if (!headers.has("pragma")) headers.set("pragma", "no-cache");

    return await baseFetch(input, {
      ...init,
      headers,
      cache: "no-store",
    });
  }) as any;
}

// Create a browser client using @supabase/ssr
const createBrowserClient = () => {
  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const supabaseAnonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").trim();
  const disableE2EAuthRefresh =
    process.env.NEXT_PUBLIC_E2E_DISABLE_AUTH_REFRESH === "true";

  if (!supabaseUrl || !supabaseAnonKey) {
    console.error("Supabase URL or Anon Key is missing");
    // Return a mock client to prevent crashes but still function
    return {
      auth: {
        getSession: () => Promise.resolve({ data: { session: null }, error: null }),
        getUser: () => Promise.resolve({ data: { user: null }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
        signUp: () => Promise.reject(new Error("Supabase not configured")),
        signInWithPassword: () => Promise.reject(new Error("Supabase not configured")),
        signOut: () => Promise.reject(new Error("Supabase not configured")),
      }
    } as any;
  }

  const options = {
    auth: {
      autoRefreshToken: !disableE2EAuthRefresh,
      persistSession: true,
      detectSessionInUrl: true,
      flowType: "pkce" as const,
    },
    global: {
      headers: {
        "x-application-name": "quiver-surf-app",
      },
    }
  };

  if (typeof document !== "undefined") {
    try {
      // The SSR client reads cookies asynchronously during auth initialization.
      void document.cookie;
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "SecurityError") {
        throw error;
      }

      return createClient<Database>(supabaseUrl, supabaseAnonKey, {
        ...options,
        auth: { ...options.auth, persistSession: false },
      });
    }
  }

  return createSupabaseBrowserClient<Database>(supabaseUrl, supabaseAnonKey, options);
};

// Create a singleton instance for client components
let browserClient: ReturnType<typeof createBrowserClient> | undefined;

export const getClientBrowserClient = () => {
  if (typeof window !== "undefined") {
    if (!browserClient) {
      browserClient = createBrowserClient();
    }
    return browserClient;
  }

  // Return a new instance for SSR to avoid sharing state
  return createBrowserClient();
};

// Create a server client for server components and server actions
export const createServerClient = async () => {
  // Prefer NEXT_PUBLIC_ for client-side, fallback to server-only vars
  const supabaseUrl = (
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    ""
  ).trim();
  const supabaseAnonKey = (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ""
  ).trim();

  // CRITICAL: Fail fast if config is missing to prevent cryptic errors later
  if (!supabaseUrl || !supabaseAnonKey) {
    const error = new Error(
      "Supabase configuration missing. Check NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY environment variables."
    );
    console.error("[createServerClient]", error.message);
    throw error;
  }

  // Try to get cookies from Next.js
  let cookieStore: any = null;
  try {
    // Dynamic import to avoid client-side errors
    if (typeof window === "undefined") {
      // This will only execute on the server
      const { cookies } = require("next/headers");
      cookieStore = await cookies();
    }
  } catch (error) {
    // Running outside of Next.js middleware/route handler context
    // This is expected during build time or in certain edge cases
    // Fall through to create a basic client without cookies
  }

  // Validate cookieStore has the expected interface before using it
  if (cookieStore && typeof cookieStore.getAll === "function") {
    try {
      const noStoreFetch = createNoStoreFetch(globalThis.fetch);
      return createSupabaseServerClient<Database>(supabaseUrl, supabaseAnonKey, {
        global: {
          fetch: noStoreFetch as any,
        },
        cookies: {
          getAll() {
            try {
              return cookieStore.getAll();
            } catch {
              // Cookie access failed - return empty array to use anon auth
              return [];
            }
          },
          setAll(_cookiesToSet) {
            // No-op in Server Components and server actions to avoid
            // Next.js "mutable cookies" errors during RSC refresh.
            // API routes should use createAPIServerClient* which supports writes.
          },
        },
      });
    } catch (error) {
      // If server client creation fails, fall through to basic client
      console.warn("[createServerClient] Failed to create SSR client, using basic client:", error);
    }
  }

  // Fallback if cookies are not available or SSR client creation failed
  const noStoreFetch = createNoStoreFetch(globalThis.fetch);
  return createClient<Database>(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    global: {
      fetch: noStoreFetch as any,
    },
  });
};

// Only cookie-free factories can register a client for shared public reads.
const publicReadClients = new WeakMap<object, "anon" | "service_role">();

export function publicReadClientRole(client: object): "anon" | "service_role" | undefined {
  return publicReadClients.get(client);
}

const PUBLIC_READ_RETRY_DELAY_MS = 100;
const SERVICE_ROLE_READ_RETRY_DELAY_MS = 200;
const RETRYABLE_NETWORK_CODES = new Set([
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
  "ECONNRESET",
  "ETIMEDOUT",
]);

function isTransientFetchError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  const cause = error.cause ?? error;
  if (cause instanceof Error && "code" in cause && typeof cause.code === "string") {
    return RETRYABLE_NETWORK_CODES.has(cause.code);
  }
  return error.cause === undefined && error instanceof TypeError && error.message === "fetch failed";
}

function isTransientServiceRoleReadError(error: unknown, input: Parameters<typeof fetch>[0]): boolean {
  if (!(error instanceof TypeError) || error.message !== "fetch failed") return false;

  const cause: unknown = error.cause;
  if (typeof cause !== "object" || cause === null || !("code" in cause) ||
      typeof cause.code !== "string" || !RETRYABLE_NETWORK_CODES.has(cause.code)) {
    return false;
  }

  // PostgREST can send RPCs as GET or HEAD when callers opt in.
  // URL.canParse works on every Node 22 release; URL.parse needs 22.1.
  const href = input instanceof Request ? input.url : input.toString();
  return URL.canParse(href) && !new URL(href).pathname.includes("/rest/v1/rpc/");
}

async function fetchReadWithRetry(
  baseFetch: typeof fetch,
  delayMs: number,
  shouldRetry: (error: unknown, input: Parameters<typeof fetch>[0]) => boolean,
  input: Parameters<typeof fetch>[0],
  init?: RequestInit,
): Promise<Response> {
  try {
    return await baseFetch(input, init);
  } catch (error) {
    const request = input instanceof Request ? input : undefined;
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    const signal = init?.signal === undefined ? request?.signal : init.signal;

    if ((method !== "GET" && method !== "HEAD") || signal?.aborted || !shouldRetry(error, input)) {
      throw error;
    }

    await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    signal?.throwIfAborted();
    // Next.js memoizes rejected reads within a render unless fetch receives a signal.
    return baseFetch(input, { ...init, signal: signal ?? new AbortController().signal });
  }
}

/**
 * Create a cookie-free public read client using the anon key.
 *
 * Purpose: Pages that use ISR (revalidate) cannot call cookies() from next/headers,
 * because doing so opts them into dynamic rendering. This client uses the anon key
 * without any cookie or session handling, making it safe to use in ISR page components.
 *
 * Important:
 * - Use only for public read-only queries (no authenticated operations).
 * - Its fetch is uncached. A route that uses it without
 *   `dynamic = "force-static"` is opted into dynamic rendering by that one
 *   uncached fetch: on 2026-09-01 /surf-report/*, /surf-cams/*, the US Open
 *   page, and the city hub all answered private/no-store on every request
 *   (x-vercel-cache MISS, TTFB 1.2-4.9s) until force-static was added.
 * - Its fetch retries transient GET/HEAD failures once; writes and RPCs (POST) get one attempt.
 * - A fresh client is created per call (no singleton) — anon key clients are stateless.
 */
export const createPublicReadClient = () => {
  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const supabaseAnonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").trim();

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error(
      "Supabase configuration missing. Check NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY environment variables."
    );
  }

  const client = createClient<Database>(supabaseUrl, supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: (input, init) =>
        fetchReadWithRetry(globalThis.fetch, PUBLIC_READ_RETRY_DELAY_MS, isTransientFetchError, input, init),
    },
  });
  publicReadClients.set(client, "anon");
  return client;
};

// Singleton: service-role clients are stateless (no user session, persistSession: false,
// autoRefreshToken: false) — safe to reuse across requests. PostgREST query builders
// are independent per .from() call. This prevents ~400 never-disposed clients per E2E run.
let _serviceRoleClient: ReturnType<typeof createClient<Database>> | null = null;

export const createServiceRoleClient = () => {
  if (_serviceRoleClient) return _serviceRoleClient;

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const supabaseServiceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

  // CRITICAL: Fail fast if config is missing
  if (!supabaseUrl || !supabaseServiceKey) {
    const error = new Error(
      "Supabase service role configuration missing. Check NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables."
    );
    console.error("[createServiceRoleClient]", error.message);
    throw error;
  }

  const noStoreFetch = createNoStoreFetch(globalThis.fetch);
  _serviceRoleClient = createClient<Database>(supabaseUrl, supabaseServiceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (input, init) =>
        fetchReadWithRetry(noStoreFetch, SERVICE_ROLE_READ_RETRY_DELAY_MS, isTransientServiceRoleReadError, input, init),
    },
  });

  publicReadClients.set(_serviceRoleClient, "service_role");
  return _serviceRoleClient;
};
