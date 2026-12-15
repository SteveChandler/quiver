import { NextResponse } from "next/server";
import type { RouteHandler } from "./types";

/**
 * Cache-Control value for per-user API responses.
 *
 * `next.config.mjs` blanket-caches `/api/*` for 60s and the native app's
 * NSURLCache honors response headers, so any personalized route that loses
 * this header serves one user's payload to another (or stale data) for up
 * to a minute. Keep every personalized route on `withNoStore`.
 */
export const NO_STORE_CACHE_CONTROL =
  "private, no-store, no-cache, must-revalidate";

/** Wraps a route handler so its response is never cached (see NO_STORE_CACHE_CONTROL). */
export function withNoStore(handler: RouteHandler): RouteHandler {
  return async (request, context) => {
    const response = await handler(request, context);
    response.headers.set("Cache-Control", NO_STORE_CACHE_CONTROL);
    return response;
  };
}

/** Sets exactly `Cache-Control: private, no-store` on a response. */
export function privateNoStore<T extends Response>(response: T): T {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

/**
 * Bare `no-store`, kept for the Apple recovery and recommendation-hold routes
 * whose wire contract predates NO_STORE_CACHE_CONTROL. Do not swap them onto
 * `withNoStore` without accepting the header change.
 */
const PLAIN_NO_STORE_CACHE_CONTROL = "no-store";

/** Like `withNoStore`, but sets exactly `Cache-Control: no-store`. */
export function withPlainNoStore(handler: RouteHandler): RouteHandler {
  return async (request, context) => {
    const response = await handler(request, context);
    response.headers.set("Cache-Control", PLAIN_NO_STORE_CACHE_CONTROL);
    return response;
  };
}

/** JSON response with exactly `Cache-Control: no-store`. */
export function jsonPlainNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": PLAIN_NO_STORE_CACHE_CONTROL },
  });
}
