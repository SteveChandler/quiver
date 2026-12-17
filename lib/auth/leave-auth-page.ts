import { resolveConfirmNext } from "@/lib/auth/confirm-utils";
import { RouteGuard } from "@/lib/middleware/route-guard";

type BackRouter = { back: () => void; replace: (href: string) => void };

type NavigationLike = {
  currentEntry?: { index: number } | null;
  entries?: () => Array<{ url?: string | null }>;
};

type AuthOrigin = { url: string; len: number };

const AUTH_PAGE = /^\/auth\/sign-(in|up)\/?$/;
const AUTH_ORIGIN_KEY = "quiver_auth_origin";
// An unarmed record never proves the previous entry, so Close replaces.
const UNARMED = -1;

/**
 * Leave a dedicated auth page after the visitor dismisses it.
 *
 * Pushing "/" left the auth page in history, so Back from the home page
 * reopened it (a Back trap seen in the 2026-11-27 signup intel). Go back when
 * the previous entry is a non-auth page on this site; otherwise replace the
 * auth page with home so it never stays behind the visitor.
 *
 * Browsers without the Navigation API (Safari 18) cannot read the previous
 * entry, so they use the origin that recordAuthOrigin() stored for this tab.
 */
export function leaveAuthPage(router: BackRouter): void {
  const navigation = readNavigation();
  if (navigation) {
    if (previousEntryIsSitePage(navigation)) {
      router.back();
      return;
    }
    router.replace("/");
    return;
  }

  const origin = readAuthOrigin();
  if (!origin) {
    router.replace("/");
    return;
  }
  // An armed record proves the origin is the previous entry, so Back restores
  // it without a duplicate. Otherwise replace the auth entry with the origin.
  if (origin.len !== UNARMED && window.history.length === origin.len + 1) {
    router.back();
    return;
  }
  router.replace(origin.url);
}

/**
 * How the tab reached the page the recorder sees:
 * - "load": the first route in this document (fresh load, reload, restore);
 * - "push-from-origin": a client push straight after a recorded origin;
 * - "other": a history traversal, a replace, or a move between auth pages.
 */
export type AuthOriginArrival = "load" | "push-from-origin" | "other";

/**
 * Keep this tab's return target for Close on the auth pages. A public page is
 * stored unarmed; a push from it to an auth page arms it with the history
 * length, because a push always makes the auth entry the last one, so
 * length - 1 is the origin. Kept in sessionStorage only, never in analytics.
 *
 * Returns true when the current page was stored as the origin.
 */
export function recordAuthOrigin(arrival: AuthOriginArrival): boolean {
  if (typeof window === "undefined") return false;
  try {
    const { pathname, search, hash } = window.location; // eslint-disable-line no-restricted-properties
    if (pathname.startsWith("/auth/")) {
      updateOriginOnAuthPage(arrival);
      return false;
    }
    const url = `${pathname}${search}${hash}`;
    if (!isSafeReturnPath(url)) {
      window.sessionStorage.removeItem(AUTH_ORIGIN_KEY);
      return false;
    }
    writeOrigin({ url, len: UNARMED });
    return true;
  } catch {
    // Storage blocked (private mode): Close falls back to home.
    return false;
  }
}

function updateOriginOnAuthPage(arrival: AuthOriginArrival): void {
  const origin = readAuthOrigin();
  if (!origin) return;
  if (arrival === "push-from-origin") {
    writeOrigin({ url: origin.url, len: window.history.length - 1 });
    return;
  }
  if (arrival === "other") return;
  // A reload keeps the history position, so an armed record stays valid.
  const type = navigationType();
  if (type === "reload") return;
  if (type === "back_forward" || cameFromSite()) {
    writeOrigin({ url: origin.url, len: UNARMED });
    return;
  }
  // Fresh load from outside the site: the record is stale.
  window.sessionStorage.removeItem(AUTH_ORIGIN_KEY);
}

function writeOrigin(origin: AuthOrigin): void {
  window.sessionStorage.setItem(AUTH_ORIGIN_KEY, JSON.stringify(origin));
}

function isSafeReturnPath(url: string): boolean {
  if (resolveConfirmNext(null, url) !== url) return false;
  try {
    // eslint-disable-next-line no-restricted-properties
    const base = window.location.origin;
    const parsed = new URL(url, base);
    if (parsed.origin !== base) return false;
    return RouteGuard.classifyRoute(parsed.pathname, "GET").type === "public";
  } catch {
    return false;
  }
}

function navigationType(): string | undefined {
  const [entry] = performance.getEntriesByType?.("navigation") ?? [];
  return (entry as PerformanceNavigationTiming | undefined)?.type;
}

function cameFromSite(): boolean {
  if (!document.referrer) return false;
  try {
    // eslint-disable-next-line no-restricted-properties
    return new URL(document.referrer).origin === window.location.origin;
  } catch {
    return false;
  }
}

function readAuthOrigin(): AuthOrigin | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(AUTH_ORIGIN_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const { url, len } = parsed as Partial<AuthOrigin>;
    if (typeof url !== "string" || typeof len !== "number") return null;
    if (!isSafeReturnPath(url)) return null;
    return { url, len };
  } catch {
    return null;
  }
}

function readNavigation(): NavigationLike | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { navigation?: NavigationLike }).navigation ?? null;
}

function previousEntryIsSitePage(navigation: NavigationLike): boolean {
  const index = navigation.currentEntry?.index;
  if (typeof index !== "number" || index < 1) return false;
  const previousUrl = navigation.entries?.()[index - 1]?.url;
  if (!previousUrl) return false;
  try {
    return !AUTH_PAGE.test(new URL(previousUrl).pathname);
  } catch {
    return false;
  }
}
