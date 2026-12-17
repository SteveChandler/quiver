/*
 * Post-signup app handoff (feature key `post_signup_app_handoff`, mock v5
 * approved by Steven on 2026-11-30).
 *
 * After web onboarding saves the home beach, the last step offers the app:
 * iPhone gets the App Store handoff link, Android the existing beta handoff,
 * desktop one QR code that picks the store from the phone that scans it.
 * The user signs in to the app with the same account; web onboarding already
 * set `home_beach_id` and `onboarding_completed_at`, so the app skips its own
 * onboarding and opens on that beach.
 *   goal: 7-day app open for web sign-ups shown the panel, ~5% -> 15%,
 *   read 35 days after live (reports/post-signup-handoff-mock-2026-11-29/
 *   post-signup-app-handoff-7d.sql in the workspace).
 * Off switch: NEXT_PUBLIC_POST_SIGNUP_APP_HANDOFF=false.
 */

import { HOME_BREAK_HEADLINE } from "@/lib/app-store/spot-ask-copy";

export const POST_SIGNUP_HANDOFF_SURFACE = "post_signup_handoff";
export const POST_SIGNUP_HANDOFF_PLACEMENT = "onboarding_payoff";
export const POST_SIGNUP_HANDOFF_SOURCE = "web_onboarding";
export const POST_SIGNUP_HANDOFF_TARGET = "home";

export const POST_SIGNUP_HANDOFF_BODY =
  "We ping you when it turns on. Sign in with this account and your break is already there.";
export const POST_SIGNUP_HANDOFF_IOS_CTA = "Get the app";

export function isPostSignupHandoffEnabled(): boolean {
  // Literal access: Next inlines NEXT_PUBLIC_* only when read by name.
  return process.env.NEXT_PUBLIC_POST_SIGNUP_APP_HANDOFF !== "false";
}

export type PostSignupHandoffPlatform = "iphone" | "android" | "desktop" | "none";

export function getPostSignupHandoffPlatform(
  userAgent: string,
  maxTouchPoints = 0,
): PostSignupHandoffPlatform {
  if (/android/i.test(userAgent)) return "android";
  if (/iPhone|iPod/.test(userAgent)) return "iphone";
  // No iPad layout. iPadOS 13+ Safari sends a Mac user agent, so a touch "Mac" is an iPad.
  if (/iPad/.test(userAgent)) return "none";
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return "none";
  return "desktop";
}

export function buildPostSignupHandoffHeadline(
  beachName: string | null | undefined,
): string {
  const name = beachName?.trim();
  if (!name) return HOME_BREAK_HEADLINE;
  return `Free alerts for ${name}`;
}

/** Chips show only labels that carry a number, never "—" or "Flat". */
export function usableConditionChips(
  labels: ReadonlyArray<string | null | undefined>,
): string[] {
  return labels
    .map((label) => label?.trim() ?? "")
    .filter((label) => /\d/.test(label));
}
