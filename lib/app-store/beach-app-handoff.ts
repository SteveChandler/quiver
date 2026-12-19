import type { FirstTouchPlatform } from "@/lib/analytics/web-context";
import {
  ANDROID_APP_CTA,
  ANDROID_PLAY_STORE_CTA,
} from "@/lib/constants/app-store";

/**
 * Beach-to-app handoff for public beach pages.
 *
 * A page with one resolved canonical beach links to the first-party landing
 * `/app/spot/<slug>`. That landing keeps the beach through every exit: the
 * installed app (the go-host universal link the native app routes to
 * BeachDetail), the store, and the web beach page. iOS does not carry a link
 * through an App Store install, so the landing asks the visitor to come back
 * and tap again; it never promises a deferred deep link.
 */

/** Page templates that may open the landing as a web entry. */
const BEACH_APP_ENTRY_SURFACES = [
  "surf_report_today",
  "beach_detail",
  "beach_tides",
  "beach_subpage",
] as const;

export type BeachAppEntrySurface = (typeof BEACH_APP_ENTRY_SURFACES)[number];

export interface BeachAppEntry {
  source: string;
  surface: BeachAppEntrySurface;
  placement: string;
}

/** What a beach-page install ask needs to hand off to its own beach. */
export interface BeachAppHandoffTarget {
  /** From `getBeachHandoffRef`: the unique slug, else the beach id. */
  ref: string;
  entrySurface: BeachAppEntrySurface;
}

const BEACH_SLUG_PATTERN = /^[a-z0-9-]+$/;
const ENTRY_TOKEN_PATTERN = /^[a-z0-9_-]{1,128}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isHandoffBeachSlug(slug: string | null | undefined): slug is string {
  return Boolean(slug && BEACH_SLUG_PATTERN.test(slug));
}

function isBeachAppEntrySurface(
  value: string | null | undefined,
): value is BeachAppEntrySurface {
  return BEACH_APP_ENTRY_SURFACES.includes(value as BeachAppEntrySurface);
}

/**
 * The reference that opens exactly this beach. A slug that more than one public
 * beach shares would let the app or the landing pick a different beach, so a
 * shared or invalid slug falls back to the beach id; no valid id gives null.
 */
export function getBeachHandoffRef({
  slug,
  id,
  slugIsUnique,
}: {
  slug: string | null | undefined;
  id: string | null | undefined;
  slugIsUnique: boolean;
}): string | null {
  if (slugIsUnique && isHandoffBeachSlug(slug)) return slug;
  const normalizedId = id?.trim().toLowerCase();
  return normalizedId && UUID_PATTERN.test(normalizedId) ? normalizedId : null;
}

/** Path of the beach landing, or null when the ref is not a canonical ref. */
export function buildBeachAppLandingPath(
  ref: string,
  entry: BeachAppEntry,
  handoffId?: string,
): string | null {
  if (!isHandoffBeachSlug(ref)) return null;
  if (!ENTRY_TOKEN_PATTERN.test(entry.source) || !ENTRY_TOKEN_PATTERN.test(entry.placement)) {
    return null;
  }
  const search = new URLSearchParams({
    source: entry.source,
    surface: entry.surface,
    placement: entry.placement,
  });
  if (handoffId && UUID_PATTERN.test(handoffId)) search.set("handoff_id", handoffId);
  return `/app/spot/${ref}?${search.toString()}`;
}

/**
 * Click-time landing link for an install ask. The id is minted per tap, as the
 * generic handoff does, and the landing's store button carries it on to
 * `/app/handoff`, so the existing tap-to-redirect join still holds.
 */
export function createBeachAppLandingLink(
  target: BeachAppHandoffTarget,
  entry: { source: string; placement: string },
): { url: string; handoffId: string } | null {
  const handoffId = crypto.randomUUID();
  const url = buildBeachAppLandingPath(
    target.ref,
    { ...entry, surface: target.entrySurface },
    handoffId,
  );
  return url ? { url, handoffId } : null;
}

export function parseHandoffId(value: string | null | undefined): string | null {
  const normalized = value?.trim().toLowerCase();
  return normalized && UUID_PATTERN.test(normalized) ? normalized : null;
}

/** Web-entry fields from the landing URL; anything off-contract is dropped. */
export function parseBeachAppEntry(params: {
  source?: string;
  surface?: string;
  placement?: string;
}): BeachAppEntry | null {
  const { source, surface, placement } = params;
  if (!isBeachAppEntrySurface(surface)) return null;
  if (!source || !ENTRY_TOKEN_PATTERN.test(source)) return null;
  if (!placement || !ENTRY_TOKEN_PATTERN.test(placement)) return null;
  return { source, surface, placement };
}

/**
 * Store button text that names where the button really goes. `/app/handoff`
 * sends iOS to the App Store, Android to Google Play (Play handoff on) or the
 * Android beta page (off), and desktop to the send-to-phone page.
 */
export function beachAppStoreCtaLabel(
  platform: FirstTouchPlatform,
  androidPlayEligible: boolean,
): string {
  if (platform === "ios") return "Get it on the App Store";
  if (platform === "android") {
    return androidPlayEligible ? ANDROID_PLAY_STORE_CTA : ANDROID_APP_CTA;
  }
  return "Send Quiver to your phone";
}

/**
 * What to do after an install. Only the iPhone path at www has an Open in
 * Quiver button to come back to; elsewhere the visitor opens the app and
 * searches. Desktop has no install on this device.
 */
export function beachAppReopenCopy({
  platform,
  beachName,
  alreadyTriedApp,
}: {
  platform: FirstTouchPlatform;
  beachName: string;
  alreadyTriedApp: boolean;
}): string {
  if (platform === "desktop") {
    return `Quiver runs on iPhone and Android. On your phone, search for ${beachName} in the app.`;
  }
  if (platform === "ios" && !alreadyTriedApp) {
    return `Just installed Quiver? Come back to this page and tap Open in Quiver to land on ${beachName}.`;
  }
  if (platform === "ios") {
    return `Already have Quiver? Open it and search for ${beachName}. Just installed it? Go back one page and tap Open in Quiver again.`;
  }
  return `Already have Quiver? Open it and search for ${beachName}.`;
}
