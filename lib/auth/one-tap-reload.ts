/**
 * Google One Tap signs the person in on the page, so a new account never
 * passes /auth/callback, the only place that adds `?onboarding=required`.
 * Without that parameter the onboarding dialog (and the app handoff on its
 * last step) never opens: 0 of 10 One Tap sign-ups completed onboarding from
 * Nov 24 to Dec 11 2026.
 */
export function buildOnboardingRequiredUrl(href: string): string {
  const url = new URL(href);
  url.searchParams.set("onboarding", "required");
  return url.toString();
}

/** Full page load so the auth context picks up the new session. */
export function reloadAfterOneTap(isNewUser: boolean): void {
  /* eslint-disable no-restricted-properties -- A full navigation is the point. */
  if (isNewUser) {
    window.location.assign(buildOnboardingRequiredUrl(window.location.href));
    return;
  }
  window.location.reload();
  /* eslint-enable no-restricted-properties */
}
